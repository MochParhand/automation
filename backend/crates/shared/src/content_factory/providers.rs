use super::ContentPolicy;
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use reqwest::{header, Client, RequestBuilder, Response, StatusCode, Url};
use serde_json::{json, Value};
use std::{net::IpAddr, time::Duration};
use thiserror::Error;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ProviderError {
    #[error("Credential belum tersedia")]
    MissingCredential,
    #[error("Token tidak berlaku atau kedaluwarsa")]
    Expired,
    #[error("Permission atau scope tidak mencukupi")]
    Permission,
    #[error("Kuota provider habis")]
    Quota,
    #[error("Koneksi provider gagal atau melewati batas waktu")]
    Network,
    #[error("Operasi diblokir oleh kebijakan Content Factory")]
    Policy,
    #[error("Permintaan atau respons provider tidak valid")]
    Protocol,
    #[error("Operasi provider gagal (HTTP {0})")]
    Http(u16),
}

pub fn private_http_client() -> Result<Client, ProviderError> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| ProviderError::Network)
}

pub fn credential(value: Option<&str>) -> Result<&str, ProviderError> {
    value
        .filter(|value| !value.trim().is_empty())
        .ok_or(ProviderError::MissingCredential)
}

pub fn pkce_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(ring::digest::digest(
        &ring::digest::SHA256,
        verifier.as_bytes(),
    ))
}

pub async fn send(request: RequestBuilder) -> Result<Response, ProviderError> {
    // reqwest errors may include query keys, OAuth codes or an upload session URI.
    request.send().await.map_err(|_| ProviderError::Network)
}

pub fn check(status: StatusCode) -> Result<(), ProviderError> {
    match status.as_u16() {
        200..=299 => Ok(()),
        401 => Err(ProviderError::Expired),
        403 => Err(ProviderError::Permission),
        429 => Err(ProviderError::Quota),
        408 | 500 | 502 | 503 | 504 => Err(ProviderError::Network),
        code => Err(ProviderError::Http(code)),
    }
}

pub async fn response_json(response: Response) -> Result<Value, ProviderError> {
    let status = response.status();
    let bytes = response.bytes().await.map_err(|_| ProviderError::Network)?;
    if status == StatusCode::FORBIDDEN {
        // Google uses 403 for both missing scope and a project quota failure.
        let value: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        if value["error"]["status"] == "RESOURCE_EXHAUSTED"
            || value["error"]["errors"].as_array().is_some_and(|errors| {
                errors.iter().any(|item| {
                    matches!(
                        item["reason"].as_str(),
                        Some("quotaExceeded" | "rateLimitExceeded" | "uploadLimitExceeded")
                    )
                })
            })
        {
            return Err(ProviderError::Quota);
        }
    }
    check(status)?;
    serde_json::from_slice(&bytes).map_err(|_| ProviderError::Protocol)
}

pub struct ContentProviders {
    client: Client,
    mock_base: Option<Url>,
    policy: ContentPolicy,
}

impl ContentProviders {
    pub fn new(policy: ContentPolicy) -> Result<Self, ProviderError> {
        Ok(Self {
            client: private_http_client()?,
            mock_base: None,
            policy,
        })
    }

    pub fn loopback(base: &str) -> Result<Self, ProviderError> {
        let base = Url::parse(base).map_err(|_| ProviderError::Protocol)?;
        let local = base
            .host_str()
            .and_then(|host| host.trim_matches(['[', ']']).parse::<IpAddr>().ok())
            .is_some_and(|address| address.is_loopback());
        if !local
            || base.scheme() != "http"
            || base.path() != "/"
            || base.query().is_some()
            || base.fragment().is_some()
            || base.password().is_some()
            || !base.username().is_empty()
        {
            return Err(ProviderError::Policy);
        }
        let mut adapters = Self::new(ContentPolicy::default())?;
        adapters.mock_base = Some(base);
        Ok(adapters)
    }

    fn endpoint(&self, official: &str, paid: bool) -> Result<Url, ProviderError> {
        let url = Url::parse(official).map_err(|_| ProviderError::Protocol)?;
        if let Some(base) = &self.mock_base {
            return base.join(url.path()).map_err(|_| ProviderError::Protocol);
        }
        if self.policy.mock_mode
            || self.policy.dry_run
            || (paid && !self.policy.allow_paid_provider())
        {
            return Err(ProviderError::Policy);
        }
        Ok(url)
    }

