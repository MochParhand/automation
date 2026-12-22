use super::*;

#[derive(Deserialize)]
pub(super) struct Limit {
    monthly_budget_usd: f64,
}

pub(super) async fn budget(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(limit): Json<Limit>,
) -> ApiResult<Division> {
    let amount = limit.monthly_budget_usd;
    if !amount.is_finite() || amount < 0.0 {
        return Err(ApiError::bad("Anggaran tidak valid"));
    }
    let row = sqlx::query_as("UPDATE divisions SET monthly_budget_usd=$2 WHERE id=$1 RETURNING *")
        .bind(id)
        .bind(amount)
        .fetch_one(&state.pool)
        .await?;
    Ok(Json(row))
}

pub(super) async fn check_budget<'a>(
    db: impl sqlx::Executor<'a, Database = sqlx::Postgres>,
    id: Uuid,
) -> Result<(), ApiError> {
    let available: bool = sqlx::query_scalar("SELECT budget_available($1)")
        .bind(id)
        .fetch_one(db)
        .await?;
    if !available {
        return Err(ApiError::with_code(
            StatusCode::CONFLICT,
            "BUDGET_EXCEEDED",
            "Anggaran bulanan divisi habis. Hubungi Admin.",
        ));
    }
    Ok(())
}

pub(super) async fn log(pool: &PgPool, actor: &str, action: &str, target: &str, status: u16) {
    if let Err(err) =
        sqlx::query("INSERT INTO activity_events(actor,action,target,status) VALUES ($1,$2,$3,$4)")
            .bind(actor)
            .bind(action)
            .bind(target)
            .bind(i32::from(status))
            .execute(pool)
            .await
    {
        tracing::error!(%err,"Failed to log activity");
    }
}

#[derive(Deserialize)]
pub(super) struct Cursor {
    before: Option<i64>,
}

pub(super) async fn activity(
    State(state): State<AppState>,
    Query(cursor): Query<Cursor>,
) -> ApiResult<Vec<Value>> {
    let events = sqlx::query_scalar(
        "SELECT to_jsonb(e) FROM activity_events e WHERE id < $1 ORDER BY id DESC LIMIT 50",
    )
    .bind(cursor.before.unwrap_or(i64::MAX))
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(events))
}
