use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    middleware,
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post, put},
    Extension, Json, Router,
};
use chrono::{DateTime, Utc};
use futures_util::stream;
use ring::digest;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use shared::{llm, models::*, secrets, tools, workspace};
use sqlx::{FromRow, PgPool};
use tokio::io::AsyncReadExt;
use tower_http::cors::CorsLayer;
use uuid::Uuid;

pub mod auth;
mod content_factory;
mod content_oauth;
pub mod intelligence;
pub mod operations;
pub mod settings;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
}

#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
}

impl ApiError {
    pub fn with_code(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
        }
    }
    pub fn bad(message: impl Into<String>) -> Self {
        Self::with_code(StatusCode::BAD_REQUEST, "BAD_REQUEST", message)
    }
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::with_code(StatusCode::NOT_FOUND, "NOT_FOUND", message)
    }
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::with_code(StatusCode::CONFLICT, "CONFLICT", message)
    }
    pub fn internal(error: anyhow::Error) -> Self {
        tracing::error!(%error, "internal operation failed");
        Self::with_code(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "secret operation failed",
        )
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        match error {
            sqlx::Error::Database(ref e) if e.code().as_deref() == Some("23514") => {
                Self::bad(e.message())
            }
            sqlx::Error::RowNotFound => Self::not_found("resource not found"),
            sqlx::Error::Database(ref e)
                if e.is_unique_violation() || e.is_foreign_key_violation() =>
            {
                Self::conflict(e.message())
            }
            other => {
                tracing::error!(error = %other, "database error");
                Self::with_code(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "DATABASE_ERROR",
                    "database error",
                )
            }
        }
    }
}

impl From<llm::LlmError> for ApiError {
    fn from(error: llm::LlmError) -> Self {
        tracing::warn!(error = %error, "LLM request failed");
        Self::with_code(StatusCode::BAD_GATEWAY, "LLM_ERROR", error.to_string())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(json!({
                "error": self.message,
                "code": self.code,
            })),
        )
            .into_response()
    }
}

type ApiResult<T> = Result<Json<T>, ApiError>;

pub async fn migrate_and_prepare(pool: &PgPool) -> anyhow::Result<()> {
    sqlx::migrate!("./migrations").run(pool).await?;
    secrets::encrypt_existing_keys(pool).await?;
    auth::validate_setup(pool).await?;
    Ok(())
}

pub fn router(pool: PgPool, origin: HeaderValue) -> Router {
    let state = AppState { pool };
    let api_routes = Router::new()
        .merge(content_factory::routes())
        .merge(content_oauth::routes())
        .route("/health", get(health))
        .route("/providers", get(list_providers).post(create_provider))
        .route(
            "/providers/:id",
            delete(delete_provider).patch(patch_provider),
        )
        .route("/test-llm", post(test_llm))
        .route("/tools", get(list_tools))
        .route(
            "/settings",
            get(settings::get_settings).put(settings::put_settings),
        )
        .route("/divisions", get(list_divisions).post(create_division))
        .route("/agents", get(list_agents).post(create_agent))
        .route("/agents/:id", patch(patch_agent))
        .route("/divisions/:id/messages", get(messages))
        .route("/divisions/:id/commands", post(create_command))
        .route("/tasks/:id/action", post(task_action))
        .route("/tasks/:task_id/artifacts", get(list_artifacts))
        .route(
            "/tasks/:task_id/artifacts/*filename",
            get(download_artifact),
        )
        .route("/agents/:id/intelligence", put(intelligence::options))
        .route(
            "/knowledge/:id",
            get(intelligence::docs).post(intelligence::add),
        )
        .route("/knowledge/:division/:id", delete(intelligence::remove))
        .route("/activity", get(operations::activity))
        .route("/divisions/:id/budget", put(operations::budget))
        .route("/usage/summary", get(usage_summary))
        .route("/auth/me", get(auth::me))
        .route("/auth/logout", post(auth::logout))
        .route("/users", get(auth::list).post(auth::create))
        .route("/users/:id", patch(auth::update))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::authorize,
        ))
        .route("/auth/setup", get(auth::status).post(auth::setup))
        .route("/auth/login", post(auth::login))
        .route(
            "/content/accounts/google/callback",
            get(content_oauth::callback),
        )
        .with_state(state)
        .layer(
            CorsLayer::new()
                .allow_origin(origin)
                .allow_methods([
                    axum::http::Method::GET,
                    axum::http::Method::POST,
                    axum::http::Method::PATCH,
                    axum::http::Method::PUT,
                    axum::http::Method::DELETE,
                ])
                .allow_headers([
                    header::AUTHORIZATION,
                    header::CONTENT_TYPE,
                    HeaderName::from_static("idempotency-key"),
                ]),
        );

    Router::new().nest("/api/v1", api_routes)
}

