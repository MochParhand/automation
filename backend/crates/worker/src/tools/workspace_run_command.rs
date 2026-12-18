use super::{Tool, ToolContext};
use async_trait::async_trait;
use serde_json::{json, Value};
use shared::workspace;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::io::{AsyncRead, AsyncReadExt};

pub struct WorkspaceRunCommand;

pub struct CommandOutput {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub stdout_truncated: bool,
    pub stderr_truncated: bool,
}

#[async_trait]
impl Tool for WorkspaceRunCommand {
    fn name(&self) -> &'static str {
        "workspace_run_command"
    }
    fn description(&self) -> &'static str {
        shared::tools::BUILTIN_TOOLS[4].description
    }

    async fn execute(&self, input: &Value, context: &ToolContext) -> anyhow::Result<Value> {
        context.verify(input)?;
        let command = input
            .get("command")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("command required"))?;
        if !["npm", "npx", "node", "python", "cargo", "ffmpeg"].contains(&command) {
            anyhow::bail!("command is not allowlisted");
        }
        let args = input
            .get("args")
            .and_then(Value::as_array)
            .ok_or_else(|| anyhow::anyhow!("args array required"))?;
        if args.len() > 64 {
            anyhow::bail!("too many command arguments");
        }
        let args: Vec<String> = args
            .iter()
            .map(|value| {
                value
                    .as_str()
                    .map(str::to_owned)
                    .ok_or_else(|| anyhow::anyhow!("command arguments must be strings"))
            })
            .collect::<anyhow::Result<_>>()?;
        if args.iter().any(|arg| arg.len() > 2048) {
            anyhow::bail!("command argument too long");
        }
        let directory = workspace::task_dir(context.task_id);
        tokio::fs::create_dir_all(&directory).await?;
        let output = run_process(command, &args, &directory, Duration::from_secs(60)).await?;
        Ok(
            json!({"command":command,"exit_code":output.exit_code,"success":output.exit_code==Some(0),
            "stdout":output.stdout,"stderr":output.stderr,
            "stdout_truncated":output.stdout_truncated,"stderr_truncated":output.stderr_truncated}),
        )
    }
}

pub async fn run_process(
    command: &str,
    args: &[String],
    directory: &Path,
    limit: Duration,
) -> anyhow::Result<CommandOutput> {
    let executable = if cfg!(windows) {
        match command { "npm" => "npm.cmd", "npx" => "npx.cmd", _ => command }
    } else { command };
    let mut process = tokio::process::Command::new(executable);
    process
        .args(args)
        .current_dir(directory)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for secret in [
        "DATABASE_URL",
        "PGPASSWORD",
        "GEMINI_API_KEY",
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "YOUTUBE_ACCESS_TOKEN",
        "YOUTUBE_REFRESH_TOKEN",
        "YOUTUBE_CLIENT_SECRET",
    ] {
        process.env_remove(secret);
    }
    let mut child = process.spawn()?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow::anyhow!("stdout unavailable"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| anyhow::anyhow!("stderr unavailable"))?;
    let stdout_reader = tokio::spawn(read_bounded(stdout, 32_000));
    let stderr_reader = tokio::spawn(read_bounded(stderr, 32_000));
    let status = match tokio::time::timeout(limit, child.wait()).await {
        Ok(result) => result?,
        Err(_) => {
            child.kill().await.ok();
            stdout_reader.abort();
            stderr_reader.abort();
            anyhow::bail!("command timed out after {} seconds", limit.as_secs());
        }
    };
    let (stdout, stdout_truncated) = stdout_reader.await??;
    let (stderr, stderr_truncated) = stderr_reader.await??;
    Ok(CommandOutput {
        exit_code: status.code(),
        stdout,
        stderr,
        stdout_truncated,
        stderr_truncated,
    })
}

async fn read_bounded<R: AsyncRead + Unpin>(
    mut reader: R,
    limit: usize,
) -> std::io::Result<(String, bool)> {
    let mut captured = Vec::with_capacity(limit);
    let mut truncated = false;
    let mut buffer = [0u8; 4096];
    loop {
        let count = reader.read(&mut buffer).await?;
        if count == 0 {
            break;
        }
        let remaining = limit.saturating_sub(captured.len());
        captured.extend_from_slice(&buffer[..count.min(remaining)]);
        if count > remaining {
            truncated = true;
        }
    }
    Ok((String::from_utf8_lossy(&captured).into_owned(), truncated))
}
