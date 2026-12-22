mod notifications;
mod intelligence;
mod tools;

use anyhow::Context;
use chrono::{DateTime, Timelike, Utc};
use serde_json::{json, Value};
use shared::{
    db, llm,
    models::{Agent, Task},
    workspace,
};
use sqlx::PgPool;
use std::{env, time::Duration};
use tokio_cron_scheduler::{cron_matches, Job, JobScheduler};
use tools::{find_tool, ToolContext};
use uuid::Uuid;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::from_path("../.env").ok();
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "worker=info,shared=info".into()),
        )
        .init();
    let pool = db::connect(&env::var("DATABASE_URL")?).await?;
    shared::secrets::validate_key()?;
    let scheduler_pool = pool.clone();
    let mut scheduler = JobScheduler::new().await.map_err(anyhow::Error::msg)?;
    scheduler
        .add(
            Job::new_async("* * * * * *", move || {
                let pool = scheduler_pool.clone();
                async move {
                    if let Err(error) = enqueue_scheduled(&pool).await {
                        tracing::error!(%error, "cron enqueue failed");
                    }
                }
            })
            .map_err(anyhow::Error::msg)?,
        )
        .await
        .map_err(anyhow::Error::msg)?;
    scheduler.start().await.map_err(anyhow::Error::msg)?;
    enqueue_scheduled(&pool).await?;
    tracing::info!("worker started");
    loop {
        match claim_task(&pool).await {
            Ok(Some(task)) => {
                if let Err(error) = execute_task(&pool, &task).await {
                    tracing::error!(task_id=%task.id, %error, "task failed");
                    match fail_task(&pool, task.id, &error.to_string()).await {
                        Ok(()) => notifications::notify(
                            pool.clone(),
                            task,
                            "failed",
                            "Task execution failed".into(),
                        ),
                        Err(db_error) => {
                            tracing::error!(task_id=%task.id, %db_error, "failed to record task failure")
                        }
                    }
                }
            }
            Ok(None) => tokio::time::sleep(Duration::from_secs(3)).await,
            Err(error) => {
                tracing::error!(%error, "task claim failed");
                tokio::time::sleep(Duration::from_secs(3)).await;
            }
        }
    }
}

async fn claim_task(pool: &PgPool) -> Result<Option<Task>, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let task = sqlx::query_as::<_, Task>("SELECT * FROM tasks WHERE (status='queued' OR (status='running' AND updated_at < now() - interval '10 minutes')) AND budget_available(division_id) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1")
        .fetch_optional(&mut *tx).await?;
    let task = if let Some(task) = task {
        let claimed = sqlx::query_as::<_, Task>(
            "UPDATE tasks SET status='running',updated_at=now() WHERE id=$1 RETURNING *",
        )
        .bind(task.id)
        .fetch_one(&mut *tx)
        .await?;
        sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info','Task claimed by worker')")
            .bind(task.id).execute(&mut *tx).await?;
        Some(claimed)
    } else {
        None
    };
    tx.commit().await?;
    Ok(task)
}

async fn execute_task(pool: &PgPool, task: &Task) -> anyhow::Result<()> {
    let mut agent = sqlx::query_as::<_, Agent>("SELECT * FROM agents WHERE id=$1 AND is_active=true AND division_id=$2")
        .bind(task.agent_id)
        .bind(task.division_id)
        .fetch_one(pool)
        .await
        .context("agent inactive or missing")?;
    let mut prompt = task.instruction.clone();
    if task.input_payload != json!({}) {
        prompt.push_str("\n\nInput payload:\n");
        prompt.push_str(&task.input_payload.to_string());
    }
    if let Some(feedback) = &task.feedback {
        prompt.push_str("\n\nRevision feedback:\n");
        prompt.push_str(feedback);
    }
    let team = intelligence::prepare(pool,task,&mut agent,&mut prompt).await?;
    let reply = run_agent(pool, task, &agent, prompt).await?;
    let mut output = if let Some(team)=team {
        intelligence::plan(&reply,&team)?
    }else{json!({"content":reply})};
    let final_content=output["content"].as_str().unwrap_or_default().to_string();
    let artifacts: Vec<String> = workspace::list_files(task.id)?
        .into_iter()
        .map(|(name, _)| name)
        .collect();
    let mut tx = pool.begin().await?;
    output["artifacts"]=json!(artifacts);
    sqlx::query("UPDATE tasks SET status='waiting_approval',output_result=$2,updated_at=now() WHERE id=$1 AND status='running'")
        .bind(task.id).bind(output).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'info','Task completed; awaiting approval')")
        .bind(task.id).execute(&mut *tx).await?;
    tx.commit().await?;
    notifications::notify(
        pool.clone(),
        task.clone(),
        "waiting_approval",
        final_content,
    );
    Ok(())
}