async fn health(State(state): State<AppState>) -> ApiResult<Value> {
    sqlx::query("SELECT 1").execute(&state.pool).await?;
    Ok(Json(json!({"status":"ok","db":"connected"})))
}

async fn list_tools() -> Json<Vec<tools::ToolInfo>> {
    Json(tools::BUILTIN_TOOLS.to_vec())
}

fn provider_response(provider: LlmProviderConfig) -> ProviderResponse {
    let key = llm::effective_api_key(&provider);
    let api_key_masked = key.as_ref().map(|key| {
        if key.chars().count() < 8 {
            "••••".to_owned()
        } else {
            let suffix: String = key
                .chars()
                .rev()
                .take(4)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            format!("••••{suffix}")
        }
    });
    ProviderResponse {
        id: provider.id,
        name: provider.name,
        adapter_type: provider.adapter_type,
        base_url: provider.base_url,
        api_key_env_var: provider.api_key_env_var,
        model_name: provider.model_name,
        input_cost_per_1m: provider.input_cost_per_1m,
        output_cost_per_1m: provider.output_cost_per_1m,
        is_flat_rate: provider.is_flat_rate,
        is_active: provider.is_active,
        created_at: provider.created_at,
        has_api_key: key.is_some(),
        api_key_masked,
    }
}

fn validate_provider(
    name: &str,
    adapter_type: &str,
    base_url: &str,
    model_name: &str,
    input_cost: f64,
    output_cost: f64,
) -> Result<(), ApiError> {
    if !["openai_compatible", "gemini", "claude"].contains(&adapter_type)
        || name.trim().is_empty()
        || base_url.trim().is_empty()
        || model_name.trim().is_empty()
        || !input_cost.is_finite()
        || !output_cost.is_finite()
        || input_cost < 0.0
        || output_cost < 0.0
    {
        return Err(ApiError::bad("invalid provider configuration"));
    }
    Ok(())
}

fn optional_nonempty(value: Option<String>) -> Option<String> {
    value
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

async fn list_providers(State(state): State<AppState>) -> ApiResult<Vec<ProviderResponse>> {
    let providers =
        sqlx::query_as::<_, LlmProviderConfig>("SELECT * FROM llm_providers ORDER BY created_at")
            .fetch_all(&state.pool)
            .await?;
    Ok(Json(providers.into_iter().map(provider_response).collect()))
}

async fn create_provider(
    State(state): State<AppState>,
    Json(body): Json<CreateProvider>,
) -> ApiResult<ProviderResponse> {
    validate_provider(
        &body.name,
        &body.adapter_type,
        &body.base_url,
        &body.model_name,
        body.input_cost_per_1m,
        body.output_cost_per_1m,
    )?;
    let encrypted_key = optional_nonempty(body.api_key)
        .map(|key| secrets::encrypt(&key))
        .transpose()
        .map_err(ApiError::internal)?;
    let provider = sqlx::query_as::<_, LlmProviderConfig>("INSERT INTO llm_providers (name,adapter_type,base_url,api_key_env_var,api_key,model_name,input_cost_per_1m,output_cost_per_1m,is_flat_rate,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *")
        .bind(body.name).bind(body.adapter_type).bind(body.base_url)
        .bind(optional_nonempty(body.api_key_env_var)).bind(encrypted_key).bind(body.model_name)
        .bind(body.input_cost_per_1m).bind(body.output_cost_per_1m).bind(body.is_flat_rate).bind(body.is_active)
        .fetch_one(&state.pool).await?;
    Ok(Json(provider_response(provider)))
}

async fn patch_provider(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(body): Json<PatchProvider>,
) -> ApiResult<ProviderResponse> {
    let mut provider =
        sqlx::query_as::<_, LlmProviderConfig>("SELECT * FROM llm_providers WHERE id=$1")
            .bind(id)
            .fetch_one(&state.pool)
            .await?;
    if let Some(value) = body.name {
        provider.name = value;
    }
    if let Some(value) = body.adapter_type {
        provider.adapter_type = value;
    }
    if let Some(value) = body.base_url {
        provider.base_url = value;
    }
    if let Some(value) = body.api_key_env_var {
        provider.api_key_env_var = optional_nonempty(value);
    }
    if let Some(value) = body.api_key {
        provider.api_key = optional_nonempty(value)
            .map(|key| secrets::encrypt(&key))
            .transpose()
            .map_err(ApiError::internal)?;
    }
    if let Some(value) = body.model_name {
        provider.model_name = value;
    }
    if let Some(value) = body.input_cost_per_1m {
        provider.input_cost_per_1m = value;
    }
    if let Some(value) = body.output_cost_per_1m {
        provider.output_cost_per_1m = value;
    }
    if let Some(value) = body.is_flat_rate {
        provider.is_flat_rate = value;
    }
    if let Some(value) = body.is_active {
        provider.is_active = value;
    }
    validate_provider(
        &provider.name,
        &provider.adapter_type,
        &provider.base_url,
        &provider.model_name,
        provider.input_cost_per_1m,
        provider.output_cost_per_1m,
    )?;
    let provider = sqlx::query_as::<_, LlmProviderConfig>("UPDATE llm_providers SET name=$2,adapter_type=$3,base_url=$4,api_key_env_var=$5,api_key=$6,model_name=$7,input_cost_per_1m=$8,output_cost_per_1m=$9,is_flat_rate=$10,is_active=$11 WHERE id=$1 RETURNING *")
        .bind(id).bind(provider.name).bind(provider.adapter_type).bind(provider.base_url)
        .bind(provider.api_key_env_var).bind(provider.api_key).bind(provider.model_name)
        .bind(provider.input_cost_per_1m).bind(provider.output_cost_per_1m).bind(provider.is_flat_rate).bind(provider.is_active)
        .fetch_one(&state.pool).await?;
    Ok(Json(provider_response(provider)))
}

async fn delete_provider(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let result = sqlx::query("DELETE FROM llm_providers WHERE id=$1")
        .bind(id)
        .execute(&state.pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(ApiError::not_found("provider not found"));
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn test_llm(
    State(state): State<AppState>,
    Json(body): Json<TestLlmRequest>,
) -> ApiResult<TestLlmResponse> {
    let reply = llm::generate_with_fallback(
        &state.pool,
        body.provider_id,
        None,
        &body.system_prompt,
        &body.prompt,
    )
    .await?;
    Ok(Json(TestLlmResponse {
        content: reply.content,
        input_tokens: reply.input_tokens,
        output_tokens: reply.output_tokens,
        estimated_cost_usd: reply.estimated_cost_usd,
        latency_ms: reply.latency_ms,
    }))
}

#[derive(FromRow)]
struct DivisionWithCount {
    id: Uuid,
    name: String,
    monthly_budget_usd: f64,
    is_active: bool,
    created_at: DateTime<Utc>,
    pending_approvals_count: i64,
}

async fn list_divisions(State(state): State<AppState>) -> ApiResult<Vec<DivisionResponse>> {
    let rows = sqlx::query_as::<_, DivisionWithCount>("SELECT d.*, COUNT(t.id) FILTER (WHERE t.status='waiting_approval') AS pending_approvals_count FROM divisions d LEFT JOIN tasks t ON t.division_id=d.id GROUP BY d.id ORDER BY d.created_at")
        .fetch_all(&state.pool).await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| DivisionResponse {
                division: Division {
                    id: r.id,
                    name: r.name,
                    monthly_budget_usd: r.monthly_budget_usd,
                    is_active: r.is_active,
                    created_at: r.created_at,
                },
                pending_approvals_count: r.pending_approvals_count,
            })
            .collect(),
    ))
}

