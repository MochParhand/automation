use crate::models::LlmProviderConfig;
use async_trait::async_trait;
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::{
    env,
    time::{Duration, Instant},
};
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum LlmError {
    #[error("provider configuration: {0}")]
    Config(String),
    #[error("provider request failed")]
    Request(#[from] reqwest::Error),
    #[error("provider returned HTTP {status}: {body}")]
    Http { status: StatusCode, body: String },
    #[error("malformed provider response: {0}")]
    Response(String),
    #[error("database: {0}")]
    Database(#[from] sqlx::Error),
}

impl LlmError {
    pub fn retryable(&self) -> bool {
        matches!(self, Self::Http { .. } | Self::Request(_))
    }
}

#[derive(Debug, Clone)]
pub struct LlmReply {
    pub content: String,
    pub input_tokens: i32,
    pub output_tokens: i32,
    pub latency_ms: i32,
    pub provider_id: Uuid,
    pub estimated_cost_usd: f64,
}

#[async_trait]
pub trait LlmProvider: Send + Sync {
    async fn generate(
        &self,
        system_prompt: &str,
        prompt: &str,
    ) -> Result<(String, i32, i32), LlmError>;
}

struct OpenAiCompatibleAdapter {
    client: Client,
    url: String,
    key: String,
    model: String,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GeminiMode {
    GenerateContent,
    Interactions,
}

struct GeminiAdapter {
    client: Client,
    url: String,
    key: String,
    model: String,
    mode: GeminiMode,
}
struct ClaudeAdapter {
    client: Client,
    url: String,
    key: String,
    model: String,
}

async fn read_response(response: reqwest::Response) -> Result<Value, LlmError> {
    let status = response.status();
    if !status.is_success() {
        let path = response.url().path().to_owned();
        let text = response.text().await?;
        let mut chars = text.chars();
        let mut body: String = chars.by_ref().take(300).collect();
        if chars.next().is_some() {
            body.push('…');
        }
        if body.is_empty() {
            body = format!("(empty response body; request path {path})");
        }
        return Err(LlmError::Http { status, body });
    }
    Ok(response.json().await?)
}

fn token(value: &Value, key: &str) -> i32 {
    value
        .get(key)
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .clamp(0, i32::MAX as i64) as i32
}

#[async_trait]
impl LlmProvider for OpenAiCompatibleAdapter {
    async fn generate(
        &self,
        system_prompt: &str,
        prompt: &str,
    ) -> Result<(String, i32, i32), LlmError> {
        let mut request = self.client.post(&self.url).json(&json!({
            "model": self.model,
            "messages": [{"role":"system","content":system_prompt},{"role":"user","content":prompt}]
        }));
        if !self.key.is_empty() {
            request = request.bearer_auth(&self.key);
        }
        let body = read_response(request.send().await?).await?;
        let content = body
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .ok_or_else(|| LlmError::Response("missing choices[0].message.content".into()))?
            .to_owned();
        Ok((
            content,
            token(&body["usage"], "prompt_tokens"),
            token(&body["usage"], "completion_tokens"),
        ))
    }
}

fn collect_text_from_value(val: &Value, out: &mut Vec<String>) {
    match val {
        Value::String(s) if !s.trim().is_empty() => out.push(s.clone()),
        Value::Array(arr) => {
            for item in arr {
                collect_text_from_value(item, out);
            }
        }
        Value::Object(map) => {
            // Skip pure thought/signature blocks
            if map.get("type").and_then(Value::as_str) == Some("thought") {
                return;
            }
            if let Some(text) = map.get("text").and_then(Value::as_str) {
                if !text.trim().is_empty() {
                    out.push(text.to_owned());
                }
            }
            if let Some(content) = map.get("content") {
                collect_text_from_value(content, out);
            }
            if let Some(parts) = map.get("parts") {
                collect_text_from_value(parts, out);
            }
        }
        _ => {}
    }
}

fn extract_interactions_text(body: &Value) -> Option<String> {
    for key in ["steps", "outputs", "output"] {
        if let Some(node) = body.get(key) {
            let mut texts = Vec::new();
            collect_text_from_value(node, &mut texts);
            if !texts.is_empty() {
                return Some(texts.join("\n"));
            }
        }
    }

    body.pointer("/candidates/0/content/parts/0/text")
        .and_then(Value::as_str)
        .map(str::to_owned)
}

#[async_trait]
impl LlmProvider for GeminiAdapter {
    async fn generate(
        &self,
        system_prompt: &str,
        prompt: &str,
    ) -> Result<(String, i32, i32), LlmError> {
        match self.mode {
            GeminiMode::Interactions => {
                let mut payload = json!({
                    "model": self.model,
                    "input": prompt,
                });
                if !system_prompt.trim().is_empty() {
                    payload["system_instruction"] = json!(system_prompt);
                }
                let body = read_response(
                    self.client
                        .post(&self.url)
                        .header("x-goog-api-key", &self.key)
                        .json(&payload)
                        .send()
                        .await?,
                )
                .await?;
                let content = extract_interactions_text(&body).ok_or_else(|| {
                    LlmError::Response("missing Gemini interaction output text".into())
                })?;
                let usage = &body["usage"];
                let input_tokens =
                    token(usage, "total_input_tokens").max(token(usage, "input_tokens"));
                let output_tokens =
                    token(usage, "total_output_tokens").max(token(usage, "output_tokens"));
                Ok((content, input_tokens, output_tokens))
            }
            GeminiMode::GenerateContent => {
                let body = read_response(
                    self.client
                        .post(&self.url)
                        .header("x-goog-api-key", &self.key)
                        .json(&json!({
                            "system_instruction": {"parts":[{"text":system_prompt}]},
                            "contents": [{"role":"user","parts":[{"text":prompt}]}]
                        }))
                        .send()
                        .await?,
                )
                .await?;
                let content = body
                    .pointer("/candidates/0/content/parts/0/text")
                    .and_then(Value::as_str)
                    .ok_or_else(|| LlmError::Response("missing Gemini candidate text".into()))?
                    .to_owned();
                Ok((
                    content,
                    token(&body["usageMetadata"], "promptTokenCount"),
                    token(&body["usageMetadata"], "candidatesTokenCount"),
                ))
            }
        }
    }
}

#[async_trait]
impl LlmProvider for ClaudeAdapter {
    async fn generate(
        &self,
        system_prompt: &str,
        prompt: &str,
    ) -> Result<(String, i32, i32), LlmError> {
        let body = read_response(
            self.client
                .post(&self.url)
                .header("x-api-key", &self.key)
                .header("anthropic-version", "2023-06-01")
                .json(
                    &json!({"model":self.model,"max_tokens":4096,"system":system_prompt,
                "messages":[{"role":"user","content":prompt}]}),
                )
                .send()
                .await?,
        )
        .await?;
        let content = body["content"]
            .as_array()
            .map(|parts| {
                parts
                    .iter()
                    .filter_map(|part| part["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .filter(|s| !s.is_empty())
            .ok_or_else(|| LlmError::Response("missing Claude content".into()))?;
        Ok((
            content,
            token(&body["usage"], "input_tokens"),
            token(&body["usage"], "output_tokens"),
        ))
    }
}

pub fn effective_api_key(provider: &LlmProviderConfig) -> Option<String> {
    provider
        .api_key
        .as_deref()
        .filter(|key| !key.trim().is_empty())
        .and_then(|key| match crate::secrets::decrypt(key) {
            Ok(value) => Some(value),
            Err(error) => {
                tracing::error!(%error, "provider key decryption failed");
                None
            }
        })
        .or_else(|| {
            provider
                .api_key_env_var
                .as_deref()
                .filter(|name| !name.trim().is_empty())
                .and_then(|name| env::var(name).ok())
                .filter(|key| !key.trim().is_empty())
        })
}

pub fn provider_factory(provider: &LlmProviderConfig) -> Result<Box<dyn LlmProvider>, LlmError> {
    if !provider.is_active {
        return Err(LlmError::Config("provider is inactive".into()));
    }
    let key = effective_api_key(provider).unwrap_or_default();
    if key.is_empty() && provider.adapter_type != "openai_compatible" {
        return Err(LlmError::Config(
            "provider API key is not configured".into(),
        ));
    }
    let client = Client::builder().timeout(Duration::from_secs(90)).build()?;
    let base = provider.base_url.trim_end_matches('/');
    let model = provider.model_name.clone();
    match provider.adapter_type.as_str() {
        "openai_compatible" => Ok(Box::new(OpenAiCompatibleAdapter {
            client,
            key,
            model,
            url: if base.ends_with("/chat/completions") {
                base.into()
            } else {
                format!("{base}/chat/completions")
            },
        })),
        "gemini" => {
            let clean_model = model
                .trim()
                .strip_prefix("models/")
                .unwrap_or(model.trim())
                .to_owned();
            let use_interactions = base.contains("/interactions") || key.trim().starts_with("AQ.");
            let (mode, url) = if use_interactions {
                (GeminiMode::Interactions, gemini_interactions_url(base)?)
            } else {
                (GeminiMode::GenerateContent, gemini_url(base, &clean_model)?)
            };
            Ok(Box::new(GeminiAdapter {
                client,
                url,
                key,
                model: clean_model,
                mode,
            }))
        }
        "claude" => Ok(Box::new(ClaudeAdapter {
            client,
            key,
            model,
            url: if base.ends_with("/messages") {
                base.into()
            } else {
                format!("{base}/messages")
            },
        })),
        other => Err(LlmError::Config(format!("unsupported adapter {other}"))),
    }
}

fn gemini_url(base_url: &str, model_name: &str) -> Result<String, LlmError> {
    let base_url = base_url.trim().trim_end_matches('/');
    let mut url = reqwest::Url::parse(base_url)
        .map_err(|_| LlmError::Config("invalid Gemini base URL".into()))?;
    if !["http", "https"].contains(&url.scheme()) {
        return Err(LlmError::Config("invalid Gemini URL scheme".into()));
    }
    let model = model_name
        .trim()
        .strip_prefix("models/")
        .unwrap_or(model_name.trim());
    if model.is_empty() || model.contains('/') || model.contains('?') || model.contains('#') {
        return Err(LlmError::Config("invalid Gemini model name".into()));
    }
    let segments: Vec<&str> = url
        .path()
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect();
    let prefix_end = segments
        .iter()
        .position(|segment| ["v1", "v1beta", "v1beta1", "models"].contains(segment))
        .unwrap_or(segments.len());
    let prefix = segments[..prefix_end].join("/");
    let path = if prefix.is_empty() {
        format!("/v1beta/models/{model}:generateContent")
    } else {
        format!("/{prefix}/v1beta/models/{model}:generateContent")
    };
    url.set_path(&path);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.to_string())
}

fn gemini_interactions_url(base_url: &str) -> Result<String, LlmError> {
    let base_url = base_url.trim().trim_end_matches('/');
    let mut url = reqwest::Url::parse(base_url)
        .map_err(|_| LlmError::Config("invalid Gemini base URL".into()))?;
    if !["http", "https"].contains(&url.scheme()) {
        return Err(LlmError::Config("invalid Gemini URL scheme".into()));
    }
    let segments: Vec<&str> = url
        .path()
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect();
    let prefix_end = segments
        .iter()
        .position(|segment| ["v1", "v1beta", "v1beta1", "models", "interactions"].contains(segment))
        .unwrap_or(segments.len());
    let prefix = segments[..prefix_end].join("/");
    let path = if prefix.is_empty() {
        "/v1beta/interactions".to_owned()
    } else {
        format!("/{prefix}/v1beta/interactions")
    };
    url.set_path(&path);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.to_string())
}

pub async fn load_provider(pool: &PgPool, id: Uuid) -> Result<LlmProviderConfig, LlmError> {
    sqlx::query_as::<_, LlmProviderConfig>("SELECT * FROM llm_providers WHERE id = $1")
        .bind(id)
        .fetch_one(pool)
        .await
        .map_err(Into::into)
}

async fn call(
    provider: &LlmProviderConfig,
    system: &str,
    prompt: &str,
) -> Result<LlmReply, LlmError> {
    let adapter = provider_factory(provider)?;
    let start = Instant::now();
    let (content, input_tokens, output_tokens) = adapter.generate(system, prompt).await?;
    let estimated_cost_usd = if provider.is_flat_rate {
        0.0
    } else {
        (input_tokens as f64 * provider.input_cost_per_1m
            + output_tokens as f64 * provider.output_cost_per_1m)
            / 1_000_000.0
    };
    Ok(LlmReply {
        content,
        input_tokens,
        output_tokens,
        latency_ms: start.elapsed().as_millis().min(i32::MAX as u128) as i32,
        provider_id: provider.id,
        estimated_cost_usd,
    })
}

pub async fn generate_with_fallback(
    pool: &PgPool,
    primary_id: Uuid,
    fallback_id: Option<Uuid>,
    system: &str,
    prompt: &str,
) -> Result<LlmReply, LlmError> {
    let primary = load_provider(pool, primary_id).await?;
    match call(&primary, system, prompt).await {
        Ok(reply) => Ok(reply),
        Err(error) if error.retryable() && fallback_id.filter(|id| *id != primary_id).is_some() => {
            tracing::warn!(provider_id = %primary_id, error = %error, "primary provider failed; trying fallback");
            let fallback = load_provider(pool, fallback_id.expect("checked above")).await?;
            call(&fallback, system, prompt).await
        }
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn gemini_ai_studio_url_normalizes_version_and_model_path() {
        let expected = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
        for base in [
            "https://generativelanguage.googleapis.com",
            "https://generativelanguage.googleapis.com/v1beta",
            "https://generativelanguage.googleapis.com/v1beta/models",
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
            "https://generativelanguage.googleapis.com/v1",
        ] {
            assert_eq!(gemini_url(base, "gemini-2.5-flash").unwrap(), expected);
        }
        assert_eq!(
            gemini_url(
                "https://generativelanguage.googleapis.com/v1beta",
                "models/gemini-2.5-flash"
            )
            .unwrap(),
            expected
        );
        assert_eq!(
            gemini_url("https://proxy.example/api", "gemini-2.5-flash").unwrap(),
            "https://proxy.example/api/v1beta/models/gemini-2.5-flash:generateContent"
        );
    }

    #[tokio::test]
    async fn gemini_sends_aq_key_in_header_without_query_parameter() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            loop {
                let mut buffer = [0u8; 1024];
                let count = stream.read(&mut buffer).await.unwrap();
                if count == 0 {
                    break;
                }
                request.extend_from_slice(&buffer[..count]);
                if request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                    break;
                }
            }
            let headers = String::from_utf8_lossy(&request).to_ascii_lowercase();
            assert!(headers
                .starts_with("post /v1beta/models/gemini-2.5-flash:generatecontent http/1.1"));
            assert!(headers.contains("x-goog-api-key: aq.test"));
            assert!(!headers.contains("?key="));
            let body =
                r#"{"candidates":[{"content":{"parts":[{"text":"ok"}]}}],"usageMetadata":{}}"#;
            let response = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            stream.write_all(response.as_bytes()).await.unwrap();
        });
        let adapter = GeminiAdapter {
            client: Client::new(),
            url: gemini_url(&format!("http://{address}"), "gemini-2.5-flash").unwrap(),
            key: "AQ.test".into(),
            model: "gemini-2.5-flash".into(),
            mode: GeminiMode::GenerateContent,
        };
        let (content, _, _) = adapter.generate("system", "prompt").await.unwrap();
        assert_eq!(content, "ok");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn gemini_interactions_mode_uses_interactions_endpoint_and_parses_steps() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            loop {
                let mut buffer = [0u8; 1024];
                let count = stream.read(&mut buffer).await.unwrap();
                if count == 0 {
                    break;
                }
                request.extend_from_slice(&buffer[..count]);
                if request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                    break;
                }
            }
            let headers = String::from_utf8_lossy(&request).to_ascii_lowercase();
            assert!(headers.starts_with("post /v1beta/interactions http/1.1"));
            assert!(headers.contains("x-goog-api-key: aq.test"));
            let body = r#"{"status":"completed","usage":{"total_input_tokens":8,"total_output_tokens":2},"steps":[{"type":"thought"},{"type":"model_output","content":[{"type":"text","text":"OK."}]}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).await.unwrap();
        });
        let adapter = GeminiAdapter {
            client: Client::new(),
            url: gemini_interactions_url(&format!("http://{address}")).unwrap(),
            key: "AQ.test".into(),
            model: "gemini-3.5-flash-lite".into(),
            mode: GeminiMode::Interactions,
        };
        let (content, input_tokens, output_tokens) =
            adapter.generate("system", "prompt").await.unwrap();
        assert_eq!(content, "OK.");
        assert_eq!(input_tokens, 8);
        assert_eq!(output_tokens, 2);
        server.await.unwrap();
    }

    #[tokio::test]
    async fn http_error_includes_truncated_response_body() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 512];
            let _ = stream.read(&mut request).await.unwrap();
            let body = "x".repeat(350);
            let response = format!(
                "HTTP/1.1 404 Not Found\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).await.unwrap();
        });
        let response = Client::new()
            .get(format!("http://{address}/test"))
            .send()
            .await
            .unwrap();
        let error = read_response(response).await.unwrap_err().to_string();
        assert!(error.contains(&"x".repeat(300)));
        assert!(!error.contains(&"x".repeat(301)));
        assert!(error.ends_with('…'));
        server.await.unwrap();
    }
}
