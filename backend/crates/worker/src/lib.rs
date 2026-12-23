mod content_factory;
mod intelligence;
pub mod notifications;
pub mod tools;

use anyhow::Context;
use chrono::{DateTime, Timelike, Utc};
use serde_json::{json, Value};
use shared::{
    llm,
    models::{sanitize_pg_text, truncate_utf8_chars, ActionProposal, Agent, Task},
    secrets,
    tools::{is_known_tool, requires_approval},
    workspace,
};
use sqlx::PgPool;
use std::{
    fmt,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::sync::oneshot;
use tokio_cron_scheduler::cron_matches;
use tools::{find_tool, ToolContext};
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct WorkerConfig {
    pub worker_id: String,
    pub lease_duration: Duration,
    pub heartbeat_interval: Duration,
}

impl WorkerConfig {
    pub fn from_env() -> Self {
        let lease_secs: u64 = std::env::var("WORKER_LEASE_SECONDS")
            .ok()
            .and_then(|v| v.parse().ok())
            .filter(|&s| s >= 5)
            .unwrap_or(60);
        let heartbeat_secs = (lease_secs / 3).max(2);
        let worker_id = std::env::var("WORKER_ID")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("worker-{}", Uuid::new_v4()));
        Self {
            worker_id,
            lease_duration: Duration::from_secs(lease_secs),
            heartbeat_interval: Duration::from_secs(heartbeat_secs),
        }
    }
}

#[derive(Debug)]
pub struct StaleClaimError;

impl fmt::Display for StaleClaimError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("task claim lost to another worker or state transition")
    }
}

impl std::error::Error for StaleClaimError {}

#[derive(Debug)]
struct ProposalDraft {
    tool_name: String,
    arguments_snapshot: Value,
    artifact_refs: Value,
    target_label: String,
    summary: String,
    preview_content: String,
}

enum AgentOutcome {
    Final(String),
    PendingAction(ProposalDraft),
}

pub async fn claim_next_task(
    pool: &PgPool,
    cfg: &WorkerConfig,
) -> Result<Option<Task>, sqlx::Error> {
    claim_next_task_at(pool, &cfg.worker_id, cfg.lease_duration, Utc::now()).await
}

pub async fn claim_next_task_at(
    pool: &PgPool,
    worker_id: &str,
    lease_duration: Duration,
    now: DateTime<Utc>,
) -> Result<Option<Task>, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let task = sqlx::query_as::<_, Task>(
        "SELECT t.* FROM tasks t \
         JOIN divisions d ON d.id = t.division_id \
         WHERE (t.status='queued' OR (t.status='running' AND (t.lease_expires_at IS NULL OR t.lease_expires_at < $1))) \
         AND (t.approved_proposal_id IS NOT NULL OR budget_available(t.division_id)) \
         AND d.is_active = true \
         AND NOT EXISTS (SELECT 1 FROM content_steps cs WHERE cs.task_id=t.id AND cs.run_after > $1) \
         ORDER BY t.created_at, t.id \
         FOR UPDATE OF t SKIP LOCKED LIMIT 1",
    )
    .bind(now)
    .fetch_optional(&mut *tx)
    .await?;

    let claimed = if let Some(task) = task {
        let was_running = task.status == "running";
        let claim_token = Uuid::new_v4();
        let lease_ms = lease_duration.as_millis().min(i64::MAX as u128) as i64;
        let lease_expires_at = now + chrono::Duration::milliseconds(lease_ms);
        let updated = sqlx::query_as::<_, Task>(
            "UPDATE tasks \
             SET status='running', worker_id=$2, claim_token=$3, heartbeat_at=$4, lease_expires_at=$5, \
                 attempt_count=attempt_count+1, updated_at=$4 \
             WHERE id=$1 RETURNING *",
        )
        .bind(task.id)
        .bind(worker_id)
        .bind(claim_token)
        .bind(now)
        .bind(lease_expires_at)
        .fetch_one(&mut *tx)
        .await?;
        let log_msg = if was_running {
            format!("Task recovered after lease expiration by worker {worker_id}")
        } else {
            format!("Task claimed by worker {worker_id}")
        };
        sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info',$2)")
            .bind(task.id)
            .bind(sanitize_pg_text(&log_msg))
            .execute(&mut *tx)
            .await?;
        Some(updated)
    } else {
        None
    };

    tx.commit().await?;
    Ok(claimed)
}

pub async fn renew_heartbeat_at(
    pool: &PgPool,
    task_id: Uuid,
    claim_token: Uuid,
    lease_duration: Duration,
    now: DateTime<Utc>,
) -> Result<bool, sqlx::Error> {
    let lease_ms = lease_duration.as_millis().min(i64::MAX as u128) as i64;
    let lease_expires_at = now + chrono::Duration::milliseconds(lease_ms);
    let res = sqlx::query(
        "UPDATE tasks \
         SET heartbeat_at=$3, lease_expires_at=$4, updated_at=$3 \
         WHERE id=$1 AND status='running' AND claim_token=$2",
    )
    .bind(task_id)
    .bind(claim_token)
    .bind(now)
    .bind(lease_expires_at)
    .execute(pool)
    .await?;
    Ok(res.rows_affected() == 1)
}

struct HeartbeatGuard {
    stop_tx: Option<oneshot::Sender<()>>,
    handle: Option<tokio::task::JoinHandle<()>>,
}

