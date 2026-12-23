use super::{auth::SessionInfo, ApiError, ApiResult, AppState};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
    Extension, Json, Router,
};
use chrono::{Duration, Utc};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use shared::{
    content_factory::providers::{
        check, pkce_challenge, private_http_client, response_json, send, ProviderError,
    },
    secrets,
};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

const GOOGLE_AUTHORIZE: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN: &str = "https://oauth2.googleapis.com/token";
const DRIVE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const YOUTUBE_READ: &str = "https://www.googleapis.com/auth/youtube.readonly";
const YOUTUBE_UPLOAD: &str = "https://www.googleapis.com/auth/youtube.upload";

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/content/accounts", get(accounts))
        .route("/content/accounts/google/start", post(start))
        .route("/content/accounts/:id/disconnect", post(disconnect))
        .route("/content/accounts/:id/refresh", post(refresh))
        .route("/content/accounts/:id/test", post(test_connection))
}

fn scopes(provider: &str) -> Result<&'static [&'static str], ApiError> {
    match provider {
        "google_drive" => Ok(&[DRIVE_SCOPE]),
        "youtube" => Ok(&[YOUTUBE_READ, YOUTUBE_UPLOAD]),
        _ => Err(ApiError::bad("Pilih google_drive atau youtube")),
    }
}

struct GoogleOAuth {
    client_id: String,
    client_secret: String,
    redirect: String,
    client: Client,
}

impl GoogleOAuth {
    fn from_env() -> Result<Self, ApiError> {
        if std::env::var("CONTENT_GOOGLE_OAUTH_ENABLED").as_deref() != Ok("true") {
            return Err(provider_error(ProviderError::Policy));
        }
        let field = |key: &str| {
            std::env::var(key)
                .ok()
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| provider_error(ProviderError::MissingCredential))
        };
        let redirect = field("CONTENT_GOOGLE_REDIRECT_URI")?;
        let url = Url::parse(&redirect).map_err(|_| ApiError::bad("Callback OAuth tidak valid"))?;
        let secure = url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")));
        if !secure
            || !url
                .path()
                .ends_with("/api/v1/content/accounts/google/callback")
            || url.host_str().is_none()
            || url.query().is_some()
            || url.fragment().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(ApiError::bad(
                "Callback harus HTTPS atau HTTP loopback dan memakai rute callback tetap",
            ));
        }
        Ok(Self {
            client_id: field("CONTENT_GOOGLE_CLIENT_ID")?,
            client_secret: field("CONTENT_GOOGLE_CLIENT_SECRET")?,
            redirect,
            client: private_http_client().map_err(provider_error)?,
        })
    }

    async fn token(&self, params: &[(&str, &str)]) -> Result<TokenReply, ProviderError> {
        let response = send(self.client.post(GOOGLE_TOKEN).form(params)).await?;
        if matches!(response.status().as_u16(), 400 | 401) {
            let status = response.status();
            let body: Value = response.json().await.unwrap_or(Value::Null);
            return Err(if body["error"] == "invalid_grant" {
                ProviderError::Expired
            } else {
                ProviderError::Http(status.as_u16())
            });
        }
        check(response.status())?;
        let reply: TokenReply = response.json().await.map_err(|_| ProviderError::Protocol)?;
        if reply.access_token.is_empty() || !(1..=86_400).contains(&reply.expires_in) {
            return Err(ProviderError::Protocol);
        }
        Ok(reply)
    }

    async fn identity(&self, provider: &str, access: &str) -> Result<Identity, ProviderError> {
        if provider == "google_drive" {
            let response = send(
                self.client
                    .get("https://www.googleapis.com/drive/v3/about")
                    .bearer_auth(access)
                    .query(&[("fields", "user(permissionId,displayName)")]),
            )
            .await?;
            let data = response_json(response).await?;
            let user = &data["user"];
            let id = user["permissionId"]
                .as_str()
                .filter(|id| !id.is_empty())
                .ok_or(ProviderError::Permission)?;
            return Ok(Identity {
                id: id.to_owned(),
                label: user["displayName"]
                    .as_str()
                    .unwrap_or("Google Drive")
                    .to_owned(),
                destinations: json!([]),
            });
        }
        let response = send(
            self.client
                .get("https://www.googleapis.com/youtube/v3/channels")
                .bearer_auth(access)
                .query(&[("part", "snippet"), ("mine", "true"), ("maxResults", "50")]),
        )
        .await?;
        let data = response_json(response).await?;
        let channels = data["items"].as_array().ok_or(ProviderError::Permission)?;
        let items: Vec<_> = channels.iter().filter_map(|channel| {
            let id = channel["id"].as_str().filter(|id| !id.is_empty())?;
            Some(json!({"id":id,"label":channel["snippet"]["title"].as_str().unwrap_or("YouTube")}))
        }).collect();
        let first = items.first().ok_or(ProviderError::Permission)?;
        Ok(Identity {
            id: first["id"]
                .as_str()
                .ok_or(ProviderError::Protocol)?
                .to_owned(),
            label: first["label"].as_str().unwrap_or("YouTube").to_owned(),
            destinations: json!(items),
        })
    }
}