async fn run_agent(
    pool: &PgPool,
    task: &Task,
    agent: &Agent,
    mut prompt: String,
) -> anyhow::Result<String> {
    let allowed: Vec<String> = agent
        .allowed_tools
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|name| find_tool(name).is_some())
        .map(str::to_owned)
        .collect();
    let mut system = agent.system_prompt.clone();
    if !allowed.is_empty() {
        system.push_str("\n\nAvailable tools (use only when needed):\n");
        for name in &allowed {
            if let Some(tool) = find_tool(name) {
                system.push_str(&format!("- {}: {}\n", tool.name(), tool.description()));
            }
        }
        system.push_str(&format!("This task ID is {}. Workspace tools require this task_id and can only affect its workspace. To call one tool, reply with only JSON: {{\"tool\":\"name\",\"arguments\":{{...}}}}. To call several sequentially, reply with {{\"actions\":[{{\"tool\":\"name\",\"arguments\":{{...}}}}]}}. Otherwise reply with {{\"final\":\"your answer\"}} or plain text. Never call an unlisted tool.", task.id));
    }
    const MAX_TOOL_CALLS: usize = 8;
    let mut used_calls = 0usize;
    let mut retries=0;
    loop {
        let final_only = used_calls >= MAX_TOOL_CALLS;
        let call_system = if final_only {
            format!("{}\n\nTool limit reached. Give the final answer now. Do not call tools or emit tool-call JSON.", agent.system_prompt)
        } else {
            system.clone()
        };
        log_task(pool, task.id, "info", "Calling LLM provider").await?;
        // Serialize the budget check and charge for each division across workers.
        let mut charge = pool.begin().await?;
        sqlx::query("SELECT id FROM divisions WHERE id=$1 FOR NO KEY UPDATE")
            .bind(task.division_id).fetch_one(&mut *charge).await?;
        let available:bool=sqlx::query_scalar("SELECT budget_available($1)")
            .bind(task.division_id).fetch_one(&mut *charge).await?;
        anyhow::ensure!(available,"Anggaran bulanan divisi habis");
        let result = llm::generate_with_fallback(
            pool,
            agent.primary_provider_id,
            agent.fallback_provider_id,
            &call_system,
            &prompt,
        )
        .await;
        let reply=match result {
            Err(ref e) if retries<2 && intelligence::transient(e)=>{
                charge.rollback().await?;
                retries+=1;
                let delay=if retries==1 {3} else {10};
                log_task(pool,task.id,"warn",&format!("Gangguan provider. Coba ulang {retries}/2 dalam {delay} detik.")).await?;
                tokio::time::sleep(Duration::from_secs(delay)).await;
                continue;
            }
            other=>other?,
        };
        retries=0;
        record_usage(&mut charge, task, &reply).await?;
        charge.commit().await?;
        if !final_only && !allowed.is_empty() {
            if let Some(calls) = parse_tool_calls(&reply.content) {
                for (name, mut arguments) in calls.into_iter().take(MAX_TOOL_CALLS - used_calls) {
                    used_calls += 1;
                    log_task(
                        pool,
                        task.id,
                        "info",
                        &format!("Tool {name} called ({used_calls}/{MAX_TOOL_CALLS})"),
                    )
                    .await?;
                    let result = if !allowed.iter().any(|allowed_name| allowed_name == &name) {
                        log_task(
                            pool,
                            task.id,
                            "warn",
                            &format!("Tool {name} is not allowed"),
                        )
                        .await?;
                        json!({"error":"tool not allowed"})
                    } else if arguments.get("task_id").is_some_and(|value| {
                        value.as_str().and_then(|s| Uuid::parse_str(s).ok()) != Some(task.id)
                    }) {
                        log_task(
                            pool,
                            task.id,
                            "warn",
                            &format!("Tool {name} rejected mismatched task_id"),
                        )
                        .await?;
                        json!({"error":"task_id does not match the running task"})
                    } else {
                        arguments
                            .as_object_mut()
                            .expect("validated arguments")
                            .insert("task_id".into(), Value::String(task.id.to_string()));
                        match find_tool(&name)
                            .expect("allowed tool is registered")
                            .execute(&arguments, &ToolContext { task_id: task.id })
                            .await
                        {
                            Ok(output) => {
                                log_task(pool, task.id, "info", &format!("Tool {name} completed"))
                                    .await?;
                                output
                            }
                            Err(error) => {
                                let detail = if ["webhook_post", "web_search", "http_get_summary"]
                                    .contains(&name.as_str())
                                {
                                    "request failed".to_owned()
                                } else {
                                    error.to_string().chars().take(300).collect()
                                };
                                log_task(
                                    pool,
                                    task.id,
                                    "warn",
                                    &format!("Tool {name} failed: {detail}"),
                                )
                                .await?;
                                json!({"error":detail})
                            }
                        }
                    };
                    prompt.push_str(&format!("\n\nTool {name} result:\n{result}\n"));
                }
                prompt.push_str("Use the tool results to answer the original instruction, or request another permitted tool action if needed.");
                continue;
            }
        }
        if agent.supervisor && task.parent_task_id.is_none(){return Ok(reply.content);}
        if let Some(final_text) = parse_final(&reply.content) {
            return Ok(final_text);
        }
        return Ok(reply.content);
    }
}

