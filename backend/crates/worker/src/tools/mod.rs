use async_trait::async_trait;
use serde_json::Value;

mod render_short_video;
mod web_search;
mod webhook_post;
mod workspace_run_command;
mod workspace_write_file;
mod youtube_upload;

pub use render_short_video::RenderShortVideo;
use uuid::Uuid;
pub use web_search::WebSearch;
pub use webhook_post::WebhookPost;
pub use workspace_run_command::WorkspaceRunCommand;
pub use workspace_write_file::WorkspaceWriteFile;
pub use youtube_upload::YouTubeUpload;

pub struct ToolContext {
    pub task_id: Uuid,
}

impl ToolContext {
    pub fn verify(&self, input: &Value) -> anyhow::Result<()> {
        let supplied = input
            .get("task_id")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("task_id required"))?;
        if Uuid::parse_str(supplied)? != self.task_id {
            anyhow::bail!("task_id does not match the running task");
        }
        Ok(())
    }
}

pub struct HttpGetSummary {
    client: reqwest::Client,
}

impl HttpGetSummary {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::new(),
        }
    }
}

#[async_trait]
pub trait Tool: Send + Sync {
    fn name(&self) -> &'static str;
    fn description(&self) -> &'static str;
    async fn execute(&self, input: &Value, context: &ToolContext) -> anyhow::Result<Value>;
}

pub fn find_tool(name: &str) -> Option<Box<dyn Tool>> {
    match name {
        "http_get_summary" => Some(Box::new(HttpGetSummary::new())),
        "web_search" => Some(Box::new(WebSearch::new())),
        "webhook_post" => Some(Box::new(WebhookPost::new())),
        "workspace_write_file" => Some(Box::new(WorkspaceWriteFile)),
        "workspace_run_command" => Some(Box::new(WorkspaceRunCommand)),
        "render_short_video" => Some(Box::new(RenderShortVideo::new())),
        "youtube_upload" => Some(Box::new(YouTubeUpload::new())),
        _ => None,
    }
}

#[async_trait]
impl Tool for HttpGetSummary {
    fn name(&self) -> &'static str {
        "http_get_summary"
    }

    fn description(&self) -> &'static str {
        shared::tools::BUILTIN_TOOLS[2].description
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
        let mut response = self
            .client
            .get(parsed)
            .timeout(std::time::Duration::from_secs(10))
            .send()
            .await?
            .error_for_status()?;
        let mut bytes = Vec::with_capacity(1200);
        while bytes.len() < 1200 {
            match response.chunk().await? {
                Some(chunk) => {
                    bytes.extend_from_slice(&chunk[..chunk.len().min(1200 - bytes.len())])
                }
                None => break,
            }
        }
        let summary = String::from_utf8_lossy(&bytes).into_owned();
        Ok(serde_json::json!({"url":url,"summary":summary}))
    }
}