struct Identity {
    id: String,
    label: String,
    destinations: Value,
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: i64,
    scope: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct StoredTokens {
    access: String,
    refresh: String,
}

#[derive(Deserialize)]
struct StartRequest {
    provider: String,
}

async fn start(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
    Json(body): Json<StartRequest>,
) -> ApiResult<Value> {
    let requested = scopes(&body.provider)?;
    let config = GoogleOAuth::from_env()?;
    let state_token = nonce();
    let verifier = nonce();
    let encrypted = secrets::encrypt(&verifier).map_err(ApiError::internal)?;
    sqlx::query("DELETE FROM content_oauth_states WHERE expires_at < now()")
        .execute(&state.pool)
        .await?;
    sqlx::query("INSERT INTO content_oauth_states(state_digest,owner_id,provider,verifier_encrypted,expires_at)
        VALUES ($1,$2,$3,$4,now()+interval '10 minutes')")
        .bind(secrets::sha256_hex(state_token.as_bytes())).bind(session.user.id)
        .bind(&body.provider).bind(encrypted).execute(&state.pool).await?;
    let mut url =
        Url::parse(GOOGLE_AUTHORIZE).map_err(|_| provider_error(ProviderError::Protocol))?;
    url.query_pairs_mut().extend_pairs([
        ("client_id", config.client_id.as_str()),
        ("redirect_uri", config.redirect.as_str()),
        ("response_type", "code"),
        ("access_type", "offline"),
        ("prompt", "consent select_account"),
        ("scope", &requested.join(" ")),
        ("state", &state_token),
        ("code_challenge", &pkce_challenge(&verifier)),
        ("code_challenge_method", "S256"),
    ]);
    Ok(Json(
        json!({"authorization_url":url.as_str(),"expires_in":600}),
    ))
}

fn nonce() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

#[derive(Deserialize)]
pub(super) struct CallbackQuery {
    state: String,
    code: Option<String>,
    error: Option<String>,
}

pub(super) async fn callback(
    State(state): State<AppState>,
    Query(params): Query<CallbackQuery>,
) -> ApiResult<Value> {
    if params.state.len() != 64 {
        return Err(ApiError::bad("State OAuth tidak valid"));
    }
    let saved: (Uuid, String, String) = sqlx::query_as(
        "DELETE FROM content_oauth_states s USING app_users u
         WHERE s.state_digest=$1 AND s.expires_at>now() AND u.id=s.owner_id AND u.active AND u.role='admin'
         RETURNING s.owner_id,s.provider,s.verifier_encrypted",
    ).bind(secrets::sha256_hex(params.state.as_bytes())).fetch_optional(&state.pool).await?
        .ok_or_else(|| ApiError::bad("State OAuth habis atau sudah dipakai"))?;
    if params.error.is_some() {
        return Err(ApiError::bad("Otorisasi Google dibatalkan"));
    }
    let code = params
        .code
        .filter(|code| !code.is_empty() && code.len() <= 4096)
        .ok_or_else(|| ApiError::bad("Kode OAuth tidak valid"))?;
    let config = GoogleOAuth::from_env()?;
    let verifier = secrets::decrypt(&saved.2).map_err(ApiError::internal)?;
    let reply = config
        .token(&[
            ("client_id", &config.client_id),
            ("client_secret", &config.client_secret),
            ("redirect_uri", &config.redirect),
            ("code", &code),
            ("code_verifier", &verifier),
            ("grant_type", "authorization_code"),
        ])
        .await
        .map_err(provider_error)?;
    let granted = granted_scopes(reply.scope.as_deref(), scopes(&saved.1)?)?;
    let identity = config
        .identity(&saved.1, &reply.access_token)
        .await
        .map_err(provider_error)?;
    let refresh = reply
        .refresh_token
        .filter(|refresh| !refresh.is_empty())
        .ok_or_else(|| {
            ApiError::bad("Refresh token belum diberikan. Ulangi persetujuan akses offline")
        })?;
    let encrypted = encrypt_tokens(&StoredTokens {
        access: reply.access_token,
        refresh,
    })?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO content_connected_accounts(owner_id,provider,external_id,label,scopes,destinations,encrypted_tokens,expires_at,status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'connected') ON CONFLICT (owner_id,provider,external_id)
         DO UPDATE SET label=EXCLUDED.label,scopes=EXCLUDED.scopes,destinations=EXCLUDED.destinations,
         encrypted_tokens=EXCLUDED.encrypted_tokens,expires_at=EXCLUDED.expires_at,status='connected',
         revision=content_connected_accounts.revision+1 RETURNING id")
        .bind(saved.0).bind(&saved.1).bind(identity.id).bind(identity.label).bind(granted)
        .bind(identity.destinations).bind(encrypted).bind(Utc::now()+Duration::seconds(reply.expires_in))
        .fetch_one(&state.pool).await?;
    Ok(Json(
        json!({"id":id,"provider":saved.1,"status":"connected"}),
    ))
}

fn granted_scopes(granted: Option<&str>, required: &[&str]) -> Result<Vec<String>, ApiError> {
    let granted: Vec<String> = granted
        .unwrap_or_default()
        .split_whitespace()
        .map(str::to_owned)
        .collect();
    if required
        .iter()
        .any(|required| !granted.iter().any(|given| given == required))
    {
        return Err(provider_error(ProviderError::Permission));
    }
    Ok(granted)
}

fn encrypt_tokens(tokens: &StoredTokens) -> Result<String, ApiError> {
    let json = serde_json::to_string(tokens)
        .map_err(|_| ApiError::bad("Format credential tidak didukung"))?;
    secrets::encrypt(&json).map_err(ApiError::internal)
}

async fn accounts(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
) -> ApiResult<Vec<Value>> {
    let rows = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',id,'provider',provider,'label',label,'scopes',scopes,'destinations',destinations,
            'expires_at',expires_at,'status',CASE WHEN status='connected' AND expires_at<=now() THEN 'expired' ELSE status END)
         FROM content_connected_accounts WHERE owner_id=$1 ORDER BY provider,label,id",
    ).bind(session.user.id).fetch_all(&state.pool).await?;
    Ok(Json(rows))
}

