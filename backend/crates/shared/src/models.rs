use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Division {
    pub id: Uuid,
    pub name: String,
    pub monthly_budget_usd: f64,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, FromRow)]
pub struct LlmProviderConfig {
    pub id: Uuid,
    pub name: String,
    pub adapter_type: String,
    pub base_url: String,
    pub api_key_env_var: Option<String>,
    pub api_key: Option<String>,
    pub model_name: String,
    pub input_cost_per_1m: f64,
    pub output_cost_per_1m: f64,
    pub is_flat_rate: bool,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Serialize)]
pub struct ProviderResponse {
    pub id: Uuid,
    pub name: String,
    pub adapter_type: String,
    pub base_url: String,
    pub api_key_env_var: Option<String>,
    pub model_name: String,
    pub input_cost_per_1m: f64,
    pub output_cost_per_1m: f64,
    pub is_flat_rate: bool,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub has_api_key: bool,
    pub api_key_masked: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Agent {
    pub memory_enabled: bool,
    pub supervisor: bool,
    pub id: Uuid,
    pub division_id: Uuid,
    pub name: String,
    pub role: String,
    pub system_prompt: String,
    pub primary_provider_id: Uuid,
    pub fallback_provider_id: Option<Uuid>,
    pub next_agent_id: Option<Uuid>,
    pub allowed_tools: Value,
    pub schedule_cron: Option<String>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Task {
    pub id: Uuid,
    pub division_id: Uuid,
    pub agent_id: Uuid,
    pub parent_task_id: Option<Uuid>,
    pub instruction: String,
    pub input_payload: Value,
    pub output_result: Option<Value>,
    pub feedback: Option<String>,
    pub status: String,
    #[serde(skip_serializing)]
    pub worker_id: Option<String>,
    #[serde(skip_serializing)]
    pub claim_token: Option<Uuid>,
    #[serde(skip_serializing)]
    pub lease_expires_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing)]
    pub heartbeat_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing)]
    pub attempt_count: i32,
    pub approved_proposal_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct ActionProposal {
    pub id: Uuid,
    pub task_id: Uuid,
    pub proposal_version: i32,
    pub tool_name: String,
    pub arguments_snapshot: Value,
    pub artifact_refs: Value,
    pub target_label: String,
    pub summary: String,
    pub status: String,
    pub decided_by: Option<Uuid>,
    pub decided_at: Option<DateTime<Utc>>,
    pub decision_feedback: Option<String>,
    #[serde(skip_serializing)]
    pub execution_claim_token: Option<Uuid>,
    pub execution_started_at: Option<DateTime<Utc>>,
    pub execution_completed_at: Option<DateTime<Utc>>,
    pub execution_result: Option<Value>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingActionSummary {
    pub proposal_id: Uuid,
    pub version: i32,
    pub tool: String,
    pub target_label: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct TaskLog {
    pub id: Uuid,
    pub task_id: Uuid,
    pub level: String,
    pub message: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct ApiUsage {
    pub id: Uuid,
    pub division_id: Uuid,
    pub agent_id: Uuid,
    pub task_id: Option<Uuid>,
    pub provider_id: Uuid,
    pub input_tokens: i32,
    pub output_tokens: i32,
    pub estimated_cost_usd: f64,
    pub latency_ms: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateProvider {
    pub name: String,
    pub adapter_type: String,
    pub base_url: String,
    pub api_key_env_var: Option<String>,
    pub api_key: Option<String>,
    pub model_name: String,
    #[serde(default)]
    pub input_cost_per_1m: f64,
    #[serde(default)]
    pub output_cost_per_1m: f64,
    #[serde(default)]
    pub is_flat_rate: bool,
    #[serde(default = "default_true")]
    pub is_active: bool,
}

#[derive(Deserialize)]
pub struct PatchProvider {
    pub name: Option<String>,
    pub adapter_type: Option<String>,
    pub base_url: Option<String>,
    pub api_key_env_var: Option<Option<String>>,
    pub api_key: Option<Option<String>>,
    pub model_name: Option<String>,
    pub input_cost_per_1m: Option<f64>,
    pub output_cost_per_1m: Option<f64>,
    pub is_flat_rate: Option<bool>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct CreateDivision {
    pub name: String,
    #[serde(default)]
    pub monthly_budget_usd: f64,
    #[serde(default = "default_true")]
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateAgent {
    pub division_id: Uuid,
    pub name: String,
    pub role: String,
    pub system_prompt: String,
    pub primary_provider_id: Uuid,
    pub fallback_provider_id: Option<Uuid>,
    pub next_agent_id: Option<Uuid>,
    #[serde(default = "empty_array")]
    pub allowed_tools: Value,
    pub schedule_cron: Option<String>,
    #[serde(default = "default_true")]
    pub is_active: bool,
}

#[derive(Debug, Default, Deserialize)]
pub struct PatchAgent {
    pub name: Option<String>,
    pub role: Option<String>,
    pub system_prompt: Option<String>,
    pub primary_provider_id: Option<Uuid>,
    pub fallback_provider_id: Option<Option<Uuid>>,
    #[serde(default, deserialize_with = "nullable_agent")]
    pub next_agent_id: Option<Option<Uuid>>,
    pub allowed_tools: Option<Value>,
    pub schedule_cron: Option<Option<String>>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct TestLlmRequest {
    pub provider_id: Uuid,
    pub system_prompt: String,
    pub prompt: String,
}

#[derive(Debug, Serialize)]
pub struct TestLlmResponse {
    pub content: String,
    pub input_tokens: i32,
    pub output_tokens: i32,
    pub estimated_cost_usd: f64,
    pub latency_ms: i32,
}

#[derive(Debug, Serialize)]
pub struct DivisionResponse {
    #[serde(flatten)]
    pub division: Division,
    pub pending_approvals_count: i64,
}

#[derive(Debug, Deserialize)]
pub struct CommandRequest {
    pub agent_id: Uuid,
    pub instruction: String,
    #[serde(default = "empty_object")]
    pub input_payload: Value,
}

#[derive(Debug, Deserialize)]
pub struct TaskActionRequest {
    pub action: String,
    pub feedback: Option<String>,
    #[serde(default)]
    pub proposal_id: Option<Uuid>,
}

#[derive(Debug, Serialize)]
pub struct MessageLog {
    pub level: String,
    pub message: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct DivisionMessage {
    pub task_id: Uuid,
    pub agent_id: Uuid,
    pub agent_name: String,
    pub instruction: String,
    pub output_result: Option<Value>,
    pub feedback: Option<String>,
    pub status: String,
    pub logs: Vec<MessageLog>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct UsageByDivision {
    pub division_id: Uuid,
    pub division_name: String,
    pub cost_usd: f64,
    pub budget_usd: f64,
}

#[derive(Debug, Serialize)]
pub struct UsageSummary {
    pub today_cost_usd: f64,
    pub month_cost_usd: f64,
    pub total_tokens: i64,
    pub by_division: Vec<UsageByDivision>,
}

fn default_true() -> bool {
    true
}
fn empty_array() -> Value {
    Value::Array(vec![])
}
fn empty_object() -> Value {
    Value::Object(serde_json::Map::new())
}

fn nullable_agent<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<Uuid>>, D::Error> {
    Option::<Uuid>::deserialize(d).map(Some)
}

/// Remove only NUL bytes that PostgreSQL UTF-8 text columns reject while preserving all valid Unicode,
/// including Indonesian diacritics, Arabic script, emoji, and newlines.
pub fn sanitize_pg_text(input: &str) -> String {
    if !input.contains('\0') {
        return input.to_owned();
    }
    input.chars().filter(|&ch| ch != '\0').collect()
}

/// Truncate safely on Unicode scalar value boundaries without dropping valid multibyte characters.
pub fn truncate_utf8_chars(input: &str, max_chars: usize) -> String {
    let sanitized = sanitize_pg_text(input);
    let mut chars = sanitized.chars();
    let prefix: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{prefix}…")
    } else {
        prefix
    }
}

/// Recursively sort JSON object keys for semantic comparison.
pub fn canonicalize_json(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(canonicalize_json).collect()),
        Value::Object(map) => {
            let mut entries: Vec<_> = map.iter().collect();
            entries.sort_by(|a, b| a.0.cmp(b.0));
            let mut out = serde_json::Map::new();
            for (k, v) in entries {
                out.insert(k.clone(), canonicalize_json(v));
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}
