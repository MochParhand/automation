use axum::http::{HeaderValue, StatusCode};
use reqwest::Client;
use serde_json::{json, Value};
use sqlx::migrate::Migrate;
use sqlx::{PgPool, Row};
use std::env;
use uuid::Uuid;

#[path = "../../shared/tests/support/mod.rs"]
mod support;

async fn setup_app() -> (PgPool, String, Client) {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        env::set_var(
            "SECRET_ENCRYPTION_KEY",
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        );
        env::set_var("API_TOKEN", "test-setup-token-with-at-least-32-characters");
    });
    let pool = support::isolated_pool().await;
    shared::secrets::encrypt_existing_keys(&pool)
        .await
        .expect("verify encryption");
    let app = core_api::router(
        pool.clone(),
        HeaderValue::from_static("http://localhost:5173"),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind test server");
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    (pool, format!("http://{addr}/api/v1"), Client::new())
}

async fn ensure_user_token(
    pool: &PgPool,
    base: &str,
    client: &Client,
    email: &str,
    role: &str,
) -> (Uuid, String) {
    let admin_exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM app_users")
        .fetch_one(pool)
        .await
        .unwrap();

    if admin_exists == 0 {
        let resp = client
            .post(format!("{base}/auth/setup"))
            .json(&json!({
                "token": "test-setup-token-with-at-least-32-characters",
                "email": "seed-admin@example.test",
                "password": "StrongPassword123!"
            }))
            .send()
            .await
            .unwrap();
        assert!(resp.status().is_success() || resp.status() == StatusCode::CONFLICT);
    }

    // Login or create user directly via admin login for RBAC tests
    let login = client
        .post(format!("{base}/auth/login"))
        .json(&json!({
            "email": "seed-admin@example.test",
            "password": "StrongPassword123!"
        }))
        .send()
        .await
        .unwrap();
    if login.status().is_success() {
        let body: Value = login.json().await.unwrap();
        let admin_token = body["token"].as_str().unwrap().to_owned();
        if email == "seed-admin@example.test" {
            let uid = Uuid::parse_str(body["user"]["id"].as_str().unwrap()).unwrap();
            return (uid, admin_token);
        }
        let created = client
            .post(format!("{base}/users"))
            .bearer_auth(&admin_token)
            .json(&json!({
                "email": email,
                "password": "UserPassword123!",
                "role": role
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(created.status(), StatusCode::OK);
        let user_login = client
            .post(format!("{base}/auth/login"))
            .json(&json!({
                "email": email,
                "password": "UserPassword123!"
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(user_login.status(), StatusCode::OK);
        let ub: Value = user_login.json().await.unwrap();
        let uid = Uuid::parse_str(ub["user"]["id"].as_str().unwrap()).unwrap();
        return (uid, ub["token"].as_str().unwrap().to_owned());
    }
    panic!("failed to authenticate seed-admin");
}

async fn seed_division_and_agent(
    pool: &PgPool,
    suffix: &str,
    next_agent_id: Option<Uuid>,
) -> (Uuid, Uuid, Uuid) {
    let provider_id: Uuid = sqlx::query_scalar(
        "INSERT INTO llm_providers (name,adapter_type,base_url,api_key_env_var,model_name,is_active) \
         VALUES ($1,'openai_compatible','http://127.0.0.1:9999','OPENAI_API_KEY','gpt-mock',true) RETURNING id",
    )
    .bind(format!("mock-prov-{suffix}"))
    .fetch_one(pool)
    .await
    .unwrap();

    let division_id: Uuid = sqlx::query_scalar(
        "INSERT INTO divisions (name,monthly_budget_usd,is_active) VALUES ($1,100.0,true) RETURNING id",
    )
    .bind(format!("div-{suffix}"))
    .fetch_one(pool)
    .await
    .unwrap();

    let agent_id: Uuid = sqlx::query_scalar(
        "INSERT INTO agents (division_id,name,role,system_prompt,primary_provider_id,next_agent_id,allowed_tools,is_active) \
         VALUES ($1,$2,'tester','sys',$3,$4,'[\"webhook_post\"]'::jsonb,true) RETURNING id",
    )
    .bind(division_id)
    .bind(format!("agent-{suffix}"))
    .bind(provider_id)
    .bind(next_agent_id)
    .fetch_one(pool)
    .await
    .unwrap();

    (division_id, provider_id, agent_id)
}

#[tokio::test]
async fn sprint2_migration_preserves_existing_tasks() {
    const LAST_MAIN_MIGRATION: i64 = 20261221000003;
    let pool = support::isolated_unmigrated_pool().await;
    let migrations = sqlx::migrate!("./migrations");
    assert!(migrations.version_exists(LAST_MAIN_MIGRATION));

    // The base migration installs a database-wide extension. Use the same lock as Migrator::run.
    let mut connection = pool.acquire().await.unwrap().detach();
    connection.lock().await.unwrap();
    connection.ensure_migrations_table().await.unwrap();
    for migration in migrations
        .iter()
        .take_while(|migration| migration.version <= LAST_MAIN_MIGRATION)
    {
        connection.apply(migration).await.unwrap();
    }
    connection.unlock().await.unwrap();
    drop(connection);

    let (division, _, agent) = seed_division_and_agent(&pool, "before-sprint2", None).await;
    let result = json!({"content": "Hasil lama\nاختبار 🚀"});
    let task_id: Uuid = sqlx::query_scalar(
        "INSERT INTO tasks (division_id, agent_id, instruction, status, output_result) \
         VALUES ($1, $2, 'Perintah lama', 'waiting_approval', $3) RETURNING id",
    )
    .bind(division)
    .bind(agent)
    .bind(&result)
    .fetch_one(&pool)
    .await
    .unwrap();

    migrations.run(&pool).await.unwrap();

    let task: (String, Value, i32, Option<Uuid>, Option<Uuid>) = sqlx::query_as(
        "SELECT status, output_result, attempt_count, claim_token, approved_proposal_id \
         FROM tasks WHERE id = $1",
    )
    .bind(task_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(task, ("waiting_approval".into(), result, 0, None, None));
}

#[tokio::test]
async fn t03_idempotency_parallel_conflict_invalid_legacy_and_two_divisions() {
    let (pool, base, client) = setup_app().await;
    let tag = Uuid::new_v4().to_string();
    let (_, member_token) = ensure_user_token(
        &pool,
        &base,
        &client,
        &format!("m-{tag}@example.test"),
        "member",
    )
    .await;

    let (div1, _, agent1) = seed_division_and_agent(&pool, &format!("{tag}-1"), None).await;
    let (div2, _, agent2) = seed_division_and_agent(&pool, &format!("{tag}-2"), None).await;

    // 1. Preflight OPTIONS allows Idempotency-Key
    let preflight = client
        .request(
            reqwest::Method::OPTIONS,
            format!("{base}/divisions/{div1}/commands"),
        )
        .header("Origin", "http://localhost:5173")
        .header("Access-Control-Request-Method", "POST")
        .header(
            "Access-Control-Request-Headers",
            "authorization,content-type,idempotency-key",
        )
        .send()
        .await
        .unwrap();
    let allow_headers = preflight
        .headers()
        .get("access-control-allow-headers")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    assert!(
        allow_headers.contains("idempotency-key"),
        "missing CORS header: {allow_headers}"
    );

    // 2. Invalid Idempotency-Key -> 400
    for bad_key in ["not-a-uuid", "00000000-0000-1000-8000-000000000000", ""] {
        let resp = client
            .post(format!("{base}/divisions/{div1}/commands"))
            .bearer_auth(&member_token)
            .header("Idempotency-Key", bad_key)
            .json(&json!({"agent_id": agent1, "instruction": "uji", "input_payload": {}}))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        let body: Value = resp.json().await.unwrap();
        assert_eq!(body["code"], "INVALID_IDEMPOTENCY_KEY");
    }

    // 3. Legacy request without header creates distinct tasks
    let r_old_1 = client
        .post(format!("{base}/divisions/{div1}/commands"))
        .bearer_auth(&member_token)
        .json(&json!({"agent_id": agent1, "instruction": "legacy", "input_payload": {}}))
        .send()
        .await
        .unwrap();
    let r_old_2 = client
        .post(format!("{base}/divisions/{div1}/commands"))
        .bearer_auth(&member_token)
        .json(&json!({"agent_id": agent1, "instruction": "legacy", "input_payload": {}}))
        .send()
        .await
        .unwrap();
    assert_eq!(r_old_1.status(), StatusCode::OK);
    assert_eq!(r_old_2.status(), StatusCode::OK);
    let old_id_1 = r_old_1.json::<Value>().await.unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let old_id_2 = r_old_2.json::<Value>().await.unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_ne!(old_id_1, old_id_2);

    // 4. Parallel identical POST with semantically equivalent object key order
    let key1 = Uuid::new_v4().to_string();
    let p1 = client
        .post(format!("{base}/divisions/{div1}/commands"))
        .bearer_auth(&member_token)
        .header("Idempotency-Key", &key1)
        .json(&json!({"agent_id": agent1, "instruction": "parallel", "input_payload": {"a": 1, "nested": {"x": 10, "y": 20}}}))
        .send();
    let p2 = client
        .post(format!("{base}/divisions/{div1}/commands"))
        .bearer_auth(&member_token)
        .header("Idempotency-Key", &key1)
        .json(&json!({"input_payload": {"nested": {"y": 20, "x": 10}, "a": 1}, "instruction": "parallel", "agent_id": agent1}))
        .send();
    let (res1, res2) = tokio::join!(p1, p2);
    let res1 = res1.unwrap();
    let res2 = res2.unwrap();
    assert_eq!(res1.status(), StatusCode::OK);
    assert_eq!(res2.status(), StatusCode::OK);
    let id1 = res1.json::<Value>().await.unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let id2 = res2.json::<Value>().await.unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(id1, id2);

    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM tasks WHERE division_id=$1 AND instruction='parallel'",
    )
    .bind(div1)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 1);

    // 5. Same key, different payload -> 409 IDEMPOTENCY_CONFLICT
    let conflict = client
        .post(format!("{base}/divisions/{div1}/commands"))
        .bearer_auth(&member_token)
        .header("Idempotency-Key", &key1)
        .json(&json!({"agent_id": agent1, "instruction": "changed", "input_payload": {"a": 1}}))
        .send()
        .await
        .unwrap();
    assert_eq!(conflict.status(), StatusCode::CONFLICT);
    assert_eq!(
        conflict.json::<Value>().await.unwrap()["code"],
        "IDEMPOTENCY_CONFLICT"
    );

    // 6. New key, same payload -> new task ID
    let key2 = Uuid::new_v4().to_string();
    let new_task = client
        .post(format!("{base}/divisions/{div1}/commands"))
        .bearer_auth(&member_token)
        .header("Idempotency-Key", &key2)
        .json(&json!({"agent_id": agent1, "instruction": "parallel", "input_payload": {"a": 1, "nested": {"x": 10, "y": 20}}}))
        .send()
        .await
        .unwrap();
    assert_eq!(new_task.status(), StatusCode::OK);
    assert_ne!(
        new_task.json::<Value>().await.unwrap()["id"]
            .as_str()
            .unwrap(),
        id1
    );

    // 7. Same key in another division -> separate task ID
    let other_div = client
        .post(format!("{base}/divisions/{div2}/commands"))
        .bearer_auth(&member_token)
        .header("Idempotency-Key", &key1)
        .json(&json!({"agent_id": agent2, "instruction": "parallel", "input_payload": {"a": 1}}))
        .send()
        .await
        .unwrap();
    assert_eq!(other_div.status(), StatusCode::OK);
    assert_ne!(
        other_div.json::<Value>().await.unwrap()["id"]
            .as_str()
            .unwrap(),
        id1
    );
}

#[tokio::test]
async fn t01_proposal_approval_concurrency_revise_reject_and_chaining() {
    let (pool, base, client) = setup_app().await;
    let tag = Uuid::new_v4().to_string();
    let (_, member_token) = ensure_user_token(
        &pool,
        &base,
        &client,
        &format!("t01-{tag}@example.test"),
        "member",
    )
    .await;

    let (div_id, prov_id, child_agent_id) =
        seed_division_and_agent(&pool, &format!("{tag}-child"), None).await;
    let agent_id: Uuid = sqlx::query_scalar(
        "INSERT INTO agents (division_id,name,role,system_prompt,primary_provider_id,next_agent_id,allowed_tools,is_active) \
         VALUES ($1,$2,'lead','sys',$3,$4,'[\"webhook_post\"]'::jsonb,true) RETURNING id",
    )
    .bind(div_id)
    .bind(format!("lead-{tag}"))
    .bind(prov_id)
    .bind(child_agent_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    // Create task with pending proposal v1
    let task_id: Uuid = sqlx::query_scalar(
        "INSERT INTO tasks (division_id,agent_id,instruction,status,output_result) \
         VALUES ($1,$2,'kirim ringkasan','waiting_approval','{}'::jsonb) RETURNING id",
    )
    .bind(div_id)
    .bind(agent_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let proposal_v1: Uuid = sqlx::query_scalar(
        "INSERT INTO action_proposals (task_id,proposal_version,tool_name,arguments_snapshot,target_label,summary,status) \
         VALUES ($1,1,'webhook_post','{\"url\":\"https://example.test/hook\",\"payload\":{\"ok\":true}}'::jsonb,'https://example.test/hook','Kirim webhook','pending') RETURNING id",
    )
    .bind(task_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let mutation =
        sqlx::query("UPDATE action_proposals SET arguments_snapshot = '{}'::jsonb WHERE id=$1")
            .bind(proposal_v1)
            .execute(&pool)
            .await
            .expect_err("a pending proposal must reject snapshot changes");
    assert_eq!(
        mutation.as_database_error().unwrap().code().as_deref(),
        Some("23514")
    );

    // Missing proposal_id -> 409 STALE_PROPOSAL
    let missing_pid = client
        .post(format!("{base}/tasks/{task_id}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "approve"}))
        .send()
        .await
        .unwrap();
    assert_eq!(missing_pid.status(), StatusCode::CONFLICT);
    assert_eq!(
        missing_pid.json::<Value>().await.unwrap()["code"],
        "STALE_PROPOSAL"
    );

    // Wrong proposal_id -> 409 STALE_PROPOSAL
    let wrong_pid = client
        .post(format!("{base}/tasks/{task_id}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "approve", "proposal_id": Uuid::new_v4()}))
        .send()
        .await
        .unwrap();
    assert_eq!(wrong_pid.status(), StatusCode::CONFLICT);
    assert_eq!(
        wrong_pid.json::<Value>().await.unwrap()["code"],
        "STALE_PROPOSAL"
    );

    // Two concurrent approve requests on proposal_v1 -> one 200 (queued), one 409, NO child task
    let a1 = client
        .post(format!("{base}/tasks/{task_id}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "approve", "proposal_id": proposal_v1}))
        .send();
    let a2 = client
        .post(format!("{base}/tasks/{task_id}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "approve", "proposal_id": proposal_v1}))
        .send();
    let (r1, r2) = tokio::join!(a1, a2);
    let r1 = r1.unwrap();
    let r2 = r2.unwrap();
    let statuses = [r1.status(), r2.status()];
    assert!(statuses.contains(&StatusCode::OK), "statuses: {statuses:?}");
    assert!(
        statuses.contains(&StatusCode::CONFLICT),
        "statuses: {statuses:?}"
    );

    let task_state: Value = if r1.status() == StatusCode::OK {
        r1.json().await.unwrap()
    } else {
        r2.json().await.unwrap()
    };
    assert_eq!(task_state["status"], "queued");
    assert_eq!(task_state["approved_proposal_id"], proposal_v1.to_string());

    let child_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE parent_task_id=$1")
        .bind(task_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        child_count, 0,
        "proposal approval must NOT chain to next_agent_id"
    );

    let audit_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM action_decision_audit WHERE proposal_id=$1")
            .bind(proposal_v1)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(audit_count, 1);

    // Simulate proposal executed & task back in waiting_approval (final result, no pending_action)
    sqlx::query("UPDATE action_proposals SET status='executed' WHERE id=$1")
        .bind(proposal_v1)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE tasks SET status='waiting_approval',approved_proposal_id=NULL,output_result=$2 WHERE id=$1",
    )
    .bind(task_id)
    .bind(json!({"content": "Halo 🚀\nمرحبا"}))
    .execute(&pool)
    .await
    .unwrap();

    // Final result approve triggers exactly 1 chained child task with preserved UTF-8
    let final_ok = client
        .post(format!("{base}/tasks/{task_id}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "approve"}))
        .send()
        .await
        .unwrap();
    assert_eq!(final_ok.status(), StatusCode::OK);
    assert_eq!(
        final_ok.json::<Value>().await.unwrap()["status"],
        "approved"
    );

    let child_instruction: String =
        sqlx::query_scalar("SELECT instruction FROM tasks WHERE parent_task_id=$1")
            .bind(task_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(child_instruction, "Halo 🚀\nمرحبا");

    // Also verify revise & reject on action proposals
    let t_rev: Uuid = sqlx::query_scalar(
        "INSERT INTO tasks (division_id,agent_id,instruction,status,output_result) \
         VALUES ($1,$2,'revise/reject prop','waiting_approval','{}'::jsonb) RETURNING id",
    )
    .bind(div_id)
    .bind(agent_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let prop_rev: Uuid = sqlx::query_scalar(
        "INSERT INTO action_proposals (task_id,proposal_version,tool_name,arguments_snapshot,target_label,summary,status) \
         VALUES ($1,1,'webhook_post','{\"url\":\"https://example.test/h\",\"payload\":{\"k\":1}}'::jsonb,'https://example.test/h','Uji revisi','pending') RETURNING id",
    )
    .bind(t_rev)
    .fetch_one(&pool)
    .await
    .unwrap();

    let bad_revise = client
        .post(format!("{base}/tasks/{t_rev}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "revise", "proposal_id": prop_rev}))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_revise.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        bad_revise.json::<Value>().await.unwrap()["code"],
        "FEEDBACK_REQUIRED"
    );

    let ok_revise = client
        .post(format!("{base}/tasks/{t_rev}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "revise", "proposal_id": prop_rev, "feedback": "Ubah payload"}))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_revise.status(), StatusCode::OK);
    assert_eq!(ok_revise.json::<Value>().await.unwrap()["status"], "queued");

    let stale_after_revise = client
        .post(format!("{base}/tasks/{t_rev}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "approve", "proposal_id": prop_rev}))
        .send()
        .await
        .unwrap();
    assert_eq!(stale_after_revise.status(), StatusCode::CONFLICT);
    assert_eq!(
        stale_after_revise.json::<Value>().await.unwrap()["code"],
        "STALE_PROPOSAL"
    );

    let prop_rej: Uuid = sqlx::query_scalar(
        "INSERT INTO action_proposals (task_id,proposal_version,tool_name,arguments_snapshot,target_label,summary,status) \
         VALUES ($1,2,'webhook_post','{\"url\":\"https://example.test/h\",\"payload\":{\"k\":2}}'::jsonb,'https://example.test/h','Uji tolak','pending') RETURNING id",
    )
    .bind(t_rev)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE tasks SET status='waiting_approval',output_result='{}'::jsonb WHERE id=$1")
        .bind(t_rev)
        .execute(&pool)
        .await
        .unwrap();

    let ok_reject = client
        .post(format!("{base}/tasks/{t_rev}/action"))
        .bearer_auth(&member_token)
        .json(&json!({"action": "reject", "proposal_id": prop_rej, "feedback": "Batalkan"}))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_reject.status(), StatusCode::OK);
    assert_eq!(
        ok_reject.json::<Value>().await.unwrap()["status"],
        "rejected"
    );
    let rej_status: String = sqlx::query_scalar("SELECT status FROM action_proposals WHERE id=$1")
        .bind(prop_rej)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rej_status, "rejected");
}

#[tokio::test]
async fn p1_rbac_settings_encryption_and_agent_validation() {
    let (pool, base, client) = setup_app().await;
    let tag = Uuid::new_v4().to_string();
    let (_, admin_token) =
        ensure_user_token(&pool, &base, &client, "seed-admin@example.test", "admin").await;
    let (_, viewer_token) = ensure_user_token(
        &pool,
        &base,
        &client,
        &format!("v-{tag}@example.test"),
        "viewer",
    )
    .await;

    let (div_id, prov_id, _) = seed_division_and_agent(&pool, &format!("{tag}-p1"), None).await;

    // Viewer cannot mutate settings or create commands
    let v_cmd = client
        .post(format!("{base}/divisions/{div_id}/commands"))
        .bearer_auth(&viewer_token)
        .json(&json!({"agent_id": Uuid::new_v4(), "instruction": "test"}))
        .send()
        .await
        .unwrap();
    assert_eq!(v_cmd.status(), StatusCode::FORBIDDEN);

    let v_settings = client
        .get(format!("{base}/settings"))
        .bearer_auth(&viewer_token)
        .send()
        .await
        .unwrap();
    assert_eq!(v_settings.status(), StatusCode::FORBIDDEN);

    // Settings encryption at rest + mask preservation on partial PUT
    let put1 = client
        .put(format!("{base}/settings"))
        .bearer_auth(&admin_token)
        .json(&json!({
            "telegram_bot_token": "123456:ABC-TEST-TOKEN-9999",
            "telegram_chat_id": "424242",
            "notify_webhook_url": "https://hooks.example.test/notify"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(put1.status(), StatusCode::OK);
    let body1: Value = put1.json().await.unwrap();
    assert_eq!(body1["has_telegram_bot_token"], true);
    assert_eq!(body1["telegram_bot_token"], "••••9999");
    assert_eq!(body1["telegram_bot_token_masked"], "••••9999");
    assert_eq!(
        body1["notify_webhook_url"],
        "https://hooks.example.test/notify"
    );
    assert_eq!(
        body1["notification_webhook_url"],
        "https://hooks.example.test/notify"
    );

    let raw_row = sqlx::query("SELECT value FROM settings WHERE key='telegram_bot_token'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let stored_val: String = raw_row.try_get("value").unwrap();
    assert!(
        stored_val.starts_with("enc:v1:"),
        "token must be encrypted at rest"
    );

    // Partial PUT omitting token preserves stored token
    let put2 = client
        .put(format!("{base}/settings"))
        .bearer_auth(&admin_token)
        .json(&json!({
            "telegram_chat_id": "777777"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(put2.status(), StatusCode::OK);
    let body2: Value = put2.json().await.unwrap();
    assert_eq!(body2["has_telegram_bot_token"], true);
    assert_eq!(body2["telegram_chat_id"], "777777");

    // Agent validation rejects unknown tool and invalid cron
    let bad_tool = client
        .post(format!("{base}/agents"))
        .bearer_auth(&admin_token)
        .json(&json!({
            "division_id": div_id,
            "name": "bad-tool",
            "role": "r",
            "system_prompt": "s",
            "primary_provider_id": prov_id,
            "allowed_tools": ["unknown_tool"]
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_tool.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        bad_tool.json::<Value>().await.unwrap()["code"],
        "UNKNOWN_TOOL"
    );

    let bad_cron = client
        .post(format!("{base}/agents"))
        .bearer_auth(&admin_token)
        .json(&json!({
            "division_id": div_id,
            "name": "bad-cron",
            "role": "r",
            "system_prompt": "s",
            "primary_provider_id": prov_id,
            "allowed_tools": [],
            "schedule_cron": "99 * * * *"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_cron.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        bad_cron.json::<Value>().await.unwrap()["code"],
        "INVALID_CRON"
    );
}