async fn disconnect(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
    Path(id): Path<Uuid>,
) -> ApiResult<Value> {
    let res = sqlx::query("UPDATE content_connected_accounts SET encrypted_tokens=NULL,expires_at=NULL,
        scopes=ARRAY[]::TEXT[],destinations='[]',status='disconnected',revision=revision+1 WHERE id=$1 AND owner_id=$2")
        .bind(id).bind(session.user.id).execute(&state.pool).await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::not_found("Akun tidak ditemukan"));
    }
    Ok(Json(json!({"id":id,"status":"disconnected"})))
}

#[derive(FromRow)]
struct AccountSecret {
    provider: String,
    scopes: Vec<String>,
    encrypted_tokens: Option<String>,
    expires_at: Option<chrono::DateTime<Utc>>,
    status: String,
    revision: i64,
}

async fn load_secret(
    pool: &PgPool,
    owner: Uuid,
    id: Uuid,
) -> Result<(AccountSecret, StoredTokens), ApiError> {
    let account: AccountSecret = sqlx::query_as(
        "SELECT provider,scopes,encrypted_tokens,expires_at,status,revision FROM content_connected_accounts
         WHERE id=$1 AND owner_id=$2",
    ).bind(id).bind(owner).fetch_one(pool).await?;
    if account.status == "reauthorization_required" {
        return Err(provider_error(ProviderError::Expired));
    }
    let ciphertext = account
        .encrypted_tokens
        .as_deref()
        .ok_or_else(|| provider_error(ProviderError::MissingCredential))?;
    let decoded = secrets::decrypt(ciphertext).map_err(ApiError::internal)?;
    let tokens =
        serde_json::from_str(&decoded).map_err(|_| provider_error(ProviderError::Protocol))?;
    Ok((account, tokens))
}

