use super::*;

#[derive(Deserialize)]
pub(super) struct Options {
    memory_enabled: bool,
    supervisor: bool,
    #[serde(default)]
    forget: bool,
}

pub(super) async fn options(
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(o): Json<Options>,
) -> ApiResult<Agent> {
    let agent = sqlx::query_as(
        "UPDATE agents SET memory_enabled=$2,supervisor=$3,
        memory_since=CASE WHEN $4 THEN clock_timestamp() ELSE memory_since END
        WHERE id=$1 AND (NOT $3 OR next_agent_id IS NULL) RETURNING *",
    )
    .bind(id)
    .bind(o.memory_enabled)
    .bind(o.supervisor)
    .bind(o.forget)
    .fetch_optional(&s.pool)
    .await?
    .ok_or_else(|| {
        ApiError::conflict("Putuskan sambungan keluar sebelum mengaktifkan supervisor")
    })?;
    Ok(Json(agent))
}

#[derive(Deserialize)]
pub(super) struct Document {
    title: String,
    body: String,
}

pub(super) async fn docs(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Vec<Value>> {
    Ok(Json(sqlx::query_scalar("SELECT jsonb_build_object('id',id,'title',title,'size',char_length(body)) FROM knowledge_docs WHERE division_id=$1 ORDER BY created_at DESC")
        .bind(id).fetch_all(&s.pool).await?))
}
pub(super) async fn add(
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(doc): Json<Document>,
) -> ApiResult<Value> {
    if doc.title.trim().is_empty()
        || doc.body.trim().is_empty()
        || doc.body.contains('\0')
        || doc.title.contains('\0')
        || doc.title.chars().count() > 160
        || doc.body.chars().count() > 50000
    {
        return Err(ApiError::bad(
            "Judul dan teks wajib diisi. Maksimal 160 karakter judul dan 50.000 karakter teks.",
        ));
    }
    let doc_id: Uuid = sqlx::query_scalar(
        "INSERT INTO knowledge_docs(division_id,title,body) VALUES($1,$2,$3) RETURNING id",
    )
    .bind(id)
    .bind(doc.title.trim())
    .bind(doc.body.trim())
    .fetch_one(&s.pool)
    .await?;
    Ok(Json(json!({"id":doc_id})))
}
pub(super) async fn remove(
    State(s): State<AppState>,
    Path((division, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Value> {
    sqlx::query("DELETE FROM knowledge_docs WHERE id=$1 AND division_id=$2 RETURNING id")
        .bind(id)
        .bind(division)
        .fetch_one(&s.pool)
        .await?;
    Ok(Json(json!({"ok":true})))
}

pub(super) async fn dispatch(
    db: &mut sqlx::PgConnection,
    task: &Task,
    plan: &Value,
) -> Result<(), ApiError> {
    let invalid = || ApiError::conflict("Rencana tidak valid atau agen berubah. Minta revisi.");
    let jobs = plan
        .as_array()
        .filter(|v| (1..=5).contains(&v.len()))
        .ok_or_else(invalid)?;
    let enabled: bool = sqlx::query_scalar(
        "SELECT supervisor AND is_active FROM agents WHERE id=$1 AND division_id=$2 FOR SHARE",
    )
    .bind(task.agent_id)
    .bind(task.division_id)
    .fetch_one(&mut *db)
    .await?;
    if !enabled || task.parent_task_id.is_some() {
        return Err(invalid());
    }
    let mut seen = std::collections::HashSet::new();
    for job in jobs {
        let id: Uuid = serde_json::from_value(job["agent_id"].clone()).map_err(|_| invalid())?;
        let instruction = job["instruction"]
            .as_str()
            .filter(|s| !s.trim().is_empty() && s.len() <= 4000)
            .ok_or_else(invalid)?;
        if !seen.insert(id) || id == task.agent_id {
            return Err(invalid());
        }
        let found=sqlx::query("SELECT id FROM agents WHERE id=$1 AND division_id=$2 AND is_active AND NOT supervisor AND name=$3 FOR SHARE")
            .bind(id).bind(task.division_id).bind(job["name"].as_str().ok_or_else(invalid)?).fetch_optional(&mut *db).await?;
        if found.is_none() {
            return Err(invalid());
        }
        sqlx::query("INSERT INTO tasks(division_id,agent_id,parent_task_id,instruction) VALUES($1,$2,$3,$4)")
            .bind(task.division_id).bind(id).bind(task.id).bind(instruction).execute(&mut *db).await?;
    }
    Ok(())
}
