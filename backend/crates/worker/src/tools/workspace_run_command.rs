use super::{Tool, ToolContext};
use async_trait::async_trait;
use serde_json::{json, Value};
use shared::workspace;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::io::{AsyncRead, AsyncReadExt};

pub struct WorkspaceRunCommand;

#[tokio::test]
#[ignore = "requires the acc-command:local Docker image"]
async fn isolated_command() {
    let task_id = uuid::Uuid::new_v4();
    let dir = workspace::task_dir(task_id);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        // The disposable test directory must allow the container's UID to create its probe.
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o733)).unwrap();
    }
    let ctx = ToolContext { task_id };
    let input = json!({"task_id":task_id,"command":"python","args":["-c",
        "import os; assert os.getuid()==65534 and not os.getenv('API_TOKEN') and os.listdir('/sys/class/net')==['lo']; assert os.statvfs('/').f_flag & os.ST_RDONLY; open('probe','w').write('ok')"]});
    let result = WorkspaceRunCommand.execute(&input, &ctx).await.unwrap();
    assert_eq!(result["success"], true, "{result}");
    assert_eq!(std::fs::read_to_string(dir.join("probe")).unwrap(), "ok");
    std::fs::remove_file(dir.join("probe")).unwrap();
    std::fs::remove_dir(dir).unwrap();
}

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
        if std::env::var("ENABLE_WORKSPACE_COMMANDS").as_deref() != Ok("true") {
            anyhow::bail!("workspace commands are disabled; set ENABLE_WORKSPACE_COMMANDS=true to allow Docker sandbox execution");
        }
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
        let root = workspace::root().canonicalize()?;
        let dir = directory.canonicalize()?;
        anyhow::ensure!(
            dir.parent() == Some(root.as_path()) && dir.file_name() == directory.file_name(),
            "invalid task directory"
        );
        let mut source = dir
            .to_str()
            .ok_or_else(|| anyhow::anyhow!("invalid path"))?
            .to_owned();
        let mut options = Vec::<String>::new();
        let executable = if cfg!(windows) {
            source = source.trim_start_matches(r"\\?\").replace('\\', "/");
            anyhow::ensure!(
                source.as_bytes().get(1) == Some(&b':'),
                "expected local drive"
            );
            source = format!("/mnt/{}{}", source[..1].to_lowercase(), &source[2..]);
            options.extend(["-d", "Ubuntu", "--exec", "docker"].map(String::from));
            "wsl.exe"
        } else {
            "docker"
        };
        anyhow::ensure!(!source.contains([',', '"']), "unsupported mount path");
        options.extend(
            [
                "run",
                "--rm",
                "--pull=never",
                "--network=none",
                "--read-only",
                "--cap-drop=ALL",
                "--security-opt=no-new-privileges",
                "--memory=512m",
                "--cpus=1",
                "--pids-limit=64",
                "--user=65534:65534",
                "--tmpfs=/tmp:rw,nosuid,nodev,size=64m",
                "--mount",
            ]
            .map(String::from),
        );
        options.push(format!(
            "type=bind,src={source},dst=/work,bind-recursive=disabled"
        ));
        options.extend(["acc-command:local".to_string(), command.to_string()]);
        options.extend(args);
        let output = run_process(executable, &options, &root, Duration::from_secs(65)).await?;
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
    let mut process = tokio::process::Command::new(command);
    process.env_clear();
    for k in [
        "PATH",
        "SystemRoot",
        "WINDIR",
        "USERPROFILE",
        "LOCALAPPDATA",
        "TEMP",
        "TMP",
        "HOME",
        "XDG_RUNTIME_DIR",
    ] {
        if let Some(value) = std::env::var_os(k) {
            process.env(k, value);
        }
    }
    process
        .args(args)
        .current_dir(directory)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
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
