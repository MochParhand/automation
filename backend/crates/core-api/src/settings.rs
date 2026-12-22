use super::{ApiError, ApiResult, AppState};
use axum::{extract::State, Json};
use serde::Serialize;
use serde_json::Value;
use sqlx::Row;

#[derive(Serialize)]
pub(super) struct SettingsResponse {
    telegram_bot_token: Option<String>,
    telegram_bot_token_masked: Option<String>,
    has_telegram_bot_token: bool,
    telegram_chat_id: Option<String>,
    notify_webhook_url: Option<String>,
    notification_webhook_url: Option<String>,
}

pub(super) async fn get_settings(State(state): State<AppState>) -> ApiResult<SettingsResponse> {
    let rows = sqlx::query("SELECT key,value FROM settings")
        .fetch_all(&state.pool)
        .await?;
    let mut token = None;
    let mut chat_id = None;
    let mut webhook = None;
    for row in rows {
        let key: String = row.try_get("key")?;
        let value: String = row.try_get("value")?;
        match key.as_str() {
            "telegram_bot_token" => match shared::secrets::decrypt(&value) {
                Ok(plain) if !plain.trim().is_empty() => token = Some(plain),
                Ok(_) => {}
                Err(error) => {
                    tracing::error!(%error, "telegram_bot_token decryption failed");
                }
            },
            "telegram_chat_id" => chat_id = Some(value),
            "notify_webhook_url" => webhook = Some(value),
            _ => {}
        }
    }
    let masked = token.as_ref().map(|token: &String| {
        if token.chars().count() < 8 {
            "••••".to_owned()
        } else {
            format!(
                "••••{}",
                token
                    .chars()
                    .rev()
                    .take(4)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect::<String>()
            )
        }
    });
    Ok(Json(SettingsResponse {
        telegram_bot_token_masked: masked.clone(),
        telegram_bot_token: masked,
        has_telegram_bot_token: token.is_some(),
        telegram_chat_id: chat_id,
        notification_webhook_url: webhook.clone(),
        notify_webhook_url: webhook,
    }))
}

pub(super) async fn put_settings(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> ApiResult<SettingsResponse> {
    let fields = body
        .as_object()
        .ok_or_else(|| ApiError::bad("settings must be a JSON object"))?;
    let mut changes = Vec::new();
    for (key, value) in fields {
        let canonical_key = match key.as_str() {
            "telegram_bot_token" => "telegram_bot_token",
            "telegram_chat_id" => "telegram_chat_id",
            "notify_webhook_url" | "notification_webhook_url" => "notify_webhook_url",
            _ => return Err(ApiError::bad("unknown setting")),
        };
        let value = if value.is_null() {
            None
        } else {
            Some(
                value
                    .as_str()
                    .ok_or_else(|| ApiError::bad("settings values must be strings or null"))?
                    .trim()
                    .to_owned(),
            )
        };
        if canonical_key == "notify_webhook_url" {
            if let Some(url) = value.as_ref().filter(|v| !v.is_empty()) {
                let parsed =
                    reqwest::Url::parse(url).map_err(|_| ApiError::bad("invalid webhook URL"))?;
                if !["http", "https"].contains(&parsed.scheme()) {
                    return Err(ApiError::bad("invalid webhook URL scheme"));
                }
            }
        }
        changes.push((canonical_key, value));
    }
    let mut tx = state.pool.begin().await?;
    for (key, value) in changes {
        if key == "telegram_bot_token" && value.as_deref().is_some_and(|v| v.starts_with("••••"))
        {
            continue;
        }
        if key == "telegram_bot_token" && value.as_deref().is_some_and(str::is_empty) {
            return Err(ApiError::bad(
                "telegram_bot_token cannot be empty; send null to clear it",
            ));
        }
        if let Some(value) = value.filter(|v| !v.is_empty()) {
            let stored = if key == "telegram_bot_token" {
                shared::secrets::encrypt(&value).map_err(ApiError::internal)?
            } else {
                value
            };
            sqlx::query("INSERT INTO settings (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()")
                .bind(key).bind(stored).execute(&mut *tx).await?;
        } else {
            sqlx::query("DELETE FROM settings WHERE key=$1")
                .bind(key)
                .execute(&mut *tx)
                .await?;
        }
    }
    tx.commit().await?;
    get_settings(State(state)).await
}