impl HeartbeatGuard {
    fn spawn(
        pool: PgPool,
        task_id: Uuid,
        claim_token: Uuid,
        cfg: &WorkerConfig,
        lease_lost: Arc<AtomicBool>,
    ) -> Self {
        let (stop_tx, mut stop_rx) = oneshot::channel();
        let interval = cfg.heartbeat_interval;
        let lease_duration = cfg.lease_duration;
        let handle = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stop_rx => break,
                    _ = tokio::time::sleep(interval) => {
                        match renew_heartbeat_at(&pool, task_id, claim_token, lease_duration, Utc::now()).await {
                            Ok(true) => {}
                            Ok(false) => {
                                lease_lost.store(true, Ordering::Release);
                                break;
                            }
                            Err(error) => {
                                tracing::warn!(task_id=%task_id, %error, "worker heartbeat error");
                            }
                        }
                    }
                }
            }
        });
        Self {
            stop_tx: Some(stop_tx),
            handle: Some(handle),
        }
    }

    async fn stop(mut self) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(handle) = self.handle.take() {
            let _ = handle.await;
        }
    }
}

impl Drop for HeartbeatGuard {
    fn drop(&mut self) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(handle) = self.handle.take() {
            handle.abort();
        }
    }
}

pub async fn execute_claimed_task(
    pool: &PgPool,
    task: &Task,
    cfg: &WorkerConfig,
) -> anyhow::Result<()> {
    let claim_token = task
        .claim_token
        .context("claimed task missing claim_token")?;
    let lease_lost = Arc::new(AtomicBool::new(false));
    let heartbeat =
        HeartbeatGuard::spawn(pool.clone(), task.id, claim_token, cfg, lease_lost.clone());

    let outcome = match content_factory::lookup(pool, task.id).await {
        Ok(Some(step)) => content_factory::run(pool, task, claim_token, &lease_lost, step).await,
        Ok(None) => {
            if let Some(proposal_id) = task.approved_proposal_id {
                execute_approved_proposal(pool, task, claim_token, proposal_id, &lease_lost).await
            } else {
                execute_planning_phase(pool, task, claim_token, &lease_lost).await
            }
        }
        Err(error) => Err(error.into()),
    };

    heartbeat.stop().await;
    outcome
}

pub async fn is_content_task(pool: &PgPool, task_id: Uuid) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM content_steps WHERE task_id=$1)")
        .bind(task_id)
        .fetch_one(pool)
        .await
}

async fn ensure_claim_active_tx(
    tx: &mut sqlx::PgConnection,
    task_id: Uuid,
    claim_token: Uuid,
) -> anyhow::Result<()> {
    let active: Option<i32> = sqlx::query_scalar(
        "SELECT 1 FROM tasks WHERE id=$1 AND status='running' AND claim_token=$2 FOR UPDATE",
    )
    .bind(task_id)
    .bind(claim_token)
    .fetch_optional(tx)
    .await?;
    if active.is_none() {
        return Err(anyhow::Error::new(StaleClaimError));
    }
    Ok(())
}

async fn ensure_claim_active(
    pool: &PgPool,
    task_id: Uuid,
    claim_token: Uuid,
    lease_lost: &AtomicBool,
) -> anyhow::Result<()> {
    if lease_lost.load(Ordering::Acquire) {
        return Err(anyhow::Error::new(StaleClaimError));
    }
    let active: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM tasks WHERE id=$1 AND status='running' AND claim_token=$2)",
    )
    .bind(task_id)
    .bind(claim_token)
    .fetch_one(pool)
    .await?;
    if !active {
        lease_lost.store(true, Ordering::Release);
        return Err(anyhow::Error::new(StaleClaimError));
    }
    Ok(())
}