fn parse_json_response(content: &str) -> Option<Value> {
    let text = content.trim();
    let text = if text.starts_with("```") {
        let start = text.find('\n')? + 1;
        let end = text.rfind("```")?;
        text.get(start..end)?.trim()
    } else {
        text
    };
    serde_json::from_str(text).ok()
}

fn parse_tool_calls(content: &str) -> Option<Vec<(String, Value)>> {
    let value = parse_json_response(content)?;
    let entries: Vec<Value> =
        if let Some(actions) = value.get("actions").or_else(|| value.get("tool_calls")) {
            actions.as_array()?.clone()
        } else {
            vec![value]
        };
    if entries.is_empty() {
        return None;
    }
    entries
        .into_iter()
        .map(|entry| {
            let name = entry
                .get("tool")
                .or_else(|| entry.get("action"))?
                .as_str()?
                .to_owned();
            let arguments = entry
                .get("arguments")
                .or_else(|| entry.get("input"))
                .or_else(|| entry.get("parameters"))?
                .as_object()?
                .clone();
            Some((name, Value::Object(arguments)))
        })
        .collect()
}

fn parse_final(content: &str) -> Option<String> {
    parse_json_response(content)?
        .get("final")?
        .as_str()
        .map(str::to_owned)
}

async fn record_usage(
    pool: &mut sqlx::PgConnection,
    task: &Task,
    reply: &llm::LlmReply,
) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO api_usage (division_id,agent_id,task_id,provider_id,input_tokens,output_tokens,estimated_cost_usd,latency_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(task.division_id).bind(task.agent_id).bind(task.id).bind(reply.provider_id)
        .bind(reply.input_tokens).bind(reply.output_tokens).bind(reply.estimated_cost_usd).bind(reply.latency_ms)
        .execute(pool).await?;
    Ok(())
}

fn sanitize_for_db(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\u{2018}' | '\u{2019}' => out.push('\''),
            '\u{201C}' | '\u{201D}' => out.push('"'),
            '\u{2013}' | '\u{2014}' => out.push('-'),
            '\u{2022}' => out.push('-'),
            '\u{2026}' => out.push_str("..."),
            c if c.is_ascii() || (c as u32 >= 0xA0 && c as u32 <= 0xFF) => out.push(c),
            _ => {}
        }
    }
    out
}