async fn mark_reauthorize(pool: &PgPool, id: Uuid, revision: i64) -> Result<(), ApiError> {
    sqlx::query("UPDATE content_connected_accounts SET status='reauthorization_required',revision=revision+1
        WHERE id=$1 AND revision=$2").bind(id).bind(revision).execute(pool).await?;
    Ok(())
}

async fn refresh(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
    Path(id): Path<Uuid>,
) -> ApiResult<Value> {
    let (account, tokens) = load_secret(&state.pool, session.user.id, id).await?;
    let config = GoogleOAuth::from_env()?;
    let refreshed = config
        .token(&[
            ("client_id", &config.client_id),
            ("client_secret", &config.client_secret),
            ("refresh_token", &tokens.refresh),
            ("grant_type", "refresh_token"),
        ])
        .await;
    let reply = match refreshed {
        Ok(reply) => reply,
        Err(error) => {
            if error == ProviderError::Expired {
                mark_reauthorize(&state.pool, id, account.revision).await?;
            }
            return Err(provider_error(error));
        }
    };
    let effective = reply.scope.unwrap_or_else(|| account.scopes.join(" "));
    let granted = match granted_scopes(Some(&effective), scopes(&account.provider)?) {
        Ok(granted) => granted,
        Err(error) => {
            mark_reauthorize(&state.pool, id, account.revision).await?;
            return Err(error);
        }
    };
    let encrypted = encrypt_tokens(&StoredTokens {
        access: reply.access_token,
        refresh: reply.refresh_token.unwrap_or(tokens.refresh),
    })?;
    let expires_at = Utc::now() + Duration::seconds(reply.expires_in);
    let res = sqlx::query(
        "UPDATE content_connected_accounts SET encrypted_tokens=$1,scopes=$2,
        expires_at=$3,status='connected',revision=revision+1 WHERE id=$4 AND revision=$5",
    )
    .bind(encrypted)
    .bind(granted)
    .bind(expires_at)
    .bind(id)
    .bind(account.revision)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(ApiError::conflict("Koneksi sudah berubah"));
    }
    Ok(Json(
        json!({"id":id,"status":"connected","expires_at":expires_at}),
    ))
}

async fn test_connection(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
    Path(id): Path<Uuid>,
) -> ApiResult<Value> {
    let (account, tokens) = load_secret(&state.pool, session.user.id, id).await?;
    if account
        .expires_at
        .is_some_and(|expires| expires <= Utc::now())
    {
        return Err(provider_error(ProviderError::Expired));
    }
    granted_scopes(Some(&account.scopes.join(" ")), scopes(&account.provider)?)?;
    let config = GoogleOAuth::from_env()?;
    let identity = config
        .identity(&account.provider, &tokens.access)
        .await
        .map_err(provider_error)?;
    Ok(Json(
        json!({"id":id,"status":"connected","destinations":identity.destinations}),
    ))
}

fn provider_error(error: ProviderError) -> ApiError {
    let (status, code) = match error {
        ProviderError::MissingCredential => (StatusCode::SERVICE_UNAVAILABLE, "MISSING_CREDENTIAL"),
        ProviderError::Expired => (StatusCode::CONFLICT, "TOKEN_EXPIRED"),
        ProviderError::Permission => (StatusCode::FORBIDDEN, "MISSING_PERMISSION"),
        ProviderError::Quota => (StatusCode::TOO_MANY_REQUESTS, "PROVIDER_QUOTA"),
        ProviderError::Policy => (StatusCode::SERVICE_UNAVAILABLE, "PROVIDER_POLICY"),
        _ => (StatusCode::BAD_GATEWAY, "PROVIDER_ERROR"),
    };
    ApiError::with_code(status, code, error.to_string())
}
