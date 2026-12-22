use shared::models::{truncate_utf8_chars, Task};
use sqlx::{PgPool, Row};
use std::{collections::HashMap, time::Duration};

pub fn notify(pool: PgPool, task: Task, status: &'static str, result: String) {
    tokio::spawn(async move {
        if let Err(error) = deliver(&pool, &task, status, &result).await {
            tracing::warn!(task_id=%task.id, error=%error, "notification dispatch failed");
        }
    });
}

async fn deliver(
    pool: &PgPool,
    task: &Task,
    status: &str,
    result: &str,
) -> Result<(), sqlx::Error> {
    let rows = sqlx::query("SELECT key,value FROM settings WHERE key IN ('telegram_bot_token','telegram_chat_id','notify_webhook_url')")
        .fetch_all(pool).await?;
    let mut settings = HashMap::new();
    for row in rows {
        settings.insert(
            row.try_get::<String, _>("key")?,
            row.try_get::<String, _>("value")?,
        );
    }
    let text = format!(
        "Task {}: {}\nInstruction: {}\nResult: {}",
        task.id,
        status,
        short(&task.instruction),
        short(result)
    );
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
    {
        Ok(client) => client,
        Err(_) => {
            tracing::warn!(task_id=%task.id, "notification HTTP client unavailable");
            return Ok(());
        }
    };
    if let (Some(raw_token), Some(chat_id)) = (
        settings.get("telegram_bot_token"),
        settings.get("telegram_chat_id"),
    ) {
        let token = match shared::secrets::decrypt(raw_token) {
            Ok(plain) if !plain.trim().is_empty() => plain,
            Ok(_) => String::new(),
            Err(error) => {
                tracing::warn!(task_id=%task.id, %error, "failed to decrypt telegram_bot_token");
                String::new()
            }
        };
        if !token.is_empty() {
            let url = format!("https://api.telegram.org/bot{token}/sendMessage");
            match client
                .post(url)
                .json(&serde_json::json!({"chat_id":chat_id,"text":text}))
                .send()
                .await
            {
                Ok(response) if response.status().is_success() => {}
                Ok(response) => {
                    tracing::warn!(task_id=%task.id, status=%response.status(), "Telegram notification rejected")
                }
                Err(error) => {
                    tracing::warn!(task_id=%task.id, timeout=error.is_timeout(), "Telegram notification request failed")
                }
            }
        }
    }
    if let Some(url) = settings.get("notify_webhook_url") {
        match client
            .post(url)
            .json(&serde_json::json!({
                "task_id":task.id,"division_id":task.division_id,"agent_id":task.agent_id,
                "status":status,"summary":text,
            }))
            .send()
            .await
        {
            Ok(response) if response.status().is_success() => {}
            Ok(response) => {
                tracing::warn!(task_id=%task.id, status=%response.status(), "webhook notification rejected")
            }
            Err(error) => {
                tracing::warn!(task_id=%task.id, timeout=error.is_timeout(), "webhook notification request failed")
            }
        }
    }
    Ok(())
}

fn short(text: &str) -> String {
    truncate_utf8_chars(text, 180)
}