async fn execute_approved_proposal(
    pool: &PgPool,
    task: &Task,
    claim_token: Uuid,
    proposal_id: Uuid,
    lease_lost: &AtomicBool,
) -> anyhow::Result<()> {
    let proposal = {
        let mut tx = pool.begin().await?;
        ensure_claim_active_tx(&mut tx, task.id, claim_token).await?;
        let proposal = sqlx::query_as::<_, ActionProposal>(
            "SELECT * FROM action_proposals WHERE id=$1 AND task_id=$2 FOR UPDATE",
        )
        .bind(proposal_id)
        .bind(task.id)
        .fetch_optional(&mut *tx)
        .await?
        .context("approved action proposal not found")?;

        match proposal.status.as_str() {
            "executed" => {
                let artifacts: Vec<String> = workspace::list_files(task.id)?
                    .into_iter()
                    .map(|(name, _)| name)
                    .collect();
                let summary_text = format!(
                    "Aksi '{}' telah selesai dijalankan.\nRingkasan: {}",
                    proposal.tool_name, proposal.summary
                );
                let output = json!({
                    "content": sanitize_pg_text(&summary_text),
                    "executed_action": {
                        "proposal_id": proposal.id,
                        "version": proposal.proposal_version,
                        "tool": proposal.tool_name,
                        "result": proposal.execution_result.clone().unwrap_or(json!({})),
                    },
                    "artifacts": artifacts,
                });
                let res = sqlx::query(
                    "UPDATE tasks SET status='waiting_approval',approved_proposal_id=NULL,output_result=$2,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$3",
                )
                .bind(task.id)
                .bind(output)
                .bind(claim_token)
                .execute(&mut *tx)
                .await?;
                if res.rows_affected() == 0 {
                    return Err(anyhow::Error::new(StaleClaimError));
                }
                sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info','Approved action already completed; awaiting final approval')")
                    .bind(task.id)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                notifications::notify(pool.clone(), task.clone(), "waiting_approval", summary_text);
                return Ok(());
            }
            "executing" | "reconcile_required" => {
                let msg = "Efek eksternal sebelumnya tidak pasti setelah worker berhenti; retry otomatis dihentikan dan perlukan rekonsiliasi";
                sqlx::query(
                    "UPDATE action_proposals SET status='reconcile_required',execution_result=COALESCE(execution_result, jsonb_build_object('error',$2)) WHERE id=$1 AND status IN ('executing','reconcile_required')",
                )
                .bind(proposal.id)
                .bind(msg)
                .execute(&mut *tx)
                .await?;
                let fail_output = json!({
                    "content": msg,
                    "reconcile_required": true,
                    "proposal_id": proposal.id,
                    "version": proposal.proposal_version,
                    "tool": proposal.tool_name,
                });
                let res = sqlx::query(
                    "UPDATE tasks SET status='failed',approved_proposal_id=NULL,output_result=$2,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$3",
                )
                .bind(task.id)
                .bind(fail_output)
                .bind(claim_token)
                .execute(&mut *tx)
                .await?;
                if res.rows_affected() == 0 {
                    return Err(anyhow::Error::new(StaleClaimError));
                }
                sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'error',$2)")
                    .bind(task.id)
                    .bind(msg)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                notifications::notify(pool.clone(), task.clone(), "failed", msg.into());
                return Ok(());
            }
            "approved" => {
                let claimed = sqlx::query_as::<_, ActionProposal>(
                    "UPDATE action_proposals SET status='executing',execution_claim_token=$2,execution_started_at=now() WHERE id=$1 AND status='approved' RETURNING *",
                )
                .bind(proposal.id)
                .bind(claim_token)
                .fetch_optional(&mut *tx)
                .await?;
                let Some(claimed) = claimed else {
                    return Err(anyhow::Error::new(StaleClaimError));
                };
                sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info',$2)")
                    .bind(task.id)
                    .bind(format!(
                        "Executing approved proposal v{} ({})",
                        claimed.proposal_version, claimed.tool_name
                    ))
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                claimed
            }
            other => {
                let msg = format!("Proposal tidak dalam status approved ({other})");
                let res = sqlx::query(
                    "UPDATE tasks SET status='failed',approved_proposal_id=NULL,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$2",
                )
                .bind(task.id)
                .bind(claim_token)
                .execute(&mut *tx)
                .await?;
                if res.rows_affected() == 0 {
                    return Err(anyhow::Error::new(StaleClaimError));
                }
                sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'error',$2)")
                    .bind(task.id)
                    .bind(&msg)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                return Ok(());
            }
        }
    };

    if let Err(err) = verify_artifact_refs(task.id, &proposal.artifact_refs) {
        let safe_err =
            truncate_utf8_chars(&format!("Snapshot artefak berubah atau hilang: {err}"), 400);
        let mut tx = pool.begin().await?;
        sqlx::query(
            "UPDATE action_proposals SET status='failed',execution_completed_at=now(),execution_result=jsonb_build_object('error',$3) WHERE id=$1 AND execution_claim_token=$2",
        )
        .bind(proposal.id)
        .bind(claim_token)
        .bind(&safe_err)
        .execute(&mut *tx)
        .await?;
        ensure_claim_active_tx(&mut tx, task.id, claim_token).await?;
        sqlx::query(
            "UPDATE tasks SET status='failed',approved_proposal_id=NULL,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$2",
        )
        .bind(task.id)
        .bind(claim_token)
        .execute(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'error',$2)")
            .bind(task.id)
            .bind(&safe_err)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        notifications::notify(pool.clone(), task.clone(), "failed", safe_err);
        return Ok(());
    }

    ensure_claim_active(pool, task.id, claim_token, lease_lost).await?;
    let tool = find_tool(&proposal.tool_name).context("unknown approved tool")?;
    let exec_result = tool
        .execute(
            &proposal.arguments_snapshot,
            &ToolContext { task_id: task.id },
        )
        .await;

    match exec_result {
        Ok(tool_output) => {
            let artifacts: Vec<String> = workspace::list_files(task.id)?
                .into_iter()
                .map(|(name, _)| name)
                .collect();
            let summary_text = format!(
                "Aksi '{}' selesai dijalankan.\nRingkasan: {}",
                proposal.tool_name, proposal.summary
            );
            let output = json!({
                "content": sanitize_pg_text(&summary_text),
                "executed_action": {
                    "proposal_id": proposal.id,
                    "version": proposal.proposal_version,
                    "tool": proposal.tool_name,
                    "result": tool_output,
                },
                "artifacts": artifacts,
            });
            let mut tx = pool.begin().await?;
            sqlx::query(
                "UPDATE action_proposals SET status='executed',execution_completed_at=now(),execution_result=$3 WHERE id=$1 AND execution_claim_token=$2",
            )
            .bind(proposal.id)
            .bind(claim_token)
            .bind(&output["executed_action"]["result"])
            .execute(&mut *tx)
            .await?;
            let res = sqlx::query(
                "UPDATE tasks SET status='waiting_approval',approved_proposal_id=NULL,output_result=$2,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$3",
            )
            .bind(task.id)
            .bind(output)
            .bind(claim_token)
            .execute(&mut *tx)
            .await?;
            if res.rows_affected() == 0 {
                tx.commit().await?;
                return Err(anyhow::Error::new(StaleClaimError));
            }
            sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info','Approved action executed; awaiting final approval')")
                .bind(task.id)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            notifications::notify(pool.clone(), task.clone(), "waiting_approval", summary_text);
            Ok(())
        }
        Err(err) => {
            let safe_detail =
                if ["webhook_post", "youtube_upload"].contains(&proposal.tool_name.as_str()) {
                    "Eksekusi aksi eksternal gagal atau timeout; perlukan rekonsiliasi manual"
                        .to_owned()
                } else {
                    truncate_utf8_chars(&format!("Eksekusi aksi gagal: {err}"), 400)
                };
            let fail_output = json!({
                "content": safe_detail,
                "reconcile_required": true,
                "proposal_id": proposal.id,
                "version": proposal.proposal_version,
                "tool": proposal.tool_name,
            });
            let mut tx = pool.begin().await?;
            sqlx::query(
                "UPDATE action_proposals SET status='reconcile_required',execution_completed_at=now(),execution_result=jsonb_build_object('error',$3) WHERE id=$1 AND execution_claim_token=$2",
            )
            .bind(proposal.id)
            .bind(claim_token)
            .bind(&safe_detail)
            .execute(&mut *tx)
            .await?;
            let res = sqlx::query(
                "UPDATE tasks SET status='failed',approved_proposal_id=NULL,output_result=$2,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$3",
            )
            .bind(task.id)
            .bind(fail_output)
            .bind(claim_token)
            .execute(&mut *tx)
            .await?;
            if res.rows_affected() == 0 {
                tx.commit().await?;
                return Err(anyhow::Error::new(StaleClaimError));
            }
            sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'error',$2)")
                .bind(task.id)
                .bind(&safe_detail)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            notifications::notify(pool.clone(), task.clone(), "failed", safe_detail);
            Ok(())
        }
    }
}

