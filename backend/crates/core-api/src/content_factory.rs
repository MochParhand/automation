use super::{auth::SessionInfo, extract_idempotency_key, ApiError, ApiResult, AppState};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
    Extension, Json, Router,
};
use serde_json::Value;
use shared::content_factory::{ContentPolicy, ContentRequest, Platform};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        .route("/content/policy", get(module_policy))
        .route("/content/projects", post(create))
        .route("/content/projects/:id", get(project))
        .route("/content/projects/:id/cancel", post(cancel))
        .route("/content/projects/:id/retry", post(retry))
}

async fn module_policy() -> Json<ContentPolicy> {
    Json(ContentPolicy::from_env())
}

async fn create(
    State(state): State<AppState>,
    Extension(session): Extension<SessionInfo>,
    headers: HeaderMap,
    Json(mut body): Json<ContentRequest>,
) -> ApiResult<Value> {
    if !ContentPolicy::from_env().mock_workflow() {
        return Err(ApiError::with_code(
            StatusCode::SERVICE_UNAVAILABLE,
            "CONTENT_POLICY",
            "Workflow ini memakai mode mock, dry run, persetujuan wajib, dan publikasi otomatis nonaktif",
        ));
    }
    body.validate().map_err(ApiError::bad)?;
    let key = extract_idempotency_key(&headers)?
        .ok_or_else(|| ApiError::bad("Idempotency-Key UUID v4 diperlukan"))?;
    let payload =
        serde_json::to_value(&body).map_err(|_| ApiError::bad("Konfigurasi proyek tidak valid"))?;
    let mut tx = state.pool.begin().await?;
    // Check replay first, including projects accepted before the operator disables an agent.
    if let Some(id) = replay(&mut tx, body.division_id, key, &payload).await? {
        tx.commit().await?;
        return Ok(Json(load(&state.pool, id).await?));
    }
    let usable: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM agents a JOIN divisions d ON a.division_id=d.id
         WHERE a.id=$1 AND d.id=$2 AND a.is_active AND d.is_active AND budget_available(d.id))",
    )
    .bind(body.agent_id)
    .bind(body.division_id)
    .fetch_one(&mut *tx)
    .await?;
    if !usable {
        return Err(ApiError::bad(
            "Agen atau divisi tidak aktif, tidak sesuai, atau anggarannya habis",
        ));
    }
    let owner = session.user.id;
    if let Some(account) = body.drive_account_id {
        verify_destination(&mut tx, owner, account, "google_drive", None).await?;
    }
    for target in &body.targets {
        if let Some(account) = target.account_id {
            if !matches!(target.platform, Platform::YouTube) {
                return Err(ApiError::bad("Platform ini hanya memakai tujuan simulasi"));
            }
            verify_destination(
                &mut tx,
                owner,
                account,
                "youtube",
                target.channel_id.as_deref(),
            )
            .await?;
        }
    }
    let inserted: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO content_projects (division_id,agent_id,created_by,idempotency_key,request,publish_at,budget_microusd)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (division_id,idempotency_key) DO NOTHING RETURNING id",
    )
    .bind(body.division_id)
    .bind(body.agent_id)
    .bind(owner)
    .bind(key)
    .bind(&payload)
    .bind(body.schedule())
    .bind(body.budget_microusd)
    .fetch_optional(&mut *tx)
    .await?;
    let id = match inserted {
        Some(id) => {
            sqlx::query("SELECT content_enqueue_stage($1,1::SMALLINT,NULL)")
                .bind(id)
                .execute(&mut *tx)
                .await?;
            id
        }
        None => replay(&mut tx, body.division_id, key, &payload)
            .await?
            .ok_or_else(|| ApiError::conflict("Proyek berubah selama pengiriman"))?,
    };
    tx.commit().await?;
    Ok(Json(load(&state.pool, id).await?))
}

async fn replay(
    tx: &mut PgConnection,
    division: Uuid,
    key: Uuid,
    payload: &Value,
) -> Result<Option<Uuid>, ApiError> {
    let existing: Option<(Uuid, bool)> = sqlx::query_as(
        "SELECT id, request = $3 FROM content_projects WHERE division_id=$1 AND idempotency_key=$2",
    )
    .bind(division)
    .bind(key)
    .bind(payload)
    .fetch_optional(tx)
    .await?;
    match existing {
        Some((id, true)) => Ok(Some(id)),
        Some((_, false)) => Err(ApiError::with_code(
            StatusCode::CONFLICT,
            "IDEMPOTENCY_CONFLICT",
            "Kunci proyek sudah dipakai untuk isi berbeda",
        )),
        None => Ok(None),
    }
}

async fn verify_destination(
    tx: &mut PgConnection,
    owner: Uuid,
    account: Uuid,
    provider: &str,
    channel: Option<&str>,
) -> Result<(), ApiError> {
    let valid: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM content_connected_accounts a WHERE a.id=$1 AND a.owner_id=$2
         AND a.provider=$3 AND a.status='connected'
         AND ($4::TEXT IS NULL OR a.destinations @> jsonb_build_array(jsonb_build_object('id',$4))))",
    )
    .bind(account).bind(owner).bind(provider).bind(channel)
    .fetch_one(tx)
    .await?;
    if !valid {
        return Err(ApiError::bad("Akun atau channel tujuan tidak tersedia"));
    }
    Ok(())
}