async fn create_division(
    State(state): State<AppState>,
    Json(body): Json<CreateDivision>,
) -> ApiResult<DivisionResponse> {
    if body.name.trim().is_empty()
        || body.name.contains('\0')
        || !body.monthly_budget_usd.is_finite()
        || body.monthly_budget_usd < 0.0
    {
        return Err(ApiError::bad("invalid division"));
    }
    let division = sqlx::query_as::<_, Division>(
        "INSERT INTO divisions (name,monthly_budget_usd,is_active) VALUES ($1,$2,$3) RETURNING *",
    )
    .bind(body.name)
    .bind(body.monthly_budget_usd)
    .bind(body.is_active)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(DivisionResponse {
        division,
        pending_approvals_count: 0,
    }))
}

#[derive(Deserialize)]
struct AgentFilter {
    division_id: Option<Uuid>,
}

async fn list_agents(
    State(state): State<AppState>,
    Query(filter): Query<AgentFilter>,
) -> ApiResult<Vec<Agent>> {
    Ok(Json(
        sqlx::query_as::<_, Agent>(
            "SELECT * FROM agents WHERE ($1::uuid IS NULL OR division_id=$1) ORDER BY created_at",
        )
        .bind(filter.division_id)
        .fetch_all(&state.pool)
        .await?,
    ))
}

fn validate_tools(tools_val: &Value) -> Result<(), ApiError> {
    let arr = tools_val
        .as_array()
        .ok_or_else(|| ApiError::bad("allowed_tools must be an array"))?;
    for entry in arr {
        let name = entry
            .as_str()
            .ok_or_else(|| ApiError::bad("allowed_tools entries must be strings"))?;
        if !tools::is_known_tool(name) {
            return Err(ApiError::with_code(
                StatusCode::BAD_REQUEST,
                "UNKNOWN_TOOL",
                format!("Tool tidak dikenal: {name}"),
            ));
        }
    }
    Ok(())
}

