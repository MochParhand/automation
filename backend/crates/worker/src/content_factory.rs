mod media;

use crate::{ensure_claim_active, ensure_claim_active_tx, StaleClaimError};
use anyhow::{ensure, Context};
use serde_json::{json, Value};
use shared::{
    content_factory::{ContentPolicy, ContentRequest, DRIVE_FOLDERS},
    models::{ActionProposal, Task},
};
use sqlx::{types::Json, FromRow, PgConnection, PgPool};
use std::{sync::atomic::AtomicBool, time::Duration};
use uuid::Uuid;

const MAX_CLAIMS: i32 = 3;
const STAGE_TIMEOUT: Duration = Duration::from_secs(40);

#[derive(FromRow)]
pub(super) struct Step {
    project_id: Uuid,
    ordinal: i16,
    stage: String,
    retry_floor: i32,
    request: Json<ContentRequest>,
    budget_microusd: Option<i64>,
}

pub(super) async fn lookup(pool: &PgPool, id: Uuid) -> Result<Option<Step>, sqlx::Error> {
    sqlx::query_as("SELECT s.project_id,s.ordinal,s.stage,s.retry_floor,p.request,p.budget_microusd
                    FROM content_steps s JOIN content_projects p ON p.id=s.project_id WHERE s.task_id=$1")
        .bind(id).fetch_optional(pool).await
}

pub(super) async fn run(
    pool: &PgPool,
    task: &Task,
    claim: Uuid,
    lost: &AtomicBool,
    step: Step,
) -> anyhow::Result<()> {
    ensure_claim_active(pool, task.id, claim, lost).await?;
    if !ContentPolicy::from_env().mock_workflow() {
        return failed(pool, task.id, claim, "CONTENT_POLICY").await;
    }
    if task.attempt_count - step.retry_floor > MAX_CLAIMS {
        return failed(pool, task.id, claim, "RETRY_LIMIT").await;
    }
    let active: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM agents WHERE id=$1 AND division_id=$2 AND is_active)",
    )
    .bind(task.agent_id)
    .bind(task.division_id)
    .fetch_one(pool)
    .await?;
    if !active {
        return failed(pool, task.id, claim, "INACTIVE_AGENT").await;
    }
    let cost = estimated_cost(step.ordinal);
    let spent: i64 = sqlx::query_scalar(
        "SELECT COALESCE(sum(simulated_cost_microusd),0)::BIGINT FROM content_steps WHERE project_id=$1",
    ).bind(step.project_id).fetch_one(pool).await?;
    if step
        .budget_microusd
        .is_some_and(|budget| spent.saturating_add(cost) > budget)
    {
        return failed(pool, task.id, claim, "BUDGET_LIMIT").await;
    }
    let previous: Value = sqlx::query_scalar(
        "SELECT COALESCE(jsonb_object_agg(s.stage,t.output_result),'{}') FROM content_steps s
         JOIN tasks t ON t.id=s.task_id WHERE s.project_id=$1 AND s.ordinal<$2 AND t.status='approved'",
    ).bind(step.project_id).bind(step.ordinal).fetch_one(pool).await?;
    if step.ordinal >= 10 {
        if previous["quality_control"]["quality"]["passed"] != true {
            return failed(pool, task.id, claim, "QC_REQUIRED").await;
        }
        if media::verified(&previous["video_editor"]["data"]["artifact"])
            .await
            .is_err()
        {
            return failed(pool, task.id, claim, "ARTIFACT_CHANGED").await;
        }
        if let Some(proposal_id) = task.approved_proposal_id {
            return deliver_mock(pool, task, claim, &step, proposal_id, &previous).await;
        }
        return propose(pool, task, claim, &step, &previous).await;
    }
    let output = match tokio::time::timeout(STAGE_TIMEOUT, do_stage(task, claim, &step, &previous))
        .await
    {
        Ok(Ok(output)) => output,
        Ok(Err(error)) => {
            // The stage only reads or writes local media, so an incomplete attempt is safe to retry.
            tracing::warn!(task_id=%task.id, stage=%step.stage, error=%error, "content mock stage failed");
            return retry_or_fail(pool, task, claim, &step, "CONTENT_STAGE_FAILED").await;
        }
        Err(_) => return retry_or_fail(pool, task, claim, &step, "CONTENT_TIMEOUT").await,
    };
    let mut tx = pool.begin().await?;
    ensure_claim_active_tx(&mut tx, task.id, claim).await?;
    complete(&mut tx, task.id, claim, cost, &output).await?;
    tx.commit().await?;
    Ok(())
}