async fn execute_planning_phase(
    pool: &PgPool,
    task: &Task,
    claim_token: Uuid,
    lease_lost: &AtomicBool,
) -> anyhow::Result<()> {
    let mut agent = sqlx::query_as::<_, Agent>(
        "SELECT * FROM agents WHERE id=$1 AND is_active=true AND division_id=$2",
    )
    .bind(task.agent_id)
    .bind(task.division_id)
    .fetch_one(pool)
    .await
    .context("agent inactive or missing")?;
    let mut prompt = sanitize_pg_text(&task.instruction);
    if task.input_payload != json!({}) {
        prompt.push_str("\n\nInput payload:\n");
        prompt.push_str(&sanitize_pg_text(&task.input_payload.to_string()));
    }
    if let Some(feedback) = &task.feedback {
        prompt.push_str("\n\nRevision feedback:\n");
        prompt.push_str(&sanitize_pg_text(feedback));
    }
    let team = intelligence::prepare(pool, task, claim_token, &mut agent, &mut prompt).await?;
    let outcome = run_agent(pool, task, &agent, claim_token, lease_lost, prompt).await?;

    let artifacts: Vec<String> = workspace::list_files(task.id)?
        .into_iter()
        .map(|(name, _)| name)
        .collect();

    match outcome {
        AgentOutcome::PendingAction(draft) => {
            let mut tx = pool.begin().await?;
            ensure_claim_active_tx(&mut tx, task.id, claim_token).await?;
            let next_version: i32 = sqlx::query_scalar(
                "SELECT COALESCE(MAX(proposal_version), 0) + 1 FROM action_proposals WHERE task_id=$1",
            )
            .bind(task.id)
            .fetch_one(&mut *tx)
            .await?;
            sqlx::query("UPDATE action_proposals SET status='superseded' WHERE task_id=$1 AND status='pending'")
                .bind(task.id)
                .execute(&mut *tx)
                .await?;
            let proposal = sqlx::query_as::<_, ActionProposal>(
                "INSERT INTO action_proposals (task_id,proposal_version,tool_name,arguments_snapshot,artifact_refs,target_label,summary,status) \
                 VALUES ($1,$2,$3,$4,$5,$6,$7,'pending') RETURNING *",
            )
            .bind(task.id)
            .bind(next_version)
            .bind(&draft.tool_name)
            .bind(&draft.arguments_snapshot)
            .bind(&draft.artifact_refs)
            .bind(&draft.target_label)
            .bind(&draft.summary)
            .fetch_one(&mut *tx)
            .await?;

            let output = json!({
                "content": sanitize_pg_text(&draft.preview_content),
                "artifacts": artifacts,
                "pending_action": {
                    "proposal_id": proposal.id,
                    "version": proposal.proposal_version,
                    "tool": proposal.tool_name,
                    "target_label": proposal.target_label,
                    "summary": proposal.summary,
                }
            });
            let res = sqlx::query(
                "UPDATE tasks SET status='waiting_approval',approved_proposal_id=NULL,output_result=$2,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$3",
            )
            .bind(task.id)
            .bind(output)
            .bind(claim_token)
            .execute(&mut *tx)
            .await?;
            if res.rows_affected() == 0 {
                return Err(anyhow::Error::new(StaleClaimError));
            }
            sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info',$2)")
                .bind(task.id)
                .bind(sanitize_pg_text(&format!(
                    "Menunggu persetujuan aksi v{} ({})",
                    proposal.proposal_version, proposal.tool_name
                )))
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            notifications::notify(
                pool.clone(),
                task.clone(),
                "waiting_approval",
                draft.summary,
            );
            Ok(())
        }
        AgentOutcome::Final(reply) => {
            let mut output = if let Some(team) = team {
                intelligence::plan(&reply, &team)?
            } else {
                json!({"content": sanitize_pg_text(&reply)})
            };
            let final_content = output["content"].as_str().unwrap_or_default().to_string();
            output["artifacts"] = json!(artifacts);

            let mut tx = pool.begin().await?;
            let res = sqlx::query(
                "UPDATE tasks SET status='waiting_approval',approved_proposal_id=NULL,output_result=$2,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$3",
            )
            .bind(task.id)
            .bind(output)
            .bind(claim_token)
            .execute(&mut *tx)
            .await?;
            if res.rows_affected() == 0 {
                return Err(anyhow::Error::new(StaleClaimError));
            }
            sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info','Task completed; awaiting approval')")
                .bind(task.id)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            notifications::notify(
                pool.clone(),
                task.clone(),
                "waiting_approval",
                final_content,
            );
            Ok(())
        }
    }
}

