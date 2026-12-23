use shared::db;
use std::{env, time::Duration};
use tokio_cron_scheduler::{Job, JobScheduler};
use worker::{
    claim_next_task, enqueue_scheduled, execute_claimed_task, fail_task_fenced, is_content_task,
    StaleClaimError, WorkerConfig,
};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::from_path("../.env").ok();
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "worker=info,shared=info".into()),
        )
        .init();
    let pool = db::connect(&env::var("DATABASE_URL")?).await?;
    shared::secrets::validate_key()?;
    let cfg = WorkerConfig::from_env();

    let scheduler_pool = pool.clone();
    let mut scheduler = JobScheduler::new().await.map_err(anyhow::Error::msg)?;
    scheduler
        .add(
            Job::new_async("* * * * * *", move || {
                let pool = scheduler_pool.clone();
                async move {
                    if let Err(error) = enqueue_scheduled(&pool).await {
                        tracing::error!(%error, "cron enqueue failed");
                    }
                }
            })
            .map_err(anyhow::Error::msg)?,
        )
        .await
        .map_err(anyhow::Error::msg)?;
    scheduler.start().await.map_err(anyhow::Error::msg)?;
    enqueue_scheduled(&pool).await?;
    tracing::info!(worker_id = %cfg.worker_id, "worker started");

    loop {
        match claim_next_task(&pool, &cfg).await {
            Ok(Some(task)) => {
                if let Err(error) = execute_claimed_task(&pool, &task, &cfg).await {
                    if error.downcast_ref::<StaleClaimError>().is_some() {
                        tracing::warn!(task_id = %task.id, "aborted execution after losing claim");
                        continue;
                    }
                    tracing::error!(task_id=%task.id, %error, "task failed");
                    match fail_task_fenced(&pool, task.id, task.claim_token, &error.to_string())
                        .await
                    {
                        Ok(true) if matches!(is_content_task(&pool, task.id).await, Ok(false)) => {
                            worker::notifications::notify(
                                pool.clone(),
                                task,
                                "failed",
                                "Task execution failed".into(),
                            );
                        }
                        Ok(true) => {}
                        Ok(false) => {
                            tracing::warn!(task_id=%task.id, "skipped fail_task because claim changed");
                        }
                        Err(db_error) => {
                            tracing::error!(task_id=%task.id, %db_error, "failed to record task failure")
                        }
                    }
                }
            }
            Ok(None) => tokio::time::sleep(Duration::from_secs(3)).await,
            Err(error) => {
                tracing::error!(%error, "task claim failed");
                tokio::time::sleep(Duration::from_secs(3)).await;
            }
        }
    }
}
