use super::{Tool, ToolContext};
use async_trait::async_trait;
use serde_json::{json, Value};
use shared::workspace;

pub struct WorkspaceWriteFile;

#[async_trait]
impl Tool for WorkspaceWriteFile {
    fn name(&self) -> &'static str {
        "workspace_write_file"
    }
    fn description(&self) -> &'static str {
        shared::tools::BUILTIN_TOOLS[3].description
    }

    async fn execute(&self, input: &Value, context: &ToolContext) -> anyhow::Result<Value> {
        context.verify(input)?;
        let path = input
            .get("path")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("path required"))?;
        let content = input
            .get("content")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("content required"))?;
        if content.len() > 2_000_000 {
            anyhow::bail!("file content exceeds 2 MB limit");
        }
        let destination = workspace::resolve_file(context.task_id, path, true)?;
        tokio::fs::write(&destination, content).await?;
        Ok(
            json!({"name":path.replace('\\', "/"),"size_bytes":content.len(),
            "mime_type":workspace::mime_type(path)}),
        )
    }
}