async fn run_agent(
    pool: &PgPool,
    task: &Task,
    agent: &Agent,
    claim_token: Uuid,
    lease_lost: &AtomicBool,
    mut prompt: String,
) -> anyhow::Result<AgentOutcome> {
    let allowed: Vec<String> = agent
        .allowed_tools
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|name| is_known_tool(name) && find_tool(name).is_some())
        .map(str::to_owned)
        .collect();
    let mut system = agent.system_prompt.clone();
    if !allowed.is_empty() {
        system.push_str("\n\nAvailable tools (use only when needed):\n");
        for name in &allowed {
            if let Some(tool) = find_tool(name) {
                system.push_str(&format!("- {}: {}\n", tool.name(), tool.description()));
            }
        }
        system.push_str(&format!("This task ID is {}. Workspace tools require this task_id and can only affect its workspace. To call one tool, reply with only JSON: {{\"tool\":\"name\",\"arguments\":{{...}}}}. To call several sequentially, reply with {{\"actions\":[{{\"tool\":\"name\",\"arguments\":{{...}}}}]}}. Otherwise reply with {{\"final\":\"your answer\"}} or plain text. Never call an unlisted tool.", task.id));
    }
    const MAX_TOOL_CALLS: usize = 8;
    let mut used_calls = 0usize;
    let mut retries = 0usize;
    let mut usage_seq = 0i32;

    loop {
        ensure_claim_active(pool, task.id, claim_token, lease_lost).await?;
        {
            let mut pre = pool.begin().await?;
            ensure_claim_active_tx(&mut pre, task.id, claim_token).await?;
            let available: bool = sqlx::query_scalar("SELECT budget_available($1)")
                .bind(task.division_id)
                .fetch_one(&mut *pre)
                .await?;
            anyhow::ensure!(available, "Anggaran bulanan divisi habis");
            pre.commit().await?;
        }

        let final_only = used_calls >= MAX_TOOL_CALLS;
        let call_system = if final_only {
            format!("{}\n\nTool limit reached. Give the final answer now. Do not call tools or emit tool-call JSON.", agent.system_prompt)
        } else {
            system.clone()
        };
        log_task_fenced(pool, task.id, claim_token, "info", "Calling LLM provider").await?;

        let result = llm::generate_with_fallback(
            pool,
            agent.primary_provider_id,
            agent.fallback_provider_id,
            &call_system,
            &prompt,
        )
        .await;
        let reply = match result {
            Err(ref e) if retries < 2 && intelligence::transient(e) => {
                retries += 1;
                let delay = if retries == 1 { 3 } else { 10 };
                log_task_fenced(
                    pool,
                    task.id,
                    claim_token,
                    "warn",
                    &format!("Gangguan provider. Coba ulang {retries}/2 dalam {delay} detik."),
                )
                .await?;
                tokio::time::sleep(Duration::from_secs(delay)).await;
                continue;
            }
            other => other?,
        };
        retries = 0;

        {
            let mut charge = pool.begin().await?;
            ensure_claim_active_tx(&mut charge, task.id, claim_token).await?;
            sqlx::query("SELECT id FROM divisions WHERE id=$1 FOR NO KEY UPDATE")
                .bind(task.division_id)
                .fetch_one(&mut *charge)
                .await?;
            record_usage(&mut charge, task, claim_token, usage_seq, &reply).await?;
            usage_seq += 1;
            charge.commit().await?;
        }

        if !final_only && !allowed.is_empty() {
            if let Some(calls) = parse_tool_calls(&reply.content) {
                for (name, mut arguments) in calls.into_iter().take(MAX_TOOL_CALLS - used_calls) {
                    used_calls += 1;
                    ensure_claim_active(pool, task.id, claim_token, lease_lost).await?;
                    log_task_fenced(
                        pool,
                        task.id,
                        claim_token,
                        "info",
                        &format!("Tool {name} called ({used_calls}/{MAX_TOOL_CALLS})"),
                    )
                    .await?;
                    if !is_known_tool(&name) {
                        log_task_fenced(
                            pool,
                            task.id,
                            claim_token,
                            "warn",
                            &format!("Unknown tool {name} rejected"),
                        )
                        .await?;
                        prompt.push_str(&format!(
                            "\n\nTool {name} result:\n{{\"error\":\"unknown tool\"}}\n"
                        ));
                        continue;
                    }
                    if !allowed.iter().any(|allowed_name| allowed_name == &name) {
                        log_task_fenced(
                            pool,
                            task.id,
                            claim_token,
                            "warn",
                            &format!("Tool {name} is not allowed"),
                        )
                        .await?;
                        prompt.push_str(&format!(
                            "\n\nTool {name} result:\n{{\"error\":\"tool not allowed\"}}\n"
                        ));
                        continue;
                    }
                    if arguments.get("task_id").is_some_and(|value| {
                        value.as_str().and_then(|s| Uuid::parse_str(s).ok()) != Some(task.id)
                    }) {
                        log_task_fenced(
                            pool,
                            task.id,
                            claim_token,
                            "warn",
                            &format!("Tool {name} rejected mismatched task_id"),
                        )
                        .await?;
                        prompt.push_str(&format!(
                            "\n\nTool {name} result:\n{{\"error\":\"task_id does not match the running task\"}}\n"
                        ));
                        continue;
                    }

                    arguments
                        .as_object_mut()
                        .expect("validated arguments")
                        .insert("task_id".into(), Value::String(task.id.to_string()));

                    if requires_approval(&name) {
                        match build_proposal_draft(task.id, &name, &arguments) {
                            Ok(draft) => {
                                log_task_fenced(
                                    pool,
                                    task.id,
                                    claim_token,
                                    "info",
                                    &format!("Tool {name} ditahan untuk persetujuan pengguna"),
                                )
                                .await?;
                                return Ok(AgentOutcome::PendingAction(draft));
                            }
                            Err(reason) => {
                                let detail = truncate_utf8_chars(&reason.to_string(), 300);
                                log_task_fenced(
                                    pool,
                                    task.id,
                                    claim_token,
                                    "warn",
                                    &format!("Tool {name} diblokir sebelum proposal: {detail}"),
                                )
                                .await?;
                                prompt.push_str(&format!(
                                    "\n\nTool {name} result:\n{}\n",
                                    json!({"error": detail})
                                ));
                                continue;
                            }
                        }
                    }

                    let result = match find_tool(&name)
                        .expect("allowed tool is registered")
                        .execute(&arguments, &ToolContext { task_id: task.id })
                        .await
                    {
                        Ok(output) => {
                            log_task_fenced(
                                pool,
                                task.id,
                                claim_token,
                                "info",
                                &format!("Tool {name} completed"),
                            )
                            .await?;
                            output
                        }
                        Err(error) => {
                            let detail =
                                if ["web_search", "http_get_summary"].contains(&name.as_str()) {
                                    "request failed".to_owned()
                                } else {
                                    truncate_utf8_chars(&error.to_string(), 300)
                                };
                            log_task_fenced(
                                pool,
                                task.id,
                                claim_token,
                                "warn",
                                &format!("Tool {name} failed: {detail}"),
                            )
                            .await?;
                            json!({"error":detail})
                        }
                    };
                    prompt.push_str(&format!("\n\nTool {name} result:\n{result}\n"));
                }
                prompt.push_str("Use the tool results to answer the original instruction, or request another permitted tool action if needed.");
                continue;
            }
        }
        if agent.supervisor && task.parent_task_id.is_none() {
            return Ok(AgentOutcome::Final(reply.content));
        }
        if let Some(final_text) = parse_final(&reply.content) {
            return Ok(AgentOutcome::Final(final_text));
        }
        return Ok(AgentOutcome::Final(reply.content));
    }
}