async fn project(State(state): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    Ok(Json(load(&state.pool, id).await?))
}

async fn load(pool: &PgPool, id: Uuid) -> Result<Value, ApiError> {
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object(
          'id',p.id,'division_id',p.division_id,'request',p.request,'publish_at',p.publish_at,
          'created_at',p.created_at,'cancelled_at',p.cancelled_at,
          'status',CASE WHEN p.cancelled_at IS NOT NULL THEN 'cancelled'
              WHEN s.ordinal=11 AND t.status='approved' THEN 'completed' ELSE t.status END,
          'stage',s.stage,'stage_count',11,'completed_stages',(
              SELECT count(*) FROM content_steps cs JOIN tasks ct ON ct.id=cs.task_id
              WHERE cs.project_id=p.id AND ct.status='approved'),
          'simulated_cost_microusd',(
              SELECT sum(cs.simulated_cost_microusd) FROM content_steps cs WHERE cs.project_id=p.id),
          'steps',(SELECT jsonb_agg(jsonb_build_object('stage',cs.stage,'ordinal',cs.ordinal,
              'task_id',ct.id,'status',ct.status,'attempts',ct.attempt_count,'output',ct.output_result,
              'run_after',cs.run_after,'updated_at',ct.updated_at,'simulated_cost_microusd',cs.simulated_cost_microusd,
              'logs',(SELECT COALESCE(jsonb_agg(jsonb_build_object('level',tl.level,'message',tl.message,
                    'created_at',tl.created_at) ORDER BY tl.created_at,tl.id),'[]'::jsonb)
                    FROM task_logs tl WHERE tl.task_id=ct.id)) ORDER BY cs.ordinal)
              FROM content_steps cs JOIN tasks ct ON ct.id=cs.task_id WHERE cs.project_id=p.id),
          'deliveries',(SELECT COALESCE(jsonb_agg(jsonb_build_object('platform',d.platform,
              'destination',d.destination,'mock',d.mock,'status',d.status,'bytes_committed',d.bytes_committed,
              'external_id',d.external_id,'url',d.external_url,'metadata',d.metadata)
              ORDER BY d.platform,d.destination),'[]'::jsonb) FROM content_deliveries d WHERE d.project_id=p.id))
        FROM content_projects p JOIN LATERAL (
            SELECT * FROM content_steps WHERE project_id=p.id ORDER BY ordinal DESC LIMIT 1
        ) s ON true JOIN tasks t ON t.id=s.task_id WHERE p.id=$1",
    ).bind(id).fetch_one(pool).await?)
}

async fn current_task(
    tx: &mut PgConnection,
    project: Uuid,
) -> Result<(Uuid, String, Option<Value>), ApiError> {
    Ok(sqlx::query_as(
        "SELECT t.id,t.status,t.output_result FROM content_steps s JOIN tasks t ON t.id=s.task_id
         WHERE s.project_id=$1 ORDER BY s.ordinal DESC LIMIT 1 FOR UPDATE OF t",
    )
    .bind(project)
    .fetch_one(tx)
    .await?)
}

async fn cancel(State(state): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    let mut tx = state.pool.begin().await?;
    let (task, status, _) = current_task(&mut tx, id).await?;
    if status == "approved" || status == "rejected" {
        return Err(ApiError::conflict("Proyek sudah selesai atau ditolak"));
    }
    sqlx::query("UPDATE action_proposals SET status='superseded' WHERE task_id=$1 AND status IN ('pending','approved')")
        .bind(task).execute(&mut *tx).await?;
    sqlx::query("UPDATE content_projects SET cancelled_at=now() WHERE id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE tasks SET status='rejected', approved_proposal_id=NULL,claim_token=NULL,
        heartbeat_at=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1",
    )
    .bind(task)
    .execute(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO task_logs(task_id,level,message) VALUES ($1,'info','Proyek dibatalkan oleh operator')")
        .bind(task).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(load(&state.pool, id).await?))
}

async fn retry(State(state): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Value> {
    let mut tx = state.pool.begin().await?;
    let (task, status, output) = current_task(&mut tx, id).await?;
    if status != "failed"
        || output
            .as_ref()
            .is_some_and(|result| result["reconcile_required"] == true)
    {
        return Err(ApiError::conflict(
            "Tahap tidak dapat dicoba ulang secara aman",
        ));
    }
    sqlx::query(
        "UPDATE content_steps s SET retry_floor=t.attempt_count,run_after=now()
        FROM tasks t WHERE s.task_id=t.id AND t.id=$1",
    )
    .bind(task)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE tasks SET status='queued',output_result=NULL,approved_proposal_id=NULL,updated_at=now()
        WHERE id=$1").bind(task).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO task_logs(task_id,level,message) VALUES ($1,'info','Tahap diantrekan ulang oleh operator')")
        .bind(task).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(load(&state.pool, id).await?))
}
