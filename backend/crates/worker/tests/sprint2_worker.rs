use chrono::{TimeZone, Utc};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::{
    env,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;
use worker::{
    claim_next_task_at, enqueue_scheduled_at, execute_claimed_task, fail_task_fenced,
    renew_heartbeat_at, StaleClaimError, WorkerConfig,
};

#[path = "../../shared/tests/support/mod.rs"]
mod support;

async fn setup_pool() -> PgPool {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        env::set_var(
            "SECRET_ENCRYPTION_KEY",
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        );
    });
    support::isolated_pool().await
}

async fn start_mock_http_server<F>(handler: F) -> String
where
    F: Fn(String, usize) -> (u16, String) + Send + Sync + 'static,
{
    mock_with_delay(handler, Duration::ZERO).await
}

async fn mock_with_delay<F>(handler: F, delay: Duration) -> String
where
    F: Fn(String, usize) -> (u16, String) + Send + Sync + 'static,
{
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handler = Arc::new(handler);
    let counter = Arc::new(AtomicUsize::new(0));
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            let h = handler.clone();
            let idx = counter.fetch_add(1, Ordering::SeqCst);
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut tmp = [0u8; 4096];
                let mut content_len = 0usize;
                let mut header_end = None;
                loop {
                    let n = stream.read(&mut tmp).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&tmp[..n]);
                    if header_end.is_none() {
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            let end = pos + 4;
                            header_end = Some(end);
                            let hdr = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
                            for line in hdr.lines() {
                                if let Some(v) = line.strip_prefix("content-length:") {
                                    content_len = v.trim().parse().unwrap_or(0);
                                }
                            }
                        }
                    }
                    if let Some(end) = header_end {
                        if buf.len() >= end + content_len {
                            break;
                        }
                    }
                }
                let body_str = match header_end {
                    Some(end) => {
                        String::from_utf8_lossy(&buf[end..buf.len().min(end + content_len)])
                            .into_owned()
                    }
                    None => String::new(),
                };
                let (status, resp_body) = h(body_str, idx);
                // Yield to the heartbeat and the competing worker on the single-thread runtime.
                if !delay.is_zero() {
                    tokio::time::sleep(delay).await;
                }
                let reason = if status == 200 { "OK" } else { "ERR" };
                let resp = format!(
                    "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp_body}",
                    resp_body.len()
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            });
        }
    });
    format!("http://{addr}")
}