async fn validate_agent_providers(
    tx: &mut sqlx::PgConnection,
    primary_id: Uuid,
    fallback_id: Option<Uuid>,
) -> Result<(), ApiError> {
    let primary_active: Option<bool> =
        sqlx::query_scalar("SELECT is_active FROM llm_providers WHERE id=$1")
            .bind(primary_id)
            .fetch_optional(&mut *tx)
            .await?;
    match primary_active {
        Some(true) => {}
        Some(false) => return Err(ApiError::bad("primary provider is inactive")),
        None => return Err(ApiError::bad("primary provider not found")),
    }
    if let Some(fb_id) = fallback_id {
        if fb_id == primary_id {
            return Err(ApiError::bad(
                "fallback_provider_id must differ from primary_provider_id",
            ));
        }
        let fb_active: Option<bool> =
            sqlx::query_scalar("SELECT is_active FROM llm_providers WHERE id=$1")
                .bind(fb_id)
                .fetch_optional(&mut *tx)
                .await?;
        match fb_active {
            Some(true) => {}
            Some(false) => return Err(ApiError::bad("fallback provider is inactive")),
            None => return Err(ApiError::bad("fallback provider not found")),
        }
    }
    Ok(())
}

fn normalize_and_validate_cron(cron: Option<String>) -> Result<Option<String>, ApiError> {
    let Some(raw) = cron else {
        return Ok(None);
    };
    let trimmed = raw.trim().to_owned();
    if trimmed.is_empty() {
        return Ok(None);
    }
    tools::validate_cron_expr(&trimmed).map_err(|msg| {
        ApiError::with_code(
            StatusCode::BAD_REQUEST,
            "INVALID_CRON",
            format!("Jadwal cron tidak valid: {msg}"),
        )
    })?;
    Ok(Some(trimmed))
}