    pub async fn gemini(
        &self,
        api_key: Option<&str>,
        model: &str,
        prompt: &str,
        grounded: bool,
    ) -> Result<Value, ProviderError> {
        let key = credential(api_key)?;
        if model.is_empty()
            || !model
                .bytes()
                .all(|value| value.is_ascii_alphanumeric() || b"-_.".contains(&value))
        {
            return Err(ProviderError::Protocol);
        }
        let mut body = json!({"contents":[{"parts":[{"text":prompt}]}]});
        if grounded {
            body["tools"] = json!([{"google_search":{}}]);
        } else {
            body["generationConfig"] = json!({"responseMimeType":"application/json"});
        }
        let endpoint = self.endpoint(
            &format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            ),
            true,
        )?;
        response_json(
            send(
                self.client
                    .post(endpoint)
                    .header("x-goog-api-key", key)
                    .json(&body),
            )
            .await?,
        )
        .await
    }

    pub async fn pexels(&self, api_key: Option<&str>, query: &str) -> Result<Value, ProviderError> {
        let key = credential(api_key)?;
        let endpoint = self.endpoint("https://api.pexels.com/videos/search", false)?;
        response_json(
            send(
                self.client
                    .get(endpoint)
                    .header(header::AUTHORIZATION, key)
                    .query(&[("query", query), ("per_page", "5")]),
            )
            .await?,
        )
        .await
    }

    pub async fn pixabay(
        &self,
        api_key: Option<&str>,
        query: &str,
    ) -> Result<Value, ProviderError> {
        let key = credential(api_key)?;
        let endpoint = self.endpoint("https://pixabay.com/api/videos/", false)?;
        response_json(
            send(self.client.get(endpoint).query(&[
                ("key", key),
                ("q", query),
                ("safesearch", "true"),
            ]))
            .await?,
        )
        .await
    }

    pub async fn synthesize(
        &self,
        token: Option<&str>,
        text: &str,
    ) -> Result<Vec<u8>, ProviderError> {
        let token = credential(token)?;
        let endpoint = self.endpoint(
            "https://texttospeech.googleapis.com/v1/text:synthesize",
            true,
        )?;
        let body = json!({
            "input":{"text":text},
            "voice":{"languageCode":"id-ID"},
            "audioConfig":{"audioEncoding":"LINEAR16"}
        });
        let value =
            response_json(send(self.client.post(endpoint).bearer_auth(token).json(&body)).await?)
                .await?;
        STANDARD
            .decode(
                value["audioContent"]
                    .as_str()
                    .ok_or(ProviderError::Protocol)?,
            )
            .map_err(|_| ProviderError::Protocol)
    }

    async fn start_upload(
        &self,
        official: &str,
        token: &str,
        artifact: &UploadMetadata<'_>,
        metadata: &Value,
        youtube: bool,
    ) -> Result<Url, ProviderError> {
        let mut endpoint = self.endpoint(official, false)?;
        endpoint
            .query_pairs_mut()
            .append_pair("uploadType", "resumable");
        if youtube {
            endpoint
                .query_pairs_mut()
                .append_pair("part", "snippet,status")
                .append_pair("notifySubscribers", "false");
        } else {
            endpoint
                .query_pairs_mut()
                .append_pair("fields", "id,webViewLink");
        }
        let response = send(
            self.client
                .post(endpoint)
                .bearer_auth(token)
                .header("X-Upload-Content-Type", artifact.mime)
                .header("X-Upload-Content-Length", artifact.bytes)
                .json(metadata),
        )
        .await?;
        check(response.status())?;
        let location = response
            .headers()
            .get(header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .ok_or(ProviderError::Protocol)?;
        self.session_url(location)
    }

    pub async fn begin_drive_upload(
        &self,
        token: Option<&str>,
        artifact: &UploadMetadata<'_>,
        file_id: &str,
        parent_id: &str,
    ) -> Result<Url, ProviderError> {
        if file_id.is_empty() || parent_id.is_empty() {
            return Err(ProviderError::Protocol);
        }
        self.start_upload(
            "https://www.googleapis.com/upload/drive/v3/files",
            credential(token)?,
            artifact,
            &json!({"id":file_id,"name":artifact.name,"parents":[parent_id]}),
            false,
        )
        .await
    }

    pub async fn begin_youtube_upload(
        &self,
        token: Option<&str>,
        artifact: &UploadMetadata<'_>,
        title: &str,
        description: &str,
        tags: &[String],
    ) -> Result<Url, ProviderError> {
        self.start_upload("https://youtube.googleapis.com/upload/youtube/v3/videos", credential(token)?, artifact,
            &json!({"snippet":{"title":title,"description":description,"tags":tags},"status":{"privacyStatus":"private"}}), true).await
    }

    pub async fn reserve_drive_ids(
        &self,
        token: Option<&str>,
        count: u8,
    ) -> Result<Vec<String>, ProviderError> {
        let endpoint = self.endpoint(
            "https://www.googleapis.com/drive/v3/files/generateIds",
            false,
        )?;
        let value = response_json(
            send(
                self.client
                    .get(endpoint)
                    .bearer_auth(credential(token)?)
                    .query(&[("count", count)]),
            )
            .await?,
        )
        .await?;
        serde_json::from_value(value["ids"].clone()).map_err(|_| ProviderError::Protocol)
    }

    pub async fn create_drive_folder(
        &self,
        token: Option<&str>,
        file_id: &str,
        parent_id: &str,
        name: &str,
    ) -> Result<Value, ProviderError> {
        if file_id.is_empty() || parent_id.is_empty() {
            return Err(ProviderError::Protocol);
        }
        let endpoint = self.endpoint("https://www.googleapis.com/drive/v3/files", false)?;
        let response = send(self.client.post(endpoint.clone()).bearer_auth(credential(token)?)
            .query(&[("fields", "id,webViewLink")])
            .json(&json!({"id":file_id,"name":name,"parents":[parent_id],"mimeType":"application/vnd.google-apps.folder"}))).await?;
        if response.status() == StatusCode::CONFLICT {
            let mut existing = endpoint;
            existing
                .path_segments_mut()
                .map_err(|_| ProviderError::Protocol)?
                .push(file_id);
            let value = response_json(
                send(
                    self.client
                        .get(existing)
                        .bearer_auth(credential(token)?)
                        .query(&[("fields", "id,webViewLink,name,mimeType,parents")]),
                )
                .await?,
            )
            .await?;
            if value["name"] != name
                || value["mimeType"] != "application/vnd.google-apps.folder"
                || !value["parents"]
                    .as_array()
                    .is_some_and(|parents| parents.iter().any(|parent| parent == parent_id))
            {
                return Err(ProviderError::Protocol);
            }
            return Ok(value);
        }
        response_json(response).await
    }

    fn session_url(&self, raw: &str) -> Result<Url, ProviderError> {
        let url = Url::parse(raw).map_err(|_| ProviderError::Protocol)?;
        let allowed = match &self.mock_base {
            Some(base) => base.origin() == url.origin(),
            None => {
                !self.policy.mock_mode
                    && !self.policy.dry_run
                    && url.scheme() == "https"
                    && url.port_or_known_default() == Some(443)
                    && matches!(
                        url.host_str(),
                        Some("www.googleapis.com" | "youtube.googleapis.com")
                    )
                    && (url.path().starts_with("/upload/drive/v3/")
                        || url.path().starts_with("/upload/youtube/v3/"))
            }
        };
        if !allowed
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
        {
            return Err(ProviderError::Policy);
        }
        Ok(url)
    }

    pub async fn probe_upload(
        &self,
        session: &Url,
        token: Option<&str>,
        total: u64,
    ) -> Result<UploadProgress, ProviderError> {
        let response = send(
            self.client
                .put(self.session_url(session.as_str())?)
                .bearer_auth(credential(token)?)
                .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                .body(vec![]),
        )
        .await?;
        upload_progress(response, total).await
    }

    pub async fn upload_chunk(
        &self,
        session: &Url,
        token: Option<&str>,
        offset: u64,
        total: u64,
        bytes: Vec<u8>,
    ) -> Result<UploadProgress, ProviderError> {
        let size = bytes.len() as u64;
        let end = offset
            .checked_add(size)
            .filter(|end| *end <= total)
            .ok_or(ProviderError::Protocol)?;
        if size == 0 || (end < total && size % (256 * 1024) != 0) {
            return Err(ProviderError::Protocol);
        }
        let response = send(
            self.client
                .put(self.session_url(session.as_str())?)
                .bearer_auth(credential(token)?)
                .header(
                    header::CONTENT_RANGE,
                    format!("bytes {offset}-{}/{total}", end - 1),
                )
                .body(bytes),
        )
        .await?;
        upload_progress(response, total).await
    }
}

pub struct UploadMetadata<'a> {
    pub name: &'a str,
    pub mime: &'a str,
    pub bytes: u64,
}

#[derive(Debug, PartialEq)]
pub enum UploadProgress {
    Incomplete(u64),
    Complete(Value),
}

async fn upload_progress(response: Response, total: u64) -> Result<UploadProgress, ProviderError> {
    if response.status().as_u16() != 308 {
        return response_json(response).await.map(UploadProgress::Complete);
    }
    let offset = match response.headers().get(header::RANGE) {
        None => 0,
        Some(range) => range
            .to_str()
            .ok()
            .and_then(|range| range.strip_prefix("bytes=0-"))
            .and_then(|end| end.parse::<u64>().ok())
            .and_then(|end| end.checked_add(1))
            .filter(|offset| *offset <= total)
            .ok_or(ProviderError::Protocol)?,
    };
    Ok(UploadProgress::Incomplete(offset))
}
