use super::{Tool, ToolContext};
use async_trait::async_trait;
use serde_json::{json, Value};
use std::time::Duration;

pub struct WebhookPost {
    client: reqwest::Client,
}

impl WebhookPost {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::new(),
        }
    }
}

#[async_trait]
impl Tool for WebhookPost {
    fn name(&self) -> &'static str {
        "webhook_post"
    }

    fn description(&self) -> &'static str {
        shared::tools::BUILTIN_TOOLS[1].description
    }

    async fn execute(&self, input: &Value, _context: &ToolContext) -> anyhow::Result<Value> {
        let url = input
            .get("url")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("url required"))?;
        let parsed = reqwest::Url::parse(url)?;
        if !["http", "https"].contains(&parsed.scheme()) {
            anyhow::bail!("unsupported URL scheme");
        }
        let payload = input
            .get("payload")
            .ok_or_else(|| anyhow::anyhow!("payload required"))?;
        let mut response = self
            .client
            .post(parsed)
            .json(payload)
            .timeout(Duration::from_secs(15))
            .send()
            .await?
            .error_for_status()?;
        let status = response.status().as_u16();
        let mut bytes = Vec::with_capacity(1200);
        while bytes.len() < 1200 {
            match response.chunk().await? {
                Some(chunk) => {
                    bytes.extend_from_slice(&chunk[..chunk.len().min(1200 - bytes.len())])
                }
                None => break,
            }
        }
        Ok(json!({"status":status,"body":String::from_utf8_lossy(&bytes)}))
    }
}