async fn create_agent(
    State(state): State<AppState>,
    Json(body): Json<CreateAgent>,
) -> ApiResult<Agent> {
    if body.name.trim().is_empty()
        || body.role.trim().is_empty()
        || body.system_prompt.trim().is_empty()
        || body.name.contains('\0')
        || body.role.contains('\0')
        || body.system_prompt.contains('\0')
    {
        return Err(ApiError::bad("invalid agent fields"));
    }
    validate_tools(&body.allowed_tools)?;
    let schedule_cron = normalize_and_validate_cron(body.schedule_cron)?;
    let mut tx = state.pool.begin().await?;
    sqlx::query("LOCK TABLE agents IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;
    let div_active: Option<bool> =
        sqlx::query_scalar("SELECT is_active FROM divisions WHERE id=$1")
            .bind(body.division_id)
            .fetch_optional(&mut *tx)
            .await?;
    if div_active != Some(true) {
        return Err(ApiError::bad("division is missing or inactive"));
    }
    validate_agent_providers(&mut tx, body.primary_provider_id, body.fallback_provider_id).await?;
    let agent = sqlx::query_as::<_, Agent>("INSERT INTO agents (division_id,name,role,system_prompt,primary_provider_id,fallback_provider_id,next_agent_id,allowed_tools,schedule_cron,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *")
        .bind(body.division_id).bind(body.name).bind(body.role).bind(body.system_prompt).bind(body.primary_provider_id)
        .bind(body.fallback_provider_id).bind(body.next_agent_id).bind(body.allowed_tools).bind(schedule_cron).bind(body.is_active)
        .fetch_one(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(agent))
}

async fn patch_agent(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(body): Json<PatchAgent>,
) -> ApiResult<Agent> {
    let mut tx = state.pool.begin().await?;
    sqlx::query("LOCK TABLE agents IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;
    let mut agent = sqlx::query_as::<_, Agent>("SELECT * FROM agents WHERE id=$1")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    if let Some(v) = body.name {
        if v.trim().is_empty() || v.contains('\0') {
            return Err(ApiError::bad("invalid agent name"));
        }
        agent.name = v;
    }
    if let Some(v) = body.role {
        if v.trim().is_empty() || v.contains('\0') {
            return Err(ApiError::bad("invalid agent role"));
        }
        agent.role = v;
    }
    if let Some(v) = body.system_prompt {
        if v.trim().is_empty() || v.contains('\0') {
            return Err(ApiError::bad("invalid system_prompt"));
        }
        agent.system_prompt = v;
    }
    if let Some(v) = body.primary_provider_id {
        agent.primary_provider_id = v;
    }
    if let Some(v) = body.fallback_provider_id {
        agent.fallback_provider_id = v;
    }
    if let Some(v) = body.next_agent_id {
        agent.next_agent_id = v;
    }
    if let Some(v) = body.allowed_tools {
        validate_tools(&v)?;
        agent.allowed_tools = v;
    }
    if let Some(v) = body.schedule_cron {
        agent.schedule_cron = normalize_and_validate_cron(v)?;
    }
    if let Some(v) = body.is_active {
        agent.is_active = v;
    }
    validate_agent_providers(
        &mut tx,
        agent.primary_provider_id,
        agent.fallback_provider_id,
    )
    .await?;
    let agent = sqlx::query_as::<_, Agent>("UPDATE agents SET name=$2,role=$3,system_prompt=$4,primary_provider_id=$5,fallback_provider_id=$6,next_agent_id=$7,allowed_tools=$8,schedule_cron=$9,is_active=$10 WHERE id=$1 RETURNING *")
        .bind(id).bind(agent.name).bind(agent.role).bind(agent.system_prompt).bind(agent.primary_provider_id)
        .bind(agent.fallback_provider_id).bind(agent.next_agent_id).bind(agent.allowed_tools).bind(agent.schedule_cron).bind(agent.is_active)
        .fetch_one(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(agent))
}

#[derive(FromRow)]
struct MessageRow {
    task_id: Uuid,
    agent_id: Uuid,
    agent_name: String,
    instruction: String,
    output_result: Option<Value>,
    feedback: Option<String>,
    status: String,
    created_at: DateTime<Utc>,
}

#[derive(FromRow)]
struct LogRow {
    task_id: Uuid,
    level: String,
    message: String,
    created_at: DateTime<Utc>,
}

async fn messages(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Vec<DivisionMessage>> {
    let rows = sqlx::query_as::<_, MessageRow>("SELECT t.id AS task_id,t.agent_id,a.name AS agent_name,t.instruction,t.output_result,t.feedback,t.status,t.created_at FROM tasks t JOIN agents a ON a.id=t.agent_id WHERE t.division_id=$1 ORDER BY t.created_at,t.id")
        .bind(id).fetch_all(&state.pool).await?;
    let logs = sqlx::query_as::<_, LogRow>("SELECT l.task_id,l.level,l.message,l.created_at FROM task_logs l JOIN tasks t ON t.id=l.task_id WHERE t.division_id=$1 ORDER BY l.created_at,l.id")
        .bind(id).fetch_all(&state.pool).await?;
    let mut by_task: std::collections::HashMap<Uuid, Vec<MessageLog>> =
        std::collections::HashMap::new();
    for log in logs {
        by_task.entry(log.task_id).or_default().push(MessageLog {
            level: log.level,
            message: log.message,
            created_at: log.created_at,
        });
    }
    Ok(Json(
        rows.into_iter()
            .map(|r| DivisionMessage {
                task_id: r.task_id,
                agent_id: r.agent_id,
                agent_name: r.agent_name,
                instruction: r.instruction,
                output_result: r.output_result,
                feedback: r.feedback,
                status: r.status,
                logs: by_task.remove(&r.task_id).unwrap_or_default(),
                created_at: r.created_at,
            })
            .collect(),
    ))
}

fn extract_idempotency_key(headers: &HeaderMap) -> Result<Option<Uuid>, ApiError> {
    let mut values = headers.get_all("idempotency-key").iter();
    let Some(first) = values.next() else {
        return Ok(None);
    };
    if values.next().is_some() {
        return Err(ApiError::with_code(
            StatusCode::BAD_REQUEST,
            "INVALID_IDEMPOTENCY_KEY",
            "Duplicate Idempotency-Key header",
        ));
    }
    let raw = first.to_str().map_err(|_| {
        ApiError::with_code(
            StatusCode::BAD_REQUEST,
            "INVALID_IDEMPOTENCY_KEY",
            "Invalid Idempotency-Key header",
        )
    })?;
    let trimmed = raw.trim();
    let parsed = Uuid::parse_str(trimmed).map_err(|_| {
        ApiError::with_code(
            StatusCode::BAD_REQUEST,
            "INVALID_IDEMPOTENCY_KEY",
            "Idempotency-Key must be a valid UUID v4",
        )
    })?;
    if parsed.get_version_num() != 4 {
        return Err(ApiError::with_code(
            StatusCode::BAD_REQUEST,
            "INVALID_IDEMPOTENCY_KEY",
            "Idempotency-Key must be a valid UUID v4",
        ));
    }
    Ok(Some(parsed))
}

fn advisory_lock_pair(division_id: Uuid, key: Uuid) -> (i32, i32) {
    let mut input = [0u8; 32];
    input[..16].copy_from_slice(division_id.as_bytes());
    input[16..].copy_from_slice(key.as_bytes());
    let sum = digest::digest(&digest::SHA256, &input);
    let bytes = sum.as_ref();
    let hi = i32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let lo = i32::from_be_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    (hi, lo)
}

async fn create_command(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(body): Json<CommandRequest>,
) -> ApiResult<Task> {
    let idempotency_key = extract_idempotency_key(&headers)?;
    if body.instruction.trim().is_empty()
        || body.instruction.contains('\0')
        || !body.input_payload.is_object()
    {
        return Err(ApiError::bad("invalid command"));
    }

    let canonical_payload = canonicalize_json(&json!({
        "agent_id": body.agent_id,
        "instruction": body.instruction,
        "input_payload": body.input_payload,
    }));

    let mut tx = state.pool.begin().await?;
    if let Some(key) = idempotency_key {
        let (k1, k2) = advisory_lock_pair(id, key);
        sqlx::query("SELECT pg_advisory_xact_lock($1, $2)")
            .bind(k1)
            .bind(k2)
            .execute(&mut *tx)
            .await?;

        let existing: Option<(Uuid, Value)> = sqlx::query_as(
            "SELECT task_id, request_payload FROM command_idempotency WHERE division_id=$1 AND idempotency_key=$2",
        )
        .bind(id)
        .bind(key)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some((existing_task_id, existing_payload)) = existing {
            if canonicalize_json(&existing_payload) != canonical_payload {
                return Err(ApiError::with_code(
                    StatusCode::CONFLICT,
                    "IDEMPOTENCY_CONFLICT",
                    "Idempotency-Key telah digunakan untuk payload perintah yang berbeda",
                ));
            }
            let task = sqlx::query_as::<_, Task>("SELECT * FROM tasks WHERE id=$1")
                .bind(existing_task_id)
                .fetch_one(&mut *tx)
                .await?;
            tx.commit().await?;
            return Ok(Json(task));
        }
    }

    let div_active: Option<bool> =
        sqlx::query_scalar("SELECT is_active FROM divisions WHERE id=$1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    if div_active != Some(true) {
        return Err(ApiError::bad("division is inactive or not found"));
    }

    let agent: Agent =
        sqlx::query_as("SELECT * FROM agents WHERE id=$1 AND division_id=$2 AND is_active=true")
            .bind(body.agent_id)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| ApiError::bad("agent is not active in this division"))?;

    operations::check_budget(&mut *tx, id).await?;

    let task = sqlx::query_as::<_, Task>(
        "INSERT INTO tasks (division_id,agent_id,instruction,input_payload) VALUES ($1,$2,$3,$4) RETURNING *",
    )
    .bind(id)
    .bind(agent.id)
    .bind(&body.instruction)
    .bind(&body.input_payload)
    .fetch_one(&mut *tx)
    .await?;

    if let Some(key) = idempotency_key {
        sqlx::query(
            "INSERT INTO command_idempotency (division_id,idempotency_key,request_payload,task_id) VALUES ($1,$2,$3,$4)",
        )
        .bind(id)
        .bind(key)
        .bind(&canonical_payload)
        .bind(task.id)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(Json(task))
}

async fn task_action(
    State(state): State<AppState>,
    Extension(session): Extension<auth::SessionInfo>,
    Path(id): Path<Uuid>,
    Json(body): Json<TaskActionRequest>,
) -> ApiResult<Task> {
    if !["approve", "revise", "reject"].contains(&body.action.as_str()) {
        return Err(ApiError::with_code(
            StatusCode::BAD_REQUEST,
            "INVALID_ACTION",
            "invalid action",
        ));
    }
    if body.feedback.as_deref().is_some_and(|f| f.contains('\0')) {
        return Err(ApiError::bad("feedback contains unsupported characters"));
    }
    if body.action == "revise" && body.feedback.as_deref().unwrap_or("").trim().is_empty() {
        return Err(ApiError::with_code(
            StatusCode::BAD_REQUEST,
            "FEEDBACK_REQUIRED",
            "revise requires feedback",
        ));
    }

    let mut tx = state.pool.begin().await?;
    let task = sqlx::query_as::<_, Task>("SELECT * FROM tasks WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;

    let pending = sqlx::query_as::<_, ActionProposal>(
        "SELECT * FROM action_proposals WHERE task_id=$1 AND status='pending' FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;

    if task.status != "waiting_approval" {
        if let Some(pid) = body.proposal_id {
            let exists_non_pending: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM action_proposals WHERE id=$1 AND task_id=$2 AND status<>'pending')",
            )
            .bind(pid)
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
            if exists_non_pending {
                return Err(ApiError::with_code(
                    StatusCode::CONFLICT,
                    "STALE_PROPOSAL",
                    "Proposal aksi sudah diproses atau kedaluwarsa",
                ));
            }
        }
        return Err(ApiError::with_code(
            StatusCode::CONFLICT,
            "TASK_STATE_CONFLICT",
            "task is not waiting for approval",
        ));
    }

    let updated = match pending {
        Some(prop) => {
            if body.proposal_id != Some(prop.id) {
                return Err(ApiError::with_code(
                    StatusCode::CONFLICT,
                    "STALE_PROPOSAL",
                    "proposal_id hilang, kedaluwarsa, atau tidak cocok",
                ));
            }
            if body.action == "revise" {
                operations::check_budget(&mut *tx, task.division_id).await?;
            }
            let (proposal_status, next_task_status, clear_output, approved_pid) =
                match body.action.as_str() {
                    "approve" => ("approved", "queued", true, Some(prop.id)),
                    "revise" => ("superseded", "queued", true, None),
                    _ => ("rejected", "rejected", false, None),
                };

            let res = sqlx::query(
                "UPDATE action_proposals SET status=$2,decided_by=$3,decided_at=now(),decision_feedback=$4 WHERE id=$1 AND status='pending'",
            )
            .bind(prop.id)
            .bind(proposal_status)
            .bind(session.user.id)
            .bind(body.feedback.as_deref())
            .execute(&mut *tx)
            .await?;
            if res.rows_affected() != 1 {
                return Err(ApiError::with_code(
                    StatusCode::CONFLICT,
                    "STALE_PROPOSAL",
                    "Proposal aksi berubah secara bersamaan",
                ));
            }

            sqlx::query(
                "INSERT INTO action_decision_audit (proposal_id,task_id,proposal_version,decision,actor_user_id,actor_email,feedback) VALUES ($1,$2,$3,$4,$5,$6,$7)",
            )
            .bind(prop.id)
            .bind(id)
            .bind(prop.proposal_version)
            .bind(&body.action)
            .bind(session.user.id)
            .bind(&session.user.email)
            .bind(body.feedback.as_deref())
            .execute(&mut *tx)
            .await?;

            let updated_task = sqlx::query_as::<_, Task>(
                "UPDATE tasks SET status=$2,feedback=$3,approved_proposal_id=$4,output_result=CASE WHEN $5 THEN NULL ELSE output_result END,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 RETURNING *",
            )
            .bind(id)
            .bind(next_task_status)
            .bind(body.feedback.as_deref())
            .bind(approved_pid)
            .bind(clear_output)
            .fetch_one(&mut *tx)
            .await?;

            sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info',$2)")
                .bind(id)
                .bind(format!(
                    "Proposal v{} ({}) {} oleh {}",
                    prop.proposal_version, prop.tool_name, body.action, session.user.email
                ))
                .execute(&mut *tx)
                .await?;

            updated_task
        }
        None => {
            if body.proposal_id.is_some() {
                return Err(ApiError::with_code(
                    StatusCode::CONFLICT,
                    "STALE_PROPOSAL",
                    "Tidak ada proposal aksi tertunda untuk task ini",
                ));
            }
            if body.action == "revise" {
                operations::check_budget(&mut *tx, task.division_id).await?;
            }
            let status = match body.action.as_str() {
                "approve" => "approved",
                "revise" => "queued",
                _ => "rejected",
            };
            let updated_task = sqlx::query_as::<_, Task>(
                "UPDATE tasks SET status=$2,feedback=$3,approved_proposal_id=NULL,output_result=CASE WHEN $2='queued' THEN NULL ELSE output_result END,claim_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,updated_at=now() WHERE id=$1 RETURNING *",
            )
            .bind(id)
            .bind(status)
            .bind(body.feedback.as_deref())
            .fetch_one(&mut *tx)
            .await?;
            sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info',$2)")
                .bind(id)
                .bind(format!("Task {} by {}", body.action, session.user.email))
                .execute(&mut *tx)
                .await?;

            if body.action == "approve" {
                let content_step: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM content_steps WHERE task_id=$1)",
                )
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
                if content_step {
                    tx.commit().await?;
                    return Ok(Json(updated_task));
                }
                if let Some(plan) = task
                    .output_result
                    .as_ref()
                    .and_then(|v| v.get("delegations"))
                {
                    intelligence::dispatch(&mut tx, &task, plan).await?;
                    tx.commit().await?;
                    return Ok(Json(updated_task));
                }
                let next: Option<Uuid> =
                    sqlx::query_scalar("SELECT next_agent_id FROM agents WHERE id=$1")
                        .bind(task.agent_id)
                        .fetch_one(&mut *tx)
                        .await?;
                if let Some(next_id) = next {
                    let next_agent: Option<Agent> = sqlx::query_as(
                        "SELECT * FROM agents WHERE id=$1 AND division_id=$2 AND is_active=true",
                    )
                    .bind(next_id)
                    .bind(task.division_id)
                    .fetch_optional(&mut *tx)
                    .await?;
                    if next_agent.is_none() {
                        return Err(ApiError::conflict(
                            "next agent is inactive or outside this division",
                        ));
                    }
                    let payload = task.output_result.clone().unwrap_or_else(|| json!({}));
                    let instruction = sanitize_pg_text(
                        payload
                            .get("content")
                            .and_then(Value::as_str)
                            .unwrap_or(&task.instruction),
                    );
                    sqlx::query("INSERT INTO tasks (division_id,agent_id,parent_task_id,instruction,input_payload) VALUES ($1,$2,$3,$4,$5)")
                        .bind(task.division_id).bind(next_id).bind(id).bind(instruction).bind(payload).execute(&mut *tx).await?;
                }
            }
            updated_task
        }
    };

    tx.commit().await?;
    Ok(Json(updated))
}

#[derive(FromRow)]
struct UsageTotal {
    today_cost_usd: f64,
    month_cost_usd: f64,
    total_tokens: i64,
}

#[derive(FromRow)]
struct DivisionUsageRow {
    division_id: Uuid,
    division_name: String,
    cost_usd: f64,
    budget_usd: f64,
}

async fn usage_summary(State(state): State<AppState>) -> ApiResult<UsageSummary> {
    let total = sqlx::query_as::<_, UsageTotal>("SELECT COALESCE(SUM(estimated_cost_usd) FILTER (WHERE created_at >= date_trunc('day',now())),0)::float8 AS today_cost_usd, COALESCE(SUM(estimated_cost_usd) FILTER (WHERE created_at >= date_trunc('month',now())),0)::float8 AS month_cost_usd, COALESCE(SUM(input_tokens::bigint+output_tokens::bigint),0)::bigint AS total_tokens FROM api_usage")
        .fetch_one(&state.pool).await?;
    let rows = sqlx::query_as::<_, DivisionUsageRow>("SELECT d.id AS division_id,d.name AS division_name,COALESCE(SUM(u.estimated_cost_usd) FILTER (WHERE u.created_at >= date_trunc('month',now())),0)::float8 AS cost_usd,d.monthly_budget_usd AS budget_usd FROM divisions d LEFT JOIN api_usage u ON u.division_id=d.id GROUP BY d.id ORDER BY d.name")
        .fetch_all(&state.pool).await?;
    Ok(Json(UsageSummary {
        today_cost_usd: total.today_cost_usd,
        month_cost_usd: total.month_cost_usd,
        total_tokens: total.total_tokens,
        by_division: rows
            .into_iter()
            .map(|r| UsageByDivision {
                division_id: r.division_id,
                division_name: r.division_name,
                cost_usd: r.cost_usd,
                budget_usd: r.budget_usd,
            })
            .collect(),
    }))
}

#[derive(Serialize)]
struct ArtifactResponse {
    name: String,
    size_bytes: u64,
    mime_type: String,
    download_url: String,
}

async fn check_task_exists(pool: &PgPool, task_id: Uuid) -> Result<(), ApiError> {
    let exists = sqlx::query_scalar::<_, i64>("SELECT 1::bigint FROM tasks WHERE id=$1")
        .bind(task_id)
        .fetch_optional(pool)
        .await?;
    if exists.is_none() {
        return Err(ApiError::not_found("task not found"));
    }
    Ok(())
}

fn encode_artifact_path(name: &str) -> String {
    let mut encoded = String::new();
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~/".contains(&byte) {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

async fn list_artifacts(
    State(state): State<AppState>,
    Path(task_id): Path<Uuid>,
) -> ApiResult<Vec<ArtifactResponse>> {
    check_task_exists(&state.pool, task_id).await?;
    let files = workspace::list_files(task_id).map_err(|error| {
        tracing::error!(%error, "artifact listing failed");
        ApiError::with_code(
            StatusCode::INTERNAL_SERVER_ERROR,
            "ARTIFACT_LIST_FAILED",
            "artifact listing failed",
        )
    })?;
    Ok(Json(
        files
            .into_iter()
            .map(|(name, size_bytes)| ArtifactResponse {
                mime_type: workspace::mime_type(&name).into(),
                download_url: format!(
                    "/api/v1/tasks/{task_id}/artifacts/{}",
                    encode_artifact_path(&name)
                ),
                name,
                size_bytes,
            })
            .collect(),
    ))
}

async fn download_artifact(
    State(state): State<AppState>,
    Path((task_id, filename)): Path<(Uuid, String)>,
) -> Result<Response, ApiError> {
    check_task_exists(&state.pool, task_id).await?;
    let filename = filename.strip_prefix('/').unwrap_or(&filename);
    let path = workspace::resolve_file(task_id, filename, false)
        .map_err(|_| ApiError::not_found("artifact not found"))?;
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|_| ApiError::not_found("artifact not found"))?;
    let size = file
        .metadata()
        .await
        .map_err(|_| ApiError::not_found("artifact not found"))?
        .len();
    let chunks = stream::try_unfold(file, |mut file| async move {
        let mut buffer = vec![0u8; 64 * 1024];
        let count = file.read(&mut buffer).await?;
        if count == 0 {
            Ok::<_, std::io::Error>(None)
        } else {
            buffer.truncate(count);
            Ok(Some((buffer, file)))
        }
    });
    let mut response = Response::new(Body::from_stream(chunks));
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(workspace::mime_type(filename)),
    );
    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&size.to_string()).expect("file length is a valid header value"),
    );
    Ok(response)
}