fn redact_value_for_preview(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, v) in map {
                let lower = k.to_ascii_lowercase();
                if [
                    "token",
                    "secret",
                    "password",
                    "api_key",
                    "authorization",
                    "key",
                ]
                .iter()
                .any(|needle| lower.contains(needle))
                {
                    out.insert(k.clone(), Value::String("[REDACTED]".into()));
                } else {
                    out.insert(k.clone(), redact_value_for_preview(v));
                }
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(redact_value_for_preview).collect()),
        other => other.clone(),
    }
}

fn build_proposal_draft(
    task_id: Uuid,
    tool_name: &str,
    arguments: &Value,
) -> anyhow::Result<ProposalDraft> {
    match tool_name {
        "webhook_post" => {
            let raw_url = arguments
                .get("url")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| anyhow::anyhow!("Pratinjau webhook memerlukan URL tujuan"))?;
            let safe_url = secrets::sanitize_url_for_display(raw_url)
                .ok_or_else(|| anyhow::anyhow!("URL webhook harus HTTP/HTTPS yang valid"))?;
            let payload = arguments
                .get("payload")
                .filter(|v| !v.is_null())
                .ok_or_else(|| anyhow::anyhow!("Pratinjau webhook memerlukan payload"))?;
            let redacted = redact_value_for_preview(payload);
            let payload_preview = truncate_utf8_chars(&redacted.to_string(), 220);
            let summary =
                format!("Kirim webhook POST ke {safe_url} dengan payload {payload_preview}");
            let preview_content = format!("Menunggu persetujuan untuk mengirim webhook:\nTujuan: {safe_url}\nPayload: {payload_preview}");
            Ok(ProposalDraft {
                tool_name: tool_name.to_owned(),
                arguments_snapshot: arguments.clone(),
                artifact_refs: json!([]),
                target_label: truncate_utf8_chars(&safe_url, 120),
                summary: sanitize_pg_text(&summary),
                preview_content: sanitize_pg_text(&preview_content),
            })
        }
        "youtube_upload" => {
            let filename = arguments
                .get("filename")
                .and_then(Value::as_str)
                .unwrap_or("output.mp4");
            if !filename.to_ascii_lowercase().ends_with(".mp4") {
                anyhow::bail!("File unggahan YouTube harus berformat .mp4");
            }
            let (sha256, size_bytes) =
                workspace::file_sha256_and_size(task_id, filename).map_err(|_| {
                    anyhow::anyhow!(
                        "File video '{filename}' belum tersedia untuk pratinjau unggahan"
                    )
                })?;
            if size_bytes == 0 || size_bytes > 25_000_000 {
                anyhow::bail!("Ukuran file video tidak valid untuk unggahan YouTube");
            }
            let title = arguments
                .get("title")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.chars().count() <= 100)
                .unwrap_or("AI Command Center Video");
            let privacy = arguments
                .get("privacy_status")
                .and_then(Value::as_str)
                .unwrap_or("private");
            if !["private", "unlisted", "public"].contains(&privacy) {
                anyhow::bail!("privacy_status tidak valid");
            }
            let safe_title = truncate_utf8_chars(title, 100);
            let summary = format!(
                "Unggah '{filename}' ({size_bytes} byte) ke YouTube ({privacy}): {safe_title}"
            );
            let preview_content = format!(
                "Menunggu persetujuan untuk mengunggah video ke YouTube:\nFile: {filename} ({size_bytes} byte)\nJudul: {safe_title}\nPrivasi: {privacy}"
            );
            Ok(ProposalDraft {
                tool_name: tool_name.to_owned(),
                arguments_snapshot: arguments.clone(),
                artifact_refs: json!([{ "name": filename, "size_bytes": size_bytes, "sha256": sha256 }]),
                target_label: truncate_utf8_chars(&format!("YouTube ({privacy}): {filename}"), 120),
                summary: sanitize_pg_text(&summary),
                preview_content: sanitize_pg_text(&preview_content),
            })
        }
        "workspace_run_command" => {
            let command = arguments
                .get("command")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("command wajib diisi"))?;
            if !["npm", "npx", "node", "python", "cargo", "ffmpeg"].contains(&command) {
                anyhow::bail!("Perintah tidak termasuk dalam allowlist");
            }
            let args = arguments
                .get("args")
                .and_then(Value::as_array)
                .ok_or_else(|| anyhow::anyhow!("args harus berupa array string"))?;
            if args.len() > 64 {
                anyhow::bail!("Terlalu banyak argumen perintah");
            }
            let mut str_args = Vec::with_capacity(args.len());
            for val in args {
                let s = val
                    .as_str()
                    .ok_or_else(|| anyhow::anyhow!("argumen perintah harus berupa string"))?;
                if s.len() > 2048 || s.contains('\0') {
                    anyhow::bail!("argumen perintah tidak valid");
                }
                str_args.push(s.to_owned());
            }
            let args_preview = truncate_utf8_chars(&str_args.join(" "), 160);
            let mut refs = Vec::new();
            if let Ok(files) = workspace::list_files(task_id) {
                for (name, _) in files.into_iter().take(20) {
                    if let Ok((sha, size)) = workspace::file_sha256_and_size(task_id, &name) {
                        refs.push(json!({"name": name, "size_bytes": size, "sha256": sha}));
                    }
                }
            }
            let summary = format!("Jalankan '{command} {args_preview}' di sandbox workspace");
            let preview_content = format!(
                "Menunggu persetujuan untuk menjalankan perintah di sandbox:\nPerintah: {command} {args_preview}"
            );
            Ok(ProposalDraft {
                tool_name: tool_name.to_owned(),
                arguments_snapshot: arguments.clone(),
                artifact_refs: Value::Array(refs),
                target_label: truncate_utf8_chars(&format!("Sandbox: {command}"), 120),
                summary: sanitize_pg_text(&summary),
                preview_content: sanitize_pg_text(&preview_content),
            })
        }
        other => anyhow::bail!(
            "Tool '{other}' memerlukan persetujuan tetapi tidak memiliki skema pratinjau"
        ),
    }
}

