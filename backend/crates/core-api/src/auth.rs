use crate::{ApiError, ApiResult, AppState};
use axum::{
    extract::{Path, Request, State},
    http::{header, Method, StatusCode},
    middleware::Next,
    response::Response,
    Extension, Json,
};
use ring::{
    digest, pbkdf2,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use std::{env, num::NonZeroU32};
use uuid::Uuid;

const PBKDF2_ITERS: u32 = 600_000;
const HASH_LEN: usize = digest::SHA256_OUTPUT_LEN;
const SALT_LEN: usize = 16;
const TOKEN_BYTES: usize = 32;

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct AuthUser {
    pub id: Uuid,
    pub email: String,
    pub role: String,
    pub active: bool,
}

#[derive(Debug, Clone)]
pub struct SessionInfo {
    pub user: AuthUser,
    pub token_digest: Option<Vec<u8>>,
}

#[derive(Debug, Deserialize)]
pub struct SetupBody {
    pub token: String,
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct LoginBody {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserBody {
    pub email: String,
    pub password: String,
    pub role: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateUserBody {
    pub role: Option<String>,
    pub active: Option<bool>,
    pub password: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AuthResponse {
    pub token: String,
    pub user: AuthUser,
}

fn unauthorized(message: impl Into<String>) -> ApiError {
    ApiError::with_code(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", message)
}

fn forbidden(message: impl Into<String>) -> ApiError {
    ApiError::with_code(StatusCode::FORBIDDEN, "FORBIDDEN", message)
}

fn normalize_email(email: &str) -> Result<String, ApiError> {
    let trimmed = email.trim().to_lowercase();
    if trimmed.is_empty() || !trimmed.contains('@') || !trimmed.contains('.') {
        return Err(ApiError::bad("Email tidak valid"));
    }
    Ok(trimmed)
}

fn validate_password(password: &str) -> Result<(), ApiError> {
    if password.len() < 8 {
        return Err(ApiError::bad("Kata sandi minimal 8 karakter"));
    }
    Ok(())
}

fn validate_role(role: &str) -> Result<String, ApiError> {
    match role.trim().to_lowercase().as_str() {
        "admin" | "member" | "viewer" => Ok(role.trim().to_lowercase()),
        _ => Err(ApiError::bad("Role harus admin, member, atau viewer")),
    }
}

fn hash_password(password: &str) -> Result<(Vec<u8>, Vec<u8>), ApiError> {
    let rng = SystemRandom::new();
    let mut salt = [0u8; SALT_LEN];
    rng.fill(&mut salt).map_err(|_| {
        ApiError::with_code(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "rng error",
        )
    })?;
    let mut out = [0u8; HASH_LEN];
    let iters = NonZeroU32::new(PBKDF2_ITERS).expect("non-zero");
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        iters,
        &salt,
        password.as_bytes(),
        &mut out,
    );
    Ok((out.to_vec(), salt.to_vec()))
}

fn verify_password(password: &str, salt: &[u8], expected_hash: &[u8]) -> bool {
    let iters = NonZeroU32::new(PBKDF2_ITERS).expect("non-zero");
    pbkdf2::verify(
        pbkdf2::PBKDF2_HMAC_SHA256,
        iters,
        salt,
        password.as_bytes(),
        expected_hash,
    )
    .is_ok()
}

fn sha256(bytes: &[u8]) -> Vec<u8> {
    digest::digest(&digest::SHA256, bytes).as_ref().to_vec()
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn extract_bearer(req: &Request) -> Option<String> {
    let raw = req.headers().get(header::AUTHORIZATION)?.to_str().ok()?;
    let token = raw
        .strip_prefix("Bearer ")
        .or_else(|| raw.strip_prefix("bearer "))?;
    let trimmed = token.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_owned())
    }
}

async fn create_session(pool: &PgPool, user_id: Uuid) -> Result<String, ApiError> {
    let rng = SystemRandom::new();
    let mut raw = [0u8; TOKEN_BYTES];
    rng.fill(&mut raw).map_err(|_| {
        ApiError::with_code(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "rng error",
        )
    })?;
    let token = hex_encode(&raw);
    let token_digest = sha256(token.as_bytes());
    sqlx::query(
        "INSERT INTO app_sessions (digest, user_id, expires_at) VALUES ($1, $2, now() + interval '12 hours')",
    )
    .bind(token_digest)
    .bind(user_id)
    .execute(pool)
    .await?;
    Ok(token)
}

pub async fn validate_setup(pool: &PgPool) -> anyhow::Result<()> {
    let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM app_users")
        .fetch_one(pool)
        .await?;
    if count == 0 {
        let token = env::var("API_TOKEN")?;
        anyhow::ensure!(
            token.len() >= 32 && !token.starts_with("replace-with-"),
            "Generate API_TOKEN for initial setup"
        );
        tracing::warn!(
            "No users configured yet; complete initial setup at POST /api/v1/auth/setup"
        );
    }
    Ok(())
}

pub async fn status(State(state): State<AppState>) -> ApiResult<Value> {
    let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM app_users")
        .fetch_one(&state.pool)
        .await?;
    Ok(Json(json!({ "needs_setup": count == 0 })))
}

pub async fn setup(
    State(state): State<AppState>,
    Json(body): Json<SetupBody>,
) -> ApiResult<AuthResponse> {
    let expected = env::var("API_TOKEN").unwrap_or_default();
    if expected.len() < 32
        || expected.starts_with("replace-with-")
        || !shared::secrets::constant_time_eq(&expected, &body.token)
    {
        return Err(forbidden("Token penyiapan salah"));
    }
    let mut tx = state.pool.begin().await?;
    sqlx::query("LOCK TABLE app_users IN EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;

    let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM app_users")
        .fetch_one(&mut *tx)
        .await?;
    if count > 0 {
        return Err(ApiError::conflict(
            "Setup awal sudah selesai. Silakan login.",
        ));
    }
    let email = normalize_email(&body.email)?;
    validate_password(&body.password)?;
    let (password_hash, salt) = hash_password(&body.password)?;

    let user = sqlx::query_as::<_, AuthUser>(
        "INSERT INTO app_users (email, password_hash, salt, role, active) \
         VALUES ($1, $2, $3, 'admin', true) \
         RETURNING id, email, role, active",
    )
    .bind(email)
    .bind(password_hash)
    .bind(salt)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    let token = create_session(&state.pool, user.id).await?;
    super::operations::log(&state.pool, &user.email, "Masuk", "Sesi", 200).await;
    Ok(Json(AuthResponse { token, user }))
}

#[derive(FromRow)]
struct UserSecretRow {
    id: Uuid,
    email: String,
    password_hash: Vec<u8>,
    salt: Vec<u8>,
    role: String,
    active: bool,
}

pub async fn login(
    State(state): State<AppState>,
    Json(body): Json<LoginBody>,
) -> ApiResult<AuthResponse> {
    let email = normalize_email(&body.email)?;
    let row = sqlx::query_as::<_, UserSecretRow>(
        "SELECT id, email, password_hash, salt, role, active FROM app_users WHERE email = $1",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| unauthorized("Email atau kata sandi salah"))?;

    if !row.active {
        return Err(forbidden("Akun dinonaktifkan"));
    }
    if !verify_password(&body.password, &row.salt, &row.password_hash) {
        return Err(unauthorized("Email atau kata sandi salah"));
    }

    let user = AuthUser {
        id: row.id,
        email: row.email,
        role: row.role,
        active: row.active,
    };
    let token = create_session(&state.pool, user.id).await?;
    super::operations::log(&state.pool, &user.email, "Masuk", "Sesi", 200).await;
    Ok(Json(AuthResponse { token, user }))
}

pub async fn me(Extension(session): Extension<SessionInfo>) -> ApiResult<AuthUser> {
    Ok(Json(session.user))
}

pub async fn logout(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
) -> ApiResult<Value> {
    if let Some(digest_bytes) = session.token_digest {
        sqlx::query("DELETE FROM app_sessions WHERE digest = $1")
            .bind(digest_bytes)
            .execute(&state.pool)
            .await?;
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn list(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
) -> ApiResult<Vec<AuthUser>> {
    if session.user.role != "admin" {
        return Err(forbidden("Hanya admin yang dapat melihat daftar pengguna"));
    }
    let users = sqlx::query_as::<_, AuthUser>(
        "SELECT id, email, role, active FROM app_users ORDER BY email ASC",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(users))
}

pub async fn create(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
    Json(body): Json<CreateUserBody>,
) -> ApiResult<AuthUser> {
    if session.user.role != "admin" {
        return Err(forbidden("Hanya admin yang dapat menambah pengguna"));
    }
    let email = normalize_email(&body.email)?;
    validate_password(&body.password)?;
    let role = validate_role(body.role.as_deref().unwrap_or("member"))?;
    let (password_hash, salt) = hash_password(&body.password)?;

    let user = sqlx::query_as::<_, AuthUser>(
        "INSERT INTO app_users (email, password_hash, salt, role, active) \
         VALUES ($1, $2, $3, $4, true) \
         RETURNING id, email, role, active",
    )
    .bind(email)
    .bind(password_hash)
    .bind(salt)
    .bind(role)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(user))
}

pub async fn update(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateUserBody>,
) -> ApiResult<AuthUser> {
    if session.user.role != "admin" {
        return Err(forbidden("Hanya admin yang dapat mengubah pengguna"));
    }

    let mut tx = state.pool.begin().await?;
    sqlx::query("LOCK TABLE app_users IN EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;
    if !sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT FROM app_users WHERE id=$1 AND active AND role='admin')",
    )
    .bind(session.user.id)
    .fetch_one(&mut *tx)
    .await?
    {
        return Err(forbidden("Akses ditolak"));
    }
    let current = sqlx::query_as::<_, AuthUser>(
        "SELECT id, email, role, active FROM app_users WHERE id = $1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;

    let next_role = match body.role.as_deref() {
        Some(r) => validate_role(r)?,
        None => current.role.clone(),
    };
    let next_active = body.active.unwrap_or(current.active);

    if current.id == session.user.id && (!next_active || next_role != "admin") {
        let (other_admins,): (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM app_users WHERE role = 'admin' AND active = true AND id <> $1",
        )
        .bind(current.id)
        .fetch_one(&mut *tx)
        .await?;
        if other_admins == 0 {
            return Err(ApiError::bad(
                "Tidak bisa menonaktifkan atau menurunkan role satu-satunya admin aktif",
            ));
        }
    }

    let updated = if let Some(password) = body.password.as_deref().filter(|p| !p.is_empty()) {
        validate_password(password)?;
        let (password_hash, salt) = hash_password(password)?;
        sqlx::query_as::<_, AuthUser>(
            "UPDATE app_users SET role = $2, active = $3, password_hash = $4, salt = $5 \
             WHERE id = $1 RETURNING id, email, role, active",
        )
        .bind(id)
        .bind(next_role)
        .bind(next_active)
        .bind(password_hash)
        .bind(salt)
        .fetch_one(&mut *tx)
        .await?
    } else {
        sqlx::query_as::<_, AuthUser>(
            "UPDATE app_users SET role = $2, active = $3 \
             WHERE id = $1 RETURNING id, email, role, active",
        )
        .bind(id)
        .bind(next_role)
        .bind(next_active)
        .fetch_one(&mut *tx)
        .await?
    };

    {
        sqlx::query("DELETE FROM app_sessions WHERE user_id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }

    tx.commit().await?;
    Ok(Json(updated))
}

fn check_rbac(role: &str, method: &Method, path: &str) -> Result<(), ApiError> {
    let path = path.strip_prefix("/api/v1").unwrap_or(path);
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let read = method == Method::GET
        && (matches!(
            path,
            "/health" | "/auth/me" | "/agents" | "/divisions" | "/usage/summary" | "/tools"
        ) || path.starts_with("/divisions/")
            || path.starts_with("/tasks/"));
    let task = method == Method::POST
        && role == "member"
        && matches!(
            segments.as_slice(),
            ["divisions", id, "commands"] | ["tasks", id, "action"] if Uuid::parse_str(id).is_ok()
        );
    if role != "admin" && !read && !task && path != "/auth/logout" {
        return Err(forbidden("Akses ditolak"));
    }
    Ok(())
}

pub async fn authorize(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let path = request.uri().path().to_owned();
    let token = extract_bearer(&request)
        .ok_or_else(|| unauthorized("Autentikasi diperlukan. Silakan login."))?;

    let token_digest = sha256(token.as_bytes());
    let user = sqlx::query_as::<_, AuthUser>(
        "SELECT u.id, u.email, u.role, u.active \
         FROM app_sessions s \
         JOIN app_users u ON u.id = s.user_id \
         WHERE s.digest = $1 AND s.expires_at > now() AND u.active = true",
    )
    .bind(&token_digest)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| unauthorized("Sesi tidak valid atau sudah berakhir. Silakan login kembali."))?;

    check_rbac(&user.role, request.method(), &path)?;

    let actor = user.email.clone();
    let method = request.method().clone();
    request.extensions_mut().insert(SessionInfo {
        user,
        token_digest: Some(token_digest),
    });

    let response = next.run(request).await;
    if method != Method::GET && method != Method::HEAD {
        super::operations::log(
            &state.pool,
            &actor,
            method.as_str(),
            &path,
            response.status().as_u16(),
        )
        .await;
    }
    Ok(response)
}