fn estimated_cost(ordinal: i16) -> i64 {
    match ordinal {
        1..=6 => 1000,
        _ => 0,
    }
}

async fn do_stage(task: &Task, claim: Uuid, step: &Step, prior: &Value) -> anyhow::Result<Value> {
    let topic = &step.request.topic;
    let data = match step.stage.as_str() {
        "research" => {
            json!({"topic":topic,"sources":[{"title":"Sumber sintetis","url":"https://example.invalid/research","simulated":true}],
            "findings":[format!("Sudut uji: {topic}")]})
        }
        "content_planner" => {
            json!({"topic":topic,"objective":"Kenalkan satu gagasan utama","audience":"Pemirsa video pendek",
            "beats":["Pembuka","Isi","Penutup"],"source_count":prior["research"]["data"]["sources"].as_array().map_or(0, Vec::len)})
        }
        "script_writer" => json!({"title":step.request.title.as_deref().unwrap_or(topic),
            "script":[{"section":"hook","text":format!("Apa yang perlu diketahui tentang {topic}?")},
                      {"section":"body","text":"Berikut ringkasan dari alur pengujian."},
                      {"section":"closing","text":"Simpan temuan yang relevan."}],
            "objective":prior["content_planner"]["data"]["objective"]}),
        "storyboard" => json!({"aspect_ratio":"9:16","duration_seconds":2,
            "scenes":[{"start":0,"end":1,"visual":"Pembuka biru","script_index":0},
                      {"start":1,"end":2,"visual":"Isi dan penutup","script_index":1}]}),
        "visual_assets" => json!({"assets":[{"kind":"synthetic_color","color":"0x234570",
            "attribution":"Fixture lokal","license":"synthetic"}],"storyboard":prior["storyboard"]["data"]["aspect_ratio"]}),
        "voice_over" => media::voice_over(task.id, claim).await?,
        "content_assembly" => json!({"timeline":prior["storyboard"]["data"]["scenes"],
            "visual":prior["visual_assets"]["data"]["assets"][0],
            "audio":prior["voice_over"]["data"]["artifact"]}),
        "video_editor" => {
            media::render(task.id, claim, &prior["content_assembly"]["data"]["audio"]).await?
        }
        "quality_control" => {
            let quality = media::quality(&prior["video_editor"]["data"]["artifact"]).await?;
            return Ok(
                json!({"content":"Pemeriksaan media sintetis lulus", "mock":true, "quality":quality}),
            );
        }
        _ => anyhow::bail!("Tahap konten tidak dikenal"),
    };
    Ok(json!({"content":format!("Tahap {} selesai",step.stage),"mock":true,"data":data}))
}