fn verify_artifact_refs(task_id: Uuid, artifact_refs: &Value) -> anyhow::Result<()> {
    let Some(items) = artifact_refs.as_array() else {
        return Ok(());
    };
    for item in items {
        let name = item
            .get("name")
            .and_then(Value::as_str)
            .context("invalid artifact reference name")?;
        let expected_sha = item
            .get("sha256")
            .and_then(Value::as_str)
            .context("invalid artifact reference sha256")?;
        let expected_size = item
            .get("size_bytes")
            .and_then(Value::as_u64)
            .context("invalid artifact reference size")?;
        let (actual_sha, actual_size) = workspace::file_sha256_and_size(task_id, name)?;
        anyhow::ensure!(
            actual_sha == expected_sha && actual_size == expected_size,
            "artefak '{name}' berubah sejak proposal disetujui"
        );
    }
    Ok(())
}

fn parse_json_response(content: &str) -> Option<Value> {
    let text = content.trim();
    let text = if text.starts_with("```") {
        let start = text.find('\n')? + 1;
        let end = text.rfind("```")?;
        text.get(start..end)?.trim()
    } else {
        text
    };
    serde_json::from_str(text).ok()
}

pub fn parse_tool_calls(content: &str) -> Option<Vec<(String, Value)>> {
    let value = parse_json_response(content)?;
    let entries: Vec<Value> =
        if let Some(actions) = value.get("actions").or_else(|| value.get("tool_calls")) {
            actions.as_array()?.clone()
        } else {
            vec![value]
        };
    if entries.is_empty() {
        return None;
    }
    entries
        .into_iter()
        .map(|entry| {
            let name = entry
                .get("tool")
                .or_else(|| entry.get("action"))?
                .as_str()?
                .to_owned();
            let arguments = entry
                .get("arguments")
                .or_else(|| entry.get("input"))
                .or_else(|| entry.get("parameters"))?
                .as_object()?
                .clone();
            Some((name, Value::Object(arguments)))
        })
        .collect()
}

fn parse_final(content: &str) -> Option<String> {
    parse_json_response(content)?
        .get("final")?
        .as_str()
        .map(str::to_owned)
}

async fn record_usage(
    pool: &mut sqlx::PgConnection,
    task: &Task,
    claim_token: Uuid,
    step_seq: i32,
    reply: &llm::LlmReply,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO api_usage (division_id,agent_id,task_id,provider_id,input_tokens,output_tokens,estimated_cost_usd,latency_ms,claim_token,step_seq) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING",
    )
    .bind(task.division_id)
    .bind(task.agent_id)
    .bind(task.id)
    .bind(reply.provider_id)
    .bind(reply.input_tokens)
    .bind(reply.output_tokens)
    .bind(reply.estimated_cost_usd)
    .bind(reply.latency_ms)
    .bind(claim_token)
    .bind(step_seq)
    .execute(pool)
    .await?;
    Ok(())
}