#[tokio::test]
async fn t01_worker_holds_external_webhook_until_approved_and_executes_once() {
    let pool = setup_pool().await;
    let hook_hits = Arc::new(AtomicUsize::new(0));
    let hook_bodies = Arc::new(Mutex::new(Vec::<String>::new()));
    let hook_hits_c = hook_hits.clone();
    let hook_bodies_c = hook_bodies.clone();
    let hook_url = start_mock_http_server(move |body, _| {
        hook_hits_c.fetch_add(1, Ordering::SeqCst);
        hook_bodies_c.lock().unwrap().push(body);
        (200, r#"{"received":true}"#.to_owned())
    })
    .await;

    let llm_url_target = format!("{hook_url}/orders?token=secret_query_token");
    let llm_base = start_mock_http_server(move |_, _| {
        let tool_json = json!({
            "tool": "webhook_post",
            "arguments": {
                "url": llm_url_target,
                "payload": {"order_id": 77, "api_token": "super-secret-value", "note": "Uji 🎉"}
            }
        });
        (
            200,
            json!({
                "choices": [{"message": {"content": tool_json.to_string()}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5}
            })
            .to_string(),
        )
    })
    .await;

    let tag = Uuid::new_v4().to_string();
    let prov_id: Uuid = sqlx::query_scalar(
        "INSERT INTO llm_providers (name,adapter_type,base_url,model_name,is_active) VALUES ($1,'openai_compatible',$2,'mock',true) RETURNING id",
    )
    .bind(format!("w-prov-{tag}"))
    .bind(&llm_base)
    .fetch_one(&pool)
    .await
    .unwrap();
    let div_id: Uuid = sqlx::query_scalar(
        "INSERT INTO divisions (name,monthly_budget_usd,is_active) VALUES ($1,0,true) RETURNING id",
    )
    .bind(format!("w-div-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();
    let agent_id: Uuid = sqlx::query_scalar(
        "INSERT INTO agents (division_id,name,role,system_prompt,primary_provider_id,allowed_tools,is_active) \
         VALUES ($1,$2,'ops','sys',$3,'[\"webhook_post\"]'::jsonb,true) RETURNING id",
    )
    .bind(div_id)
    .bind(format!("w-agent-{tag}"))
    .bind(prov_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let task_id: Uuid = sqlx::query_scalar(
        "INSERT INTO tasks (division_id,agent_id,instruction) VALUES ($1,$2,'kirim order 77') RETURNING id",
    )
    .bind(div_id)
    .bind(agent_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let cfg = WorkerConfig {
        worker_id: format!("test-w-{tag}"),
        lease_duration: Duration::from_secs(10),
        heartbeat_interval: Duration::from_secs(3),
    };

    // Phase 1: Planning -> creates proposal, zero external calls
    let claimed = claim_next_task_at(&pool, &cfg.worker_id, cfg.lease_duration, Utc::now())
        .await
        .unwrap()
        .expect("task claimed");
    execute_claimed_task(&pool, &claimed, &cfg).await.unwrap();
    assert_eq!(
        hook_hits.load(Ordering::SeqCst),
        0,
        "webhook must NOT run before approval"
    );

    let (status, output): (String, Value) =
        sqlx::query_as("SELECT status,output_result FROM tasks WHERE id=$1")
            .bind(task_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(status, "waiting_approval");
    let pending = &output["pending_action"];
    let proposal_id = Uuid::parse_str(pending["proposal_id"].as_str().unwrap()).unwrap();
    assert_eq!(pending["tool"], "webhook_post");
    assert!(!pending["summary"]
        .as_str()
        .unwrap()
        .contains("secret_query_token"));
    assert!(!pending["summary"]
        .as_str()
        .unwrap()
        .contains("super-secret-value"));

    // Immutability check at DB level
    let immutable_err = sqlx::query(
        "UPDATE action_proposals SET arguments_snapshot='{\"url\":\"https://evil.test\"}'::jsonb WHERE id=$1",
    )
    .bind(proposal_id)
    .execute(&pool)
    .await;
    assert!(
        immutable_err.is_err(),
        "action_proposals snapshot must be immutable"
    );

    // Simulate atomic approval
    sqlx::query("UPDATE action_proposals SET status='approved',decided_at=now() WHERE id=$1")
        .bind(proposal_id)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE tasks SET status='queued',approved_proposal_id=$2,output_result=NULL WHERE id=$1",
    )
    .bind(task_id)
    .bind(proposal_id)
    .execute(&pool)
    .await
    .unwrap();

    // Phase 2: Execute approved snapshot exactly once -> returns to waiting_approval without pending_action
    let claimed2 = claim_next_task_at(&pool, &cfg.worker_id, cfg.lease_duration, Utc::now())
        .await
        .unwrap()
        .expect("task claimed for execution");
    execute_claimed_task(&pool, &claimed2, &cfg).await.unwrap();
    assert_eq!(
        hook_hits.load(Ordering::SeqCst),
        1,
        "webhook must run exactly once"
    );

    let (status2, output2): (String, Value) =
        sqlx::query_as("SELECT status,output_result FROM tasks WHERE id=$1")
            .bind(task_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(status2, "waiting_approval");
    assert!(output2.get("pending_action").is_none());
    assert_eq!(
        output2["executed_action"]["proposal_id"],
        proposal_id.to_string()
    );
}

#[tokio::test]
async fn t02_heartbeat_maintains_single_owner_and_recovers_safely_on_crash() {
    let pool = setup_pool().await;
    let llm_hits = Arc::new(AtomicUsize::new(0));
    let llm_hits_c = llm_hits.clone();
    let llm_base = mock_with_delay(
        move |_, _| {
            let count = llm_hits_c.fetch_add(1, Ordering::SeqCst) + 1;
            (
                200,
                json!({
                    "choices": [{"message": {"content": format!("ok-{count}")}}],
                    "usage": {"prompt_tokens": 5, "completion_tokens": 3}
                })
                .to_string(),
            )
        },
        Duration::from_millis(650),
    )
    .await;

    let tag = Uuid::new_v4().to_string();
    let prov_id: Uuid = sqlx::query_scalar(
        "INSERT INTO llm_providers (name,adapter_type,base_url,model_name,input_cost_per_1m,output_cost_per_1m,is_active) \
         VALUES ($1,'openai_compatible',$2,'mock',10.0,20.0,true) RETURNING id",
    )
    .bind(format!("t02-prov-{tag}"))
    .bind(&llm_base)
    .fetch_one(&pool)
    .await
    .unwrap();
    let div_id: Uuid = sqlx::query_scalar(
        "INSERT INTO divisions (name,monthly_budget_usd,is_active) VALUES ($1,0,true) RETURNING id",
    )
    .bind(format!("t02-div-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();
    let agent_id: Uuid = sqlx::query_scalar(
        "INSERT INTO agents (division_id,name,role,system_prompt,primary_provider_id,is_active) \
         VALUES ($1,$2,'ops','sys',$3,true) RETURNING id",
    )
    .bind(div_id)
    .bind(format!("t02-agent-{tag}"))
    .bind(prov_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    // Part 1: Live heartbeat across >2 lease windows (lease=250ms, LLM=650ms, heartbeat=70ms)
    let task_id: Uuid = sqlx::query_scalar(
        "INSERT INTO tasks (division_id,agent_id,instruction) VALUES ($1,$2,'slow task') RETURNING id",
    )
    .bind(div_id)
    .bind(agent_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let cfg1 = WorkerConfig {
        worker_id: format!("w1-{tag}"),
        lease_duration: Duration::from_millis(250),
        heartbeat_interval: Duration::from_millis(70),
    };
    let claimed = claim_next_task_at(&pool, &cfg1.worker_id, cfg1.lease_duration, Utc::now())
        .await
        .unwrap()
        .unwrap();

    assert_eq!(claimed.id, task_id);
    let token = claimed.claim_token.unwrap();
    let first_heartbeat = claimed.heartbeat_at.unwrap();
    let pool_clone = pool.clone();
    let w2_id = format!("w2-{tag}");
    let probe = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(320)).await;
        let live: bool = sqlx::query_scalar(
            "SELECT status='running' AND claim_token=$2 AND heartbeat_at > $3 FROM tasks WHERE id=$1"
         )
        .bind(task_id)
        .bind(token)
        .bind(first_heartbeat)
        .fetch_one(&pool_clone)
        .await
        .unwrap();
        assert!(
            live,
            "original claim must have a fresh heartbeat during the slow request"
        );
        let second_claim =
            claim_next_task_at(&pool_clone, &w2_id, Duration::from_millis(250), Utc::now())
                .await
                .unwrap();
        assert!(
            second_claim.is_none(),
            "heartbeat must block second worker during active lease"
        );
    });

    execute_claimed_task(&pool, &claimed, &cfg1).await.unwrap();
    probe.await.unwrap();

    assert_eq!(llm_hits.load(Ordering::SeqCst), 1);
    let usage_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM api_usage WHERE task_id=$1")
        .bind(task_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(usage_count, 1);
    let cost: f64 = sqlx::query_scalar(
        "SELECT estimated_cost_usd FROM api_usage WHERE task_id=$1 AND claim_token=$2",
    )
    .bind(task_id)
    .bind(token)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!((cost - 0.00011).abs() < 1e-12);
    let completions: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM task_logs WHERE task_id=$1 AND message='Task completed; awaiting approval'",
    )
    .bind(task_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(completions, 1);

    // Part 2: Expired lease recovery & stale worker fencing + uncertain external action stop
    let task_crash_id: Uuid = sqlx::query_scalar(
        "INSERT INTO tasks (division_id,agent_id,instruction) VALUES ($1,$2,'crash test') RETURNING id",
    )
    .bind(div_id)
    .bind(agent_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let t0 = Utc::now();
    let stale_claim = claim_next_task_at(&pool, "dead-worker", Duration::from_millis(200), t0)
        .await
        .unwrap()
        .unwrap();
    let old_token = stale_claim.claim_token.unwrap();

    // After lease expires (t0 + 500ms), replacement worker recovers
    let t_expired = t0 + chrono::Duration::milliseconds(500);
    let replacement = claim_next_task_at(&pool, "live-worker", Duration::from_secs(5), t_expired)
        .await
        .unwrap()
        .expect("replacement worker must claim expired lease");
    assert_ne!(replacement.claim_token, stale_claim.claim_token);

    // Stale worker cannot renew heartbeat or fail task or execute task
    assert!(!renew_heartbeat_at(
        &pool,
        task_crash_id,
        old_token,
        Duration::from_secs(5),
        Utc::now()
    )
    .await
    .unwrap());
    assert!(
        !fail_task_fenced(&pool, task_crash_id, Some(old_token), "stale failure")
            .await
            .unwrap()
    );
    let stale_exec = execute_claimed_task(&pool, &stale_claim, &cfg1)
        .await
        .unwrap_err();
    assert!(stale_exec.downcast_ref::<StaleClaimError>().is_some());

    // Replacement succeeds cleanly
    let cfg2 = WorkerConfig {
        worker_id: "live-worker".into(),
        lease_duration: Duration::from_secs(5),
        heartbeat_interval: Duration::from_secs(1),
    };
    execute_claimed_task(&pool, &replacement, &cfg2)
        .await
        .unwrap();
    let final_status: String = sqlx::query_scalar("SELECT status FROM tasks WHERE id=$1")
        .bind(task_crash_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(final_status, "waiting_approval");

    // Part 3: Uncertain external execution (status='executing' before crash) is NEVER re-executed
    let ext_hits = Arc::new(AtomicUsize::new(0));
    let ext_hits_c = ext_hits.clone();
    let ext_url = start_mock_http_server(move |_, _| {
        ext_hits_c.fetch_add(1, Ordering::SeqCst);
        (200, "{}".into())
    })
    .await;
    let ext_task: Uuid = sqlx::query_scalar(
        "INSERT INTO tasks (division_id,agent_id,instruction) VALUES ($1,$2,'uncertain webhook') RETURNING id",
    )
    .bind(div_id)
    .bind(agent_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let prop_exec: Uuid = sqlx::query_scalar(
        "INSERT INTO action_proposals (task_id,proposal_version,tool_name,arguments_snapshot,target_label,summary,status,execution_started_at) \
         VALUES ($1,1,'webhook_post',$2,'mock','mock','executing',now()) RETURNING id",
    )
    .bind(ext_task)
    .bind(json!({"url": ext_url, "payload": {"x": 1}}))
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE tasks SET approved_proposal_id=$2 WHERE id=$1")
        .bind(ext_task)
        .bind(prop_exec)
        .execute(&pool)
        .await
        .unwrap();

    let rec_claim = claim_next_task_at(&pool, "reconcile-w", Duration::from_secs(5), Utc::now())
        .await
        .unwrap()
        .unwrap();
    execute_claimed_task(&pool, &rec_claim, &cfg2)
        .await
        .unwrap();
    assert_eq!(
        ext_hits.load(Ordering::SeqCst),
        0,
        "uncertain external action must NOT retry"
    );
    let prop_status: String = sqlx::query_scalar("SELECT status FROM action_proposals WHERE id=$1")
        .bind(prop_exec)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(prop_status, "reconcile_required");
}

#[tokio::test]
async fn t04_unicode_and_scheduler_respects_active_division() {
    let pool = setup_pool().await;
    let expected_text = "Ringkasan laporan 🇮🇩\nمرحبا بالعالم\nBaris baru 🚀🎉";
    let llm_base = start_mock_http_server(move |_, _| {
        (
            200,
            json!({
                "choices": [{"message": {"content": expected_text}}],
                "usage": {"prompt_tokens": 4, "completion_tokens": 4}
            })
            .to_string(),
        )
    })
    .await;

    let tag = Uuid::new_v4().to_string();
    let prov_id: Uuid = sqlx::query_scalar(
        "INSERT INTO llm_providers (name,adapter_type,base_url,model_name,is_active) VALUES ($1,'openai_compatible',$2,'mock',true) RETURNING id",
    )
    .bind(format!("u-prov-{tag}"))
    .bind(&llm_base)
    .fetch_one(&pool)
    .await
    .unwrap();
    let active_div: Uuid = sqlx::query_scalar(
        "INSERT INTO divisions (name,monthly_budget_usd,is_active) VALUES ($1,0,true) RETURNING id",
    )
    .bind(format!("u-active-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();
    let inactive_div: Uuid = sqlx::query_scalar(
        "INSERT INTO divisions (name,monthly_budget_usd,is_active) VALUES ($1,0,false) RETURNING id",
    )
    .bind(format!("u-inactive-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let active_agent: Uuid = sqlx::query_scalar(
        "INSERT INTO agents (division_id,name,role,system_prompt,primary_provider_id,schedule_cron,is_active) \
         VALUES ($1,$2,'ops','sys',$3,'* * * * *',true) RETURNING id",
    )
    .bind(active_div)
    .bind(format!("u-aa-{tag}"))
    .bind(prov_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let inactive_agent: Uuid = sqlx::query_scalar(
        "INSERT INTO agents (division_id,name,role,system_prompt,primary_provider_id,schedule_cron,is_active) \
         VALUES ($1,$2,'ops','sys',$3,'* * * * *',true) RETURNING id",
    )
    .bind(inactive_div)
    .bind(format!("u-ia-{tag}"))
    .bind(prov_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let cron_time = Utc.with_ymd_and_hms(2026, 12, 22, 12, 0, 0).unwrap();
    enqueue_scheduled_at(&pool, cron_time).await.unwrap();

    let active_scheduled: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE agent_id=$1")
        .bind(active_agent)
        .fetch_one(&pool)
        .await
        .unwrap();
    let inactive_scheduled: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE agent_id=$1")
            .bind(inactive_agent)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(active_scheduled, 1);
    assert_eq!(inactive_scheduled, 0);

    let cfg = WorkerConfig {
        worker_id: format!("u-w-{tag}"),
        lease_duration: Duration::from_secs(5),
        heartbeat_interval: Duration::from_secs(1),
    };
    let claimed = claim_next_task_at(&pool, &cfg.worker_id, cfg.lease_duration, Utc::now())
        .await
        .unwrap()
        .unwrap();
    execute_claimed_task(&pool, &claimed, &cfg).await.unwrap();

    let out: Value = sqlx::query_scalar("SELECT output_result FROM tasks WHERE id=$1")
        .bind(claimed.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(out["content"], expected_text);
}