async fn complete(
    tx: &mut PgConnection,
    id: Uuid,
    claim: Uuid,
    cost: i64,
    output: &Value,
) -> anyhow::Result<()> {
    sqlx::query("UPDATE content_steps SET simulated_cost_microusd=$2 WHERE task_id=$1")
        .bind(id)
        .bind(cost)
        .execute(&mut *tx)
        .await?;
    let result = sqlx::query("UPDATE tasks SET status='approved',output_result=$3,approved_proposal_id=NULL,
        claim_token=NULL,heartbeat_at=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1 AND claim_token=$2")
        .bind(id).bind(claim).bind(output).execute(&mut *tx).await?;
    if result.rows_affected() != 1 {
        return Err(StaleClaimError.into());
    }
    log(tx, id, "info", "Tahap selesai dan hasil disimpan").await
}

async fn failed(pool: &PgPool, id: Uuid, claim: Uuid, code: &str) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    ensure_claim_active_tx(&mut tx, id, claim).await?;
    sqlx::query(
        "UPDATE tasks SET status='failed',output_result=$2,approved_proposal_id=NULL,
        claim_token=NULL,heartbeat_at=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .bind(json!({"content":"Tahap terhenti","code":code}))
    .execute(&mut *tx)
    .await?;
    log(&mut tx, id, "error", code).await?;
    tx.commit().await?;
    Ok(())
}

async fn retry_or_fail(
    pool: &PgPool,
    task: &Task,
    claim: Uuid,
    step: &Step,
    code: &str,
) -> anyhow::Result<()> {
    let attempt = task.attempt_count - step.retry_floor;
    if attempt >= MAX_CLAIMS {
        return failed(pool, task.id, claim, code).await;
    }
    let mut tx = pool.begin().await?;
    ensure_claim_active_tx(&mut tx, task.id, claim).await?;
    let delay: f64 = if attempt <= 1 { 3.0 } else { 10.0 };
    sqlx::query(
        "UPDATE content_steps SET run_after=now()+make_interval(secs=>$2) WHERE task_id=$1",
    )
    .bind(task.id)
    .bind(delay)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE tasks SET status='queued',claim_token=NULL,heartbeat_at=NULL,lease_expires_at=NULL,
        updated_at=now() WHERE id=$1",
    )
    .bind(task.id)
    .execute(&mut *tx)
    .await?;
    log(
        &mut tx,
        task.id,
        "warn",
        &format!("{code}: percobaan dijadwalkan ulang"),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

async fn log(tx: &mut PgConnection, id: Uuid, level: &str, message: &str) -> anyhow::Result<()> {
    sqlx::query("INSERT INTO task_logs(task_id,level,message) VALUES ($1,$2,$3)")
        .bind(id)
        .bind(level)
        .bind(message)
        .execute(tx)
        .await?;
    Ok(())
}

fn action_plan(step: &Step, prior: &Value) -> Value {
    let request = &step.request;
    let artifact = prior["video_editor"]["data"]["artifact"].clone();
    if step.ordinal == 10 {
        return json!({"project_id":step.project_id,"kind":"drive","root_id":request.drive_folder_id,
            "account_id":request.drive_account_id,"folders":DRIVE_FOLDERS,"artifact":artifact});
    }
    json!({"project_id":step.project_id,"kind":"publish","targets":request.targets,"artifact":artifact,
        "title":request.title.as_deref().unwrap_or(&request.topic),"description":request.description,
        "caption":request.caption,"hashtags":request.hashtags,"thumbnail_asset_id":request.thumbnail_asset_id,
        "publish_at":request.schedule(),"timezone_default":"Asia/Jakarta"})
}

fn action_name(ordinal: i16) -> &'static str {
    if ordinal == 10 {
        "content_drive_mock"
    } else {
        "content_publish_mock"
    }
}

async fn propose(
    pool: &PgPool,
    task: &Task,
    claim: Uuid,
    step: &Step,
    prior: &Value,
) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    ensure_claim_active_tx(&mut tx, task.id, claim).await?;
    let tool = action_name(step.ordinal);
    let (target, summary) = if step.ordinal == 10 {
        (
            "Google Drive simulasi",
            "Buat folder dan simpan render secara simulasi",
        )
    } else {
        (
            "Akun publikasi simulasi",
            "Simulasikan publikasi ke tujuan yang dipilih",
        )
    };
    let plan = action_plan(step, prior);
    let proposal: ActionProposal = sqlx::query_as(
        "INSERT INTO action_proposals(task_id,proposal_version,tool_name,arguments_snapshot,target_label,summary)
        VALUES ($1,(SELECT COALESCE(MAX(proposal_version),0)+1 FROM action_proposals WHERE task_id=$1),$2,$3,$4,$5)
        RETURNING *",
    ).bind(task.id).bind(tool).bind(&plan).bind(target).bind(summary).fetch_one(&mut *tx).await?;
    sqlx::query("UPDATE tasks SET status='waiting_approval',output_result=$2,claim_token=NULL,heartbeat_at=NULL,
        lease_expires_at=NULL,updated_at=now() WHERE id=$1")
        .bind(task.id).bind(json!({"content":summary,"mock":true,"preview":plan,"pending_action":{
            "proposal_id":proposal.id,"version":proposal.proposal_version,"tool":tool,
            "target_label":target,"summary":summary
        }})).execute(&mut *tx).await?;
    log(
        &mut tx,
        task.id,
        "info",
        "Menunggu persetujuan operasi simulasi",
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

async fn deliver_mock(
    pool: &PgPool,
    task: &Task,
    claim: Uuid,
    step: &Step,
    proposal_id: Uuid,
    prior: &Value,
) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    ensure_claim_active_tx(&mut tx, task.id, claim).await?;
    let proposal: ActionProposal =
        sqlx::query_as("SELECT * FROM action_proposals WHERE id=$1 AND task_id=$2 FOR UPDATE")
            .bind(proposal_id)
            .bind(task.id)
            .fetch_one(&mut *tx)
            .await?;
    ensure!(
        proposal.status == "approved"
            && proposal.tool_name == action_name(step.ordinal)
            && proposal.arguments_snapshot == action_plan(step, prior),
        "Snapshot simulasi tidak valid"
    );
    let plan = &proposal.arguments_snapshot;
    let size = plan["artifact"]["size_bytes"]
        .as_i64()
        .filter(|size| *size > 0)
        .context("Render belum tersedia")?;
    let mut records = Vec::new();
    if step.ordinal == 10 {
        let root = plan["root_id"].as_str().unwrap_or("AI Content Factory");
        let folder_tree: Vec<_> = DRIVE_FOLDERS.iter().enumerate().map(|(i, name)| {
            json!({"id":format!("mock-folder-{}-{:02}",step.project_id,i+1),"name":name})
        }).collect();
        records.push(receipt(&mut tx, task.id, proposal_id, step, "google_drive", root, size,
            &json!({"root":root,"folders":folder_tree,"artifact":plan["artifact"],"account_id":plan["account_id"]})).await?);
    } else {
        for target in &step.request.0.targets {
            let destination = format!(
                "{}/{}",
                target
                    .account_id
                    .map_or_else(|| "simulated".to_owned(), |id| id.to_string()),
                target.channel_id.as_deref().unwrap_or("default")
            );
            let metadata = json!({"title":plan["title"],"caption":plan["caption"],"description":plan["description"],
                "hashtags":plan["hashtags"],"thumbnail_asset_id":plan["thumbnail_asset_id"],"publish_at":plan["publish_at"]});
            records.push(
                receipt(
                    &mut tx,
                    task.id,
                    proposal_id,
                    step,
                    target.platform.key(),
                    &destination,
                    size,
                    &metadata,
                )
                .await?,
            );
        }
    }
    let output = json!({"content":"Operasi simulasi selesai","mock":true,"deliveries":records});
    // A simulated delivery and its receipt commit together. No outbound effect exists between these writes.
    sqlx::query(
        "UPDATE action_proposals SET status='executed',execution_claim_token=$2,
        execution_started_at=now(),execution_completed_at=now(),execution_result=$3 WHERE id=$1",
    )
    .bind(proposal_id)
    .bind(claim)
    .bind(&output)
    .execute(&mut *tx)
    .await?;
    complete(&mut tx, task.id, claim, 0, &output).await?;
    tx.commit().await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn receipt(
    tx: &mut PgConnection,
    task: Uuid,
    proposal: Uuid,
    step: &Step,
    platform: &str,
    destination: &str,
    size: i64,
    metadata: &Value,
) -> anyhow::Result<Value> {
    let receipt_id = format!("mock-{}-{}", platform, Uuid::new_v4());
    let url = format!("https://content-factory.invalid/{platform}/{receipt_id}");
    sqlx::query("INSERT INTO content_deliveries(project_id,platform,destination,mock,task_id,proposal_id,
        status,bytes_committed,external_id,external_url,metadata) VALUES ($1,$2,$3,true,$4,$5,'complete',$6,$7,$8,$9)
        ON CONFLICT (project_id,platform,destination,mock) DO NOTHING")
        .bind(step.project_id).bind(platform).bind(destination).bind(task).bind(proposal)
        .bind(size).bind(receipt_id).bind(url).bind(metadata).execute(&mut *tx).await?;
    Ok(sqlx::query_scalar(
        "SELECT jsonb_build_object('platform',platform,'destination',destination,
        'id',external_id,'url',external_url,'status',status,'mock',mock) FROM content_deliveries
        WHERE project_id=$1 AND platform=$2 AND destination=$3 AND mock",
    )
    .bind(step.project_id)
    .bind(platform)
    .bind(destination)
    .fetch_one(tx)
    .await?)
}