async fn log_task(
    pool: &PgPool,
    task_id: Uuid,
    level: &str,
    message: &str,
) -> Result<(), sqlx::Error> {
    let safe_msg = sanitize_for_db(message);
    sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,$2,$3)")
        .bind(task_id)
        .bind(level)
        .bind(safe_msg)
        .execute(pool)
        .await?;
    Ok(())
}

async fn fail_task(pool: &PgPool, id: Uuid, message: &str) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query(
        "UPDATE tasks SET status='failed',updated_at=now() WHERE id=$1 AND status='running'",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO task_logs (task_id,level,message) VALUES ($1,'error',$2)")
        .bind(id)
        .bind(sanitize_for_db(&message.chars().take(2000).collect::<String>()))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

async fn enqueue_scheduled(pool: &PgPool) -> anyhow::Result<()> {
    let now = Utc::now().with_nanosecond(0).context("invalid timestamp")?;
    let agents = sqlx::query_as::<_, Agent>(
        "SELECT * FROM agents WHERE is_active=true AND schedule_cron IS NOT NULL AND budget_available(division_id)",
    )
    .fetch_all(pool)
    .await?;
    for agent in agents {
        let expression = agent.schedule_cron.as_deref().unwrap_or_default();
        match schedule_matches(expression, now) {
            Ok(true) => {
                let payload = json!({"scheduled_for":now.to_rfc3339()});
                sqlx::query("INSERT INTO tasks (division_id,agent_id,instruction,input_payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING")
                    .bind(agent.division_id).bind(agent.id).bind(format!("Scheduled task for {}", agent.name))
                    .bind(payload).execute(pool).await?;
            }
            Ok(false) => {}
            Err(error) => tracing::warn!(agent_id=%agent.id, %error, "invalid cron expression"),
        }
    }
    Ok(())
}

fn schedule_matches(expression: &str, at: DateTime<Utc>) -> Result<bool, String> {
    if expression.split_whitespace().count() == 5 && at.second() != 0 {
        return Ok(false);
    }
    cron_matches(expression, at)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tools::{Tool, WorkspaceRunCommand, WorkspaceWriteFile};

    #[test]
    fn parses_sequential_action_blocks() {
        let calls = parse_tool_calls(r#"{"actions":[{"tool":"workspace_write_file","arguments":{"path":"a.txt","content":"hello"}},{"action":"render_short_video","input":{"script":"hello"}}]}"#).unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].0, "workspace_write_file");
        assert_eq!(calls[1].0, "render_short_video");
    }

    #[tokio::test]
    async fn rejects_workspace_traversal_and_unlisted_commands() {
        let task_id = Uuid::new_v4();
        let context = ToolContext { task_id };
        let write = WorkspaceWriteFile;
        assert!(write
            .execute(
                &json!({"task_id":task_id,"path":"../escape.txt","content":"bad"}),
                &context
            )
            .await
            .is_err());
        let command = WorkspaceRunCommand;
        assert!(command
            .execute(
                &json!({"task_id":task_id,"command":"powershell","args":[]}),
                &context
            )
            .await
            .is_err());
    }

    #[tokio::test]
    async fn writes_a_file_inside_its_task_workspace() {
        let task_id = Uuid::new_v4();
        let context = ToolContext { task_id };
        let result = WorkspaceWriteFile.execute(&json!({
            "task_id":task_id,"path":"src/example.txt","content":"hello"
        }), &context).await.unwrap();
        assert_eq!(result["name"], "src/example.txt");
        let path = workspace::resolve_file(task_id, "src/example.txt", false).unwrap();
        assert_eq!(tokio::fs::read_to_string(path).await.unwrap(), "hello");
        let directory = workspace::task_dir(task_id).canonicalize().unwrap();
        let root = workspace::root().canonicalize().unwrap();
        assert!(directory.starts_with(&root));
        tokio::fs::remove_dir_all(directory).await.unwrap();
    }
}