pub(crate) async fn log_task_fenced(
    pool: &PgPool,
    task_id: Uuid,
    claim_token: Uuid,
    level: &str,
    message: &str,
) -> Result<(), sqlx::Error> {
    let safe_msg = sanitize_pg_text(message);
    sqlx::query(
        "INSERT INTO task_logs (task_id,level,message) \
         SELECT $1,$2,$3 WHERE EXISTS(SELECT 1 FROM tasks WHERE id=$1 AND status='running' AND claim_token=$4)",
    )
    .bind(task_id)
    .bind(level)
    .bind(safe_msg)
    .bind(claim_token)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn fail_task_fenced(
    pool: &PgPool,
    id: Uuid,
    claim_token: Option<Uuid>,
    message: &str,
) -> Result<bool, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let res = match claim_token {
        Some(token) => {
            sqlx::query(
                "UPDATE tasks SET status='failed',claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running' AND claim_token=$2",
            )
            .bind(id)
            .bind(token)
            .execute(&mut *tx)
            .await?
        }
        None => {
            sqlx::query(
                "UPDATE tasks SET status='failed',claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 AND status='running'",
            )
            .bind(id)
            .execute(&mut *tx)
            .await?
        }
    };
    if res.rows_affected() == 0 {
        tx.rollback().await?;
        return Ok(false);
    }
    sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'error',$2)")
        .bind(id)
        .bind(truncate_utf8_chars(message, 2000))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(true)
}

pub async fn enqueue_scheduled_at(pool: &PgPool, at: DateTime<Utc>) -> anyhow::Result<()> {
    let now = at.with_nanosecond(0).context("invalid timestamp")?;
    let agents = sqlx::query_as::<_, Agent>(
        "SELECT a.* FROM agents a \
         JOIN divisions d ON d.id = a.division_id \
         WHERE a.is_active=true AND d.is_active=true AND a.schedule_cron IS NOT NULL AND budget_available(a.division_id)",
    )
    .fetch_all(pool)
    .await?;
    for agent in agents {
        let expression = agent.schedule_cron.as_deref().unwrap_or_default();
        match schedule_matches(expression, now) {
            Ok(true) => {
                let payload = json!({"scheduled_for": now.to_rfc3339()});
                sqlx::query("INSERT INTO tasks (division_id,agent_id,instruction,input_payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING")
                    .bind(agent.division_id)
                    .bind(agent.id)
                    .bind(format!("Scheduled task for {}", agent.name))
                    .bind(payload)
                    .execute(pool)
                    .await?;
            }
            Ok(false) => {}
            Err(error) => tracing::warn!(agent_id=%agent.id, %error, "invalid cron expression"),
        }
    }
    Ok(())
}

pub async fn enqueue_scheduled(pool: &PgPool) -> anyhow::Result<()> {
    enqueue_scheduled_at(pool, Utc::now()).await
}

fn schedule_matches(expression: &str, at: DateTime<Utc>) -> Result<bool, String> {
    if expression.split_whitespace().count() == 5 && at.second() != 0 {
        return Ok(false);
    }
    cron_matches(expression, at)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tools::{Tool, WorkspaceRunCommand, WorkspaceWriteFile};

    #[test]
    fn parses_sequential_action_blocks() {
        let calls = parse_tool_calls(r#"{"actions":[{"tool":"workspace_write_file","arguments":{"path":"a.txt","content":"hello"}},{"action":"render_short_video","input":{"script":"hello"}}]}"#).unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].0, "workspace_write_file");
        assert_eq!(calls[1].0, "render_short_video");
    }

    #[test]
    fn preserves_utf8_indonesian_arabic_emoji_and_newlines() {
        let input = "Halo dunia!\nمرحبا بالعالم\n🚀🎉 Café — uji\0";
        let sanitized = sanitize_pg_text(input);
        assert_eq!(sanitized, "Halo dunia!\nمرحبا بالعالم\n🚀🎉 Café — uji");
        assert_eq!(truncate_utf8_chars("مرحبا🚀!", 6), "مرحبا🚀…");
    }

    #[tokio::test]
    async fn rejects_workspace_traversal_and_unlisted_commands() {
        let task_id = Uuid::new_v4();
        let context = ToolContext { task_id };
        let write = WorkspaceWriteFile;
        assert!(write
            .execute(
                &json!({"task_id":task_id,"path":"../escape.txt","content":"bad"}),
                &context
            )
            .await
            .is_err());
        let command = WorkspaceRunCommand;
        assert!(command
            .execute(
                &json!({"task_id":task_id,"command":"powershell","args":[]}),
                &context
            )
            .await
            .is_err());
    }

    #[tokio::test]
    async fn writes_a_file_inside_its_task_workspace() {
        let task_id = Uuid::new_v4();
        let context = ToolContext { task_id };
        let result = WorkspaceWriteFile
            .execute(
                &json!({
                    "task_id":task_id,"path":"src/example.txt","content":"hello"
                }),
                &context,
            )
            .await
            .unwrap();
        assert_eq!(result["name"], "src/example.txt");
        let path = workspace::resolve_file(task_id, "src/example.txt", false).unwrap();
        assert_eq!(tokio::fs::read_to_string(path).await.unwrap(), "hello");
        let directory = workspace::task_dir(task_id).canonicalize().unwrap();
        let root = workspace::root().canonicalize().unwrap();
        assert!(directory.starts_with(&root));
        tokio::fs::remove_dir_all(directory).await.unwrap();
    }
}
