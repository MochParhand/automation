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
