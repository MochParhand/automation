use super::{Tool, ToolContext};
use async_trait::async_trait;
use reqwest::header::{CONTENT_LENGTH, CONTENT_TYPE, LOCATION};
use serde_json::{json, Value};
use shared::workspace;
use std::{env, time::Duration};

pub struct YouTubeUpload {
    client: reqwest::Client,
}

impl YouTubeUpload {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::new(),
        }
    }

    async fn access_token(&self) -> anyhow::Result<String> {
        let refresh = env::var("YOUTUBE_REFRESH_TOKEN").unwrap_or_default();
        let client_id = env::var("YOUTUBE_CLIENT_ID").unwrap_or_default();
        let client_secret = env::var("YOUTUBE_CLIENT_SECRET").unwrap_or_default();
        if !refresh.is_empty() && !client_id.is_empty() && !client_secret.is_empty() {
            let mut form = reqwest::Url::parse("https://oauth2.googleapis.com/token")?;
            form.query_pairs_mut()
                .append_pair("client_id", &client_id)
                .append_pair("client_secret", &client_secret)
                .append_pair("refresh_token", &refresh)
                .append_pair("grant_type", "refresh_token");
            let body = form.query().unwrap_or_default().to_owned();
            let response = self
                .client
                .post("https://oauth2.googleapis.com/token")
                .header(CONTENT_TYPE, "application/x-www-form-urlencoded")
                .body(body)
                .timeout(Duration::from_secs(20))
                .send()
                .await?;
            if !response.status().is_success() {
                anyhow::bail!(
                    "YouTube OAuth token refresh failed (HTTP {})",
                    response.status()
                );
            }
            let value: Value = response.json().await?;
            return value
                .get("access_token")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .ok_or_else(|| anyhow::anyhow!("YouTube OAuth refresh returned no access token"));
        }
        if let Ok(token) = env::var("YOUTUBE_ACCESS_TOKEN") {
            if !token.trim().is_empty() {
                return Ok(token);
            }
        }
        if env::var("YOUTUBE_API_KEY").is_ok_and(|key| !key.is_empty()) {
            anyhow::bail!("YouTube upload requires OAuth; an API key alone cannot upload videos");
        }
        anyhow::bail!("YouTube OAuth is not configured: set YOUTUBE_ACCESS_TOKEN or YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, and YOUTUBE_REFRESH_TOKEN")
    }
}

#[async_trait]
impl Tool for YouTubeUpload {
    fn name(&self) -> &'static str {
        "youtube_upload"
    }
    fn description(&self) -> &'static str {
        shared::tools::BUILTIN_TOOLS[6].description
    }

    async fn execute(&self, input: &Value, context: &ToolContext) -> anyhow::Result<Value> {
        context.verify(input)?;
        let token = self.access_token().await?;
        let filename = input
            .get("filename")
            .and_then(Value::as_str)
            .unwrap_or("output.mp4");
        if !filename.to_ascii_lowercase().ends_with(".mp4") {
            anyhow::bail!("filename must be an MP4");
        }
        let path = workspace::resolve_file(context.task_id, filename, false)?;
        let size = tokio::fs::metadata(&path).await?.len();
        if size == 0 {
            anyhow::bail!("video file is empty");
        }
        if size > 25_000_000 {
            anyhow::bail!("video exceeds 25 MB upload limit");
        }
        let title = input
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("AI Command Center Video");
        if title.chars().count() > 100 || title.trim().is_empty() {
            anyhow::bail!("invalid YouTube title");
        }
        let description = input
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("");
        let privacy = input
            .get("privacy_status")
            .and_then(Value::as_str)
            .unwrap_or("private");
        if !["private", "unlisted", "public"].contains(&privacy) {
            anyhow::bail!("invalid privacy_status");
        }
        let session = self.client.post("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status")
            .bearer_auth(&token).header("X-Upload-Content-Type", "video/mp4")
            .header("X-Upload-Content-Length", size.to_string())
            .json(&json!({"snippet":{"title":title,"description":description},
                "status":{"privacyStatus":privacy}}))
            .timeout(Duration::from_secs(30)).send().await?;
        if !session.status().is_success() {
            anyhow::bail!("YouTube upload session failed (HTTP {})", session.status());
        }
        let location = session
            .headers()
            .get(LOCATION)
            .ok_or_else(|| anyhow::anyhow!("YouTube upload session returned no Location header"))?
            .to_str()?;
        let upload_url = reqwest::Url::parse(location)?;
        if upload_url.scheme() != "https"
            || !upload_url
                .host_str()
                .is_some_and(|host| host == "googleapis.com" || host.ends_with(".googleapis.com"))
        {
            anyhow::bail!("YouTube upload session returned an untrusted Location");
        }
        let video = tokio::fs::read(&path).await?;
        let upload = self
            .client
            .put(upload_url)
            .bearer_auth(&token)
            .header(CONTENT_TYPE, "video/mp4")
            .header(CONTENT_LENGTH, size)
            .body(video)
            .timeout(Duration::from_secs(600))
            .send()
            .await?;
        if !upload.status().is_success() {
            anyhow::bail!("YouTube video upload failed (HTTP {})", upload.status());
        }
        let response: Value = upload.json().await?;
        let video_id = response
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow::anyhow!("YouTube upload response has no video ID"))?;
        Ok(
            json!({"video_id":video_id,"url":format!("https://www.youtube.com/watch?v={video_id}"),
            "filename":filename,"privacy_status":privacy,"size_bytes":size}),
        )
    }
}
