use serde::Serialize;

#[derive(Clone, Copy, Serialize)]
pub struct ToolInfo {
    pub name: &'static str,
    pub description: &'static str,
}

pub const BUILTIN_TOOLS: [ToolInfo; 7] = [
    ToolInfo {
        name: "web_search",
        description: "Search the live web for a query and return up to five titles, URLs, and snippets. Arguments: {\"query\":\"...\"}.",
    },
    ToolInfo {
        name: "webhook_post",
        description: "POST a JSON payload to an HTTP or HTTPS webhook. Arguments: {\"url\":\"https://...\",\"payload\":{...}}.",
    },
    ToolInfo {
        name: "http_get_summary",
        description: "Fetch an HTTP or HTTPS page and return its first 1200 bytes as a summary. Arguments: {\"url\":\"https://...\"}.",
    },
    ToolInfo {
        name: "workspace_write_file",
        description: "Write a UTF-8 file inside this task's workspace. Arguments: {\"task_id\":\"uuid\",\"path\":\"relative/path\",\"content\":\"...\"}.",
    },
    ToolInfo {
        name: "workspace_run_command",
        description: "Run npm, npx, node, python, cargo, or ffmpeg inside this task's workspace (60s limit). Arguments: {\"task_id\":\"uuid\",\"command\":\"npm\",\"args\":[\"...\"]}.",
    },
    ToolInfo {
        name: "render_short_video",
        description: "Render output.mp4 with ffmpeg from script text and optional image_url/audio_url. Arguments: {\"task_id\":\"uuid\",\"script\":\"...\",\"orientation\":\"vertical|landscape\",\"duration_seconds\":8}.",
    },
    ToolInfo {
        name: "youtube_upload",
        description: "Upload a workspace MP4 to YouTube using configured OAuth credentials. Arguments: {\"task_id\":\"uuid\",\"filename\":\"output.mp4\",\"title\":\"...\",\"description\":\"...\",\"privacy_status\":\"private\"}.",
    },
];

pub fn is_known_tool(name: &str) -> bool {
    BUILTIN_TOOLS.iter().any(|tool| tool.name == name)
}

/// Tools that perform external network mutations, uploads, or host/container commands require
/// explicit user approval on an immutable snapshot before execution.
pub fn requires_approval(name: &str) -> bool {
    matches!(
        name,
        "webhook_post" | "youtube_upload" | "workspace_run_command"
    )
}

pub fn validate_cron_expr(expression: &str) -> Result<(), String> {
    let fields: Vec<_> = expression.split_whitespace().collect();
    let bounds: &[(u32, u32)] = match fields.len() {
        5 => &[(0, 59), (0, 23), (1, 31), (1, 12), (0, 7)],
        6 => &[(0, 59), (0, 59), (0, 23), (1, 31), (1, 12), (0, 7)],
        _ => return Err("cron expression must have 5 or 6 fields".into()),
    };
    for (field, &(min, max)) in fields.iter().zip(bounds.iter()) {
        for item in field.split(',') {
            if item.is_empty() {
                return Err("empty cron list item".into());
            }
            let (range, step) = match item.split_once('/') {
                Some((r, s)) => (r, s.parse::<u32>().map_err(|_| "invalid cron step")?),
                None => (item, 1),
            };
            if step == 0 {
                return Err("cron step must be positive".into());
            }
            if range != "*" {
                if let Some((a, b)) = range.split_once('-') {
                    let start = a.parse::<u32>().map_err(|_| "invalid cron range")?;
                    let end = b.parse::<u32>().map_err(|_| "invalid cron range")?;
                    if start > end || start < min || end > max {
                        return Err("cron range out of bounds".into());
                    }
                } else {
                    let n = range.parse::<u32>().map_err(|_| "invalid cron value")?;
                    if n < min || n > max {
                        return Err("cron value out of bounds".into());
                    }
                }
            }
        }
    }
    Ok(())
}
