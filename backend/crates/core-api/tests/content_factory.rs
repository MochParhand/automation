use axum::http::HeaderValue;
use chrono::{Duration as ChronoDuration, Utc};
use reqwest::{Client, StatusCode};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::{sync::Once, time::Duration};
use uuid::Uuid;
use worker::{
    claim_next_task, claim_next_task_at, execute_claimed_task, StaleClaimError, WorkerConfig,
};

#[path = "../../shared/tests/support/mod.rs"]
mod support;

struct Fixture {
    pool: PgPool,
    client: Client,
    base: String,
    session: String,
    division: Uuid,
    agent: Uuid,
}

impl Fixture {
    async fn start() -> Self {
        static ENV: Once = Once::new();
        ENV.call_once(|| {
            std::env::set_var("API_TOKEN", "setup-content-loopback-integration-only");
            std::env::set_var("SECRET_ENCRYPTION_KEY", "8a".repeat(32));
            std::env::set_var("MOCK_MODE", "true");
            std::env::set_var("DRY_RUN", "true");
            std::env::set_var("AUTO_PUBLISH", "false");
            std::env::set_var("REQUIRE_APPROVAL", "true");
            std::env::set_var("PAID_API_ENABLED", "false");
            std::env::set_var("CONTENT_GOOGLE_OAUTH_ENABLED", "false");
        });
        let pool = support::isolated_pool().await;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/api/v1", listener.local_addr().unwrap());
        let router = core_api::router(
            pool.clone(),
            HeaderValue::from_static("http://localhost:5173"),
        );
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let client = Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .unwrap();
        let auth: Value = client
            .post(format!("{base}/auth/setup"))
            .json(&json!({
                "token":"setup-content-loopback-integration-only","email":"content@example.invalid",
                "password":"Synthetic test pass !123"
            }))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .await
            .unwrap();
        let provider: Uuid = sqlx::query_scalar(
            "INSERT INTO llm_providers(name,adapter_type,base_url,model_name)
             VALUES ('fixture','openai_compatible','http://127.0.0.1:1','fixture') RETURNING id",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        let division: Uuid =
            sqlx::query_scalar("INSERT INTO divisions(name) VALUES ('Konten uji') RETURNING id")
                .fetch_one(&pool)
                .await
                .unwrap();
        let agent: Uuid = sqlx::query_scalar(
            "INSERT INTO agents(division_id,name,role,system_prompt,primary_provider_id)
             VALUES ($1,'Content Fixture','uji','Gunakan fixture',$2) RETURNING id",
        )
        .bind(division)
        .bind(provider)
        .fetch_one(&pool)
        .await
        .unwrap();
        Self {
            pool,
            client,
            base,
            session: auth["token"].as_str().unwrap().to_owned(),
            division,
            agent,
        }
    }

    async fn create(&self, key: Uuid, body: &Value) -> reqwest::Response {
        self.client
            .post(format!("{}/content/projects", self.base))
            .bearer_auth(&self.session)
            .header("Idempotency-Key", key.to_string())
            .json(body)
            .send()
            .await
            .unwrap()
    }

    async fn get(&self, path: &str) -> Value {
        self.client
            .get(format!("{}{}", self.base, path))
            .bearer_auth(&self.session)
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
            .json()
            .await
            .unwrap()
    }

    async fn post(&self, path: &str, body: Value) -> reqwest::Response {
        self.client
            .post(format!("{}{}", self.base, path))
            .bearer_auth(&self.session)
            .json(&body)
            .send()
            .await
            .unwrap()
    }

    fn request(&self) -> Value {
        json!({"division_id":self.division,"agent_id":self.agent,"topic":"Siklus hujan ☁","drive_folder_id":"folder-sintetis",
               "targets":[{"platform":"youtube"},{"platform":"tiktok"},{"platform":"instagram"},{"platform":"facebook"}]})
    }

    async fn run(&self, clock: Option<chrono::DateTime<Utc>>) -> shared::models::Task {
        let cfg = config();
        let task = match clock {
            Some(clock) => {
                claim_next_task_at(&self.pool, &cfg.worker_id, cfg.lease_duration, clock)
                    .await
                    .unwrap()
            }
            None => claim_next_task(&self.pool, &cfg).await.unwrap(),
        }
        .expect("tahap siap diproses");
        execute_claimed_task(&self.pool, &task, &cfg).await.unwrap();
        task
    }

    async fn read_task(&self, id: Uuid) -> shared::models::Task {
        sqlx::query_as("SELECT * FROM tasks WHERE id=$1")
            .bind(id)
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }
}

fn config() -> WorkerConfig {
    WorkerConfig {
        worker_id: "content-test-worker".into(),
        lease_duration: Duration::from_secs(30),
        heartbeat_interval: Duration::from_secs(5),
    }
}

#[tokio::test]
async fn workflow_uses_existing_leases_approvals_and_schedules_without_duplicate_deliveries() {
    let fixture = Fixture::start().await;
    let key = Uuid::new_v4();
    let mut request = fixture.request();
    request["publish_local"] = json!("2090-01-02T09:00:00");
    let created: Value = fixture
        .create(key, &request)
        .await
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    let id = created["id"].as_str().unwrap();
    let replay: Value = fixture
        .create(key, &request)
        .await
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(replay["id"], id);
    let mut different = request.clone();
    different["topic"] = json!("Topik yang berbeda");
    assert_eq!(
        fixture.create(key, &different).await.status(),
        StatusCode::CONFLICT
    );
    assert_eq!(created["publish_at"], "2090-01-02T02:00:00+00:00");

    // A worker disappears after claiming research. Its old claim cannot commit after recovery.
    let stale = claim_next_task_at(
        &fixture.pool,
        "dead-worker",
        Duration::from_secs(2),
        Utc::now(),
    )
    .await
    .unwrap()
    .unwrap();
    let recovered = fixture
        .run(Some(Utc::now() + ChronoDuration::seconds(5)))
        .await;
    assert_eq!(stale.id, recovered.id);
    assert!(execute_claimed_task(&fixture.pool, &stale, &config())
        .await
        .unwrap_err()
        .is::<StaleClaimError>());

    for _ in 2..=9 {
        fixture.run(None).await;
    }
    let drive = fixture.run(None).await;
    let pending = fixture.read_task(drive.id).await;
    assert_eq!(pending.status, "waiting_approval");
    let proposal = pending.output_result.unwrap()["pending_action"]["proposal_id"].clone();
    let action = format!("/tasks/{}/action", drive.id);
    assert_eq!(
        fixture
            .post(&action, json!({"action":"approve"}))
            .await
            .status(),
        StatusCode::CONFLICT
    );
    let approval = json!({"action":"approve","proposal_id":proposal});
    assert_eq!(
        fixture.post(&action, approval.clone()).await.status(),
        StatusCode::OK
    );
    fixture.run(None).await;
    assert_eq!(
        fixture.post(&action, approval).await.status(),
        StatusCode::CONFLICT
    );
    assert!(claim_next_task(&fixture.pool, &config())
        .await
        .unwrap()
        .is_none());

    let future = chrono::DateTime::parse_from_rfc3339("2090-01-02T02:00:01Z")
        .unwrap()
        .to_utc();
    let publisher = fixture.run(Some(future)).await;
    let pending = fixture.read_task(publisher.id).await;
    assert_eq!(pending.status, "waiting_approval");
    let approval = json!({"action":"approve","proposal_id":pending.output_result.unwrap()["pending_action"]["proposal_id"]});
    let action = format!("/tasks/{}/action", publisher.id);
    assert_eq!(
        fixture.post(&action, approval.clone()).await.status(),
        StatusCode::OK
    );
    fixture.run(Some(future)).await;
    assert_eq!(
        fixture.post(&action, approval).await.status(),
        StatusCode::CONFLICT
    );

    let result = fixture.get(&format!("/content/projects/{id}")).await;
    assert_eq!(result["status"], "completed");
    assert_eq!(result["simulated_cost_microusd"], 6000);
    let steps = result["steps"].as_array().unwrap();
    assert_eq!(steps.len(), 11);
    assert_eq!(steps[0]["attempts"], 2);
    assert_eq!(steps[8]["output"]["quality"]["passed"], true);
    let deliveries = result["deliveries"].as_array().unwrap();
    assert_eq!(deliveries.len(), 5);
    assert!(deliveries
        .iter()
        .all(|delivery| delivery["mock"] == true && delivery["status"] == "complete"));
    let drive = deliveries
        .iter()
        .find(|entry| entry["platform"] == "google_drive")
        .unwrap();
    assert_eq!(drive["metadata"]["folders"].as_array().unwrap().len(), 12);
}

#[tokio::test]
async fn rejection_stops_workflow_without_creating_any_delivery() {
    let fixture = Fixture::start().await;
    let project: Value = fixture
        .create(Uuid::new_v4(), &fixture.request())
        .await
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    for _ in 1..=9 {
        fixture.run(None).await;
    }
    let drive = fixture.run(None).await;
    let proposal = fixture.read_task(drive.id).await.output_result.unwrap()["pending_action"]
        ["proposal_id"]
        .clone();
    let response = fixture
        .post(
            &format!("/tasks/{}/action", drive.id),
            json!({"action":"reject","proposal_id":proposal}),
        )
        .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(claim_next_task(&fixture.pool, &config())
        .await
        .unwrap()
        .is_none());
    let result = fixture
        .get(&format!(
            "/content/projects/{}",
            project["id"].as_str().unwrap()
        ))
        .await;
    assert_eq!(result["status"], "rejected");
    assert_eq!(result["deliveries"], json!([]));
}

#[tokio::test]
async fn cancellation_fences_the_claim_and_project_budget_is_enforced() {
    let fixture = Fixture::start().await;
    let project: Value = fixture
        .create(Uuid::new_v4(), &fixture.request())
        .await
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    let worker = claim_next_task(&fixture.pool, &config())
        .await
        .unwrap()
        .unwrap();
    let cancelled = fixture
        .post(
            &format!(
                "/content/projects/{}/cancel",
                project["id"].as_str().unwrap()
            ),
            json!({}),
        )
        .await;
    assert_eq!(cancelled.status(), StatusCode::OK);
    assert!(execute_claimed_task(&fixture.pool, &worker, &config())
        .await
        .unwrap_err()
        .is::<StaleClaimError>());
    let mut body = fixture.request();
    body["budget_microusd"] = json!(999);
    let limited: Value = fixture
        .create(Uuid::new_v4(), &body)
        .await
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    fixture.run(None).await;
    let path = format!("/content/projects/{}", limited["id"].as_str().unwrap());
    let result = fixture.get(&path).await;
    assert_eq!(result["status"], "failed");
    assert_eq!(result["steps"][0]["output"]["code"], "BUDGET_LIMIT");
    assert_eq!(result["simulated_cost_microusd"], 0);
    assert_eq!(
        fixture
            .post(&format!("{path}/retry"), json!({}))
            .await
            .status(),
        StatusCode::OK
    );
    fixture.run(None).await;
    assert_eq!(fixture.get(&path).await["steps"][0]["attempts"], 2);
}

#[tokio::test]
async fn expired_account_has_no_secret_in_response_and_disconnect_clears_storage() {
    let fixture = Fixture::start().await;
    let policy = fixture.get("/content/policy").await;
    assert_eq!(
        policy,
        json!({"mock_mode":true,"dry_run":true,"auto_publish":false,
        "require_approval":true,"paid_api_enabled":false})
    );
    let start = fixture
        .post(
            "/content/accounts/google/start",
            json!({"provider":"google_drive"}),
        )
        .await;
    assert_eq!(start.status(), StatusCode::SERVICE_UNAVAILABLE);
    let owner: Uuid =
        sqlx::query_scalar("SELECT id FROM app_users WHERE email='content@example.invalid'")
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    let opaque_state = "ab".repeat(32);
    sqlx::query("INSERT INTO content_oauth_states(state_digest,owner_id,provider,verifier_encrypted,expires_at)
        VALUES ($1,$2,'google_drive',$3,now()+interval '1 minute')")
        .bind(shared::secrets::sha256_hex(opaque_state.as_bytes())).bind(owner)
        .bind(shared::secrets::encrypt("verifier-sintetis").unwrap()).execute(&fixture.pool).await.unwrap();
    for expected in [
        "Otorisasi Google dibatalkan",
        "State OAuth habis atau sudah dipakai",
    ] {
        let denied = fixture
            .client
            .get(format!("{}/content/accounts/google/callback", fixture.base))
            .query(&[("state", opaque_state.as_str()), ("error", "access_denied")])
            .send()
            .await
            .unwrap();
        assert_eq!(denied.status(), StatusCode::BAD_REQUEST);
        assert_eq!(denied.json::<Value>().await.unwrap()["error"], expected);
    }
    let secret =
        shared::secrets::encrypt(r#"{"access":"synthetic-access","refresh":"synthetic-refresh"}"#)
            .unwrap();
    let id: Uuid = sqlx::query_scalar("INSERT INTO content_connected_accounts(owner_id,provider,external_id,label,
        scopes,encrypted_tokens,expires_at,status) VALUES ($1,'google_drive','test-account','Drive uji',
        ARRAY['https://www.googleapis.com/auth/drive.file'],$2,now()-interval '1 minute','connected') RETURNING id")
        .bind(owner).bind(secret).fetch_one(&fixture.pool).await.unwrap();
    let accounts = fixture.get("/content/accounts").await;
    assert_eq!(accounts[0]["status"], "expired");
    assert!(!accounts.to_string().contains("synthetic-access"));
    assert!(!accounts.to_string().contains("encrypted_tokens"));
    let result = fixture
        .post(&format!("/content/accounts/{id}/test"), json!({}))
        .await;
    assert_eq!(result.status(), StatusCode::CONFLICT);
    assert_eq!(
        result.json::<Value>().await.unwrap()["code"],
        "TOKEN_EXPIRED"
    );
    assert_eq!(
        fixture
            .post(&format!("/content/accounts/{id}/disconnect"), json!({}))
            .await
            .status(),
        StatusCode::OK
    );
    let stored: Option<String> =
        sqlx::query_scalar("SELECT encrypted_tokens FROM content_connected_accounts WHERE id=$1")
            .bind(id)
            .fetch_one(&fixture.pool)
            .await
            .unwrap();
    assert!(stored.is_none());
}

#[tokio::test]
async fn provider_adapters_report_missing_credentials_quota_permission_and_network() {
    use axum::{extract::Query, routing::get, Json, Router};
    use shared::content_factory::{
        providers::{ContentProviders, ProviderError},
        ContentPolicy,
    };
    use std::collections::HashMap;

    let app = Router::new()
        .route(
            "/videos/search",
            get(|Query(params): Query<HashMap<String, String>>| async move {
                match params.get("query").map(String::as_str) {
                    Some("quota") => (
                        StatusCode::TOO_MANY_REQUESTS,
                        Json(json!({"error":"fixture"})),
                    ),
                    Some("permission") => (StatusCode::FORBIDDEN, Json(json!({"error":"fixture"}))),
                    _ => (
                        StatusCode::OK,
                        Json(json!({"videos":[{"id":124,"url":"https://example.invalid/clip"}]})),
                    ),
                }
            }),
        )
        .route(
            "/v1beta/models/gemini-fixture:generateContent",
            axum::routing::post(|Json(body): Json<Value>| async move {
                assert_eq!(body["tools"][0]["google_search"], json!({}));
                Json(json!({"candidates":[{"groundingMetadata":{"groundingChunks":[]}}]}))
            }),
        )
        .route(
            "/v1/text:synthesize",
            axum::routing::post(|Json(body): Json<Value>| async move {
                assert_eq!(body["voice"]["languageCode"], "id-ID");
                Json(json!({"audioContent":"AAEC"}))
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let local = ContentProviders::loopback(&base).unwrap();
    assert_eq!(
        local.pexels(None, "normal").await.unwrap_err(),
        ProviderError::MissingCredential
    );
    assert_eq!(
        local.pexels(Some("fixture"), "quota").await.unwrap_err(),
        ProviderError::Quota
    );
    assert_eq!(
        local
            .pexels(Some("fixture"), "permission")
            .await
            .unwrap_err(),
        ProviderError::Permission
    );
    assert_eq!(
        local.pexels(Some("fixture"), "normal").await.unwrap()["videos"][0]["id"],
        124
    );
    assert!(local
        .gemini(Some("fixture"), "gemini-fixture", "uji", true)
        .await
        .unwrap()["candidates"][0]["groundingMetadata"]
        .is_object());
    assert_eq!(
        local.synthesize(Some("fixture"), "uji").await.unwrap(),
        [0, 1, 2]
    );
    let defaults = ContentProviders::new(ContentPolicy::default()).unwrap();
    assert_eq!(
        defaults
            .gemini(Some("fixture"), "gemini-fixture", "uji", true)
            .await
            .unwrap_err(),
        ProviderError::Policy
    );
    assert_eq!(
        defaults
            .synthesize(Some("fixture"), "uji suara")
            .await
            .unwrap_err(),
        ProviderError::Policy
    );
    server.abort();
    let _ = server.await;
    let broken = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let broken_base = format!("http://{}/", broken.local_addr().unwrap());
    tokio::spawn(async move {
        let (socket, _) = broken.accept().await.unwrap();
        drop(socket);
    });
    let local = ContentProviders::loopback(&broken_base).unwrap();
    assert_eq!(
        local.pexels(Some("fixture"), "normal").await.unwrap_err(),
        ProviderError::Network
    );
}

#[tokio::test]
async fn mock_resumable_drive_and_youtube_preserve_offsets_and_private_metadata() {
    use axum::{
        body::Bytes,
        http::HeaderMap,
        response::{IntoResponse, Response},
        routing::{post, put},
        Json, Router,
    };
    use shared::content_factory::providers::{ContentProviders, UploadMetadata, UploadProgress};
    use std::sync::atomic::{AtomicUsize, Ordering};

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/", listener.local_addr().unwrap());
    let location = format!("{base}upload-session");
    let initiations = std::sync::Arc::new(AtomicUsize::new(0));
    let app = Router::new()
        .route(
            "/upload/drive/v3/files",
            post({
                let location = location.clone();
                let initiations = initiations.clone();
                move |Json(body): Json<Value>| async move {
                    assert_eq!(body["id"], "reserved-drive-1");
                    initiations.fetch_add(1, Ordering::SeqCst);
                    ([(axum::http::header::LOCATION, location)], StatusCode::OK)
                }
            }),
        )
        .route(
            "/upload/youtube/v3/videos",
            post({
                let location = location.clone();
                move |Json(body): Json<Value>| async move {
                    assert_eq!(body["status"]["privacyStatus"], "private");
                    ([(axum::http::header::LOCATION, location)], StatusCode::OK)
                }
            }),
        )
        .route(
            "/upload-session",
            put(|headers: HeaderMap, bytes: Bytes| async move {
                let range = headers.get("content-range").unwrap().to_str().unwrap();
                assert_eq!(
                    bytes.len(),
                    if range.starts_with("bytes */") {
                        0
                    } else {
                        262_144
                    }
                );
                let response: Response = match range {
                    "bytes 0-262143/524288" | "bytes */524288" => (
                        StatusCode::PERMANENT_REDIRECT,
                        [("range", "bytes=0-262143")],
                    )
                        .into_response(),
                    "bytes 262144-524287/524288" => {
                        Json(json!({"id":"reserved-drive-1"})).into_response()
                    }
                    _ => StatusCode::BAD_REQUEST.into_response(),
                };
                response
            }),
        );
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let provider = ContentProviders::loopback(&base).unwrap();
    let meta = UploadMetadata {
        name: "fixture.mp4",
        mime: "video/mp4",
        bytes: 524_288,
    };
    let uri = provider
        .begin_drive_upload(Some("fixture"), &meta, "reserved-drive-1", "parent-fixture")
        .await
        .unwrap();
    assert_eq!(
        provider
            .upload_chunk(&uri, Some("fixture"), 0, meta.bytes, vec![0; 262_144])
            .await
            .unwrap(),
        UploadProgress::Incomplete(262_144)
    );
    // A restarted caller probes the saved opaque session, instead of opening a new upload.
    let resumed = ContentProviders::loopback(&base).unwrap();
    let UploadProgress::Incomplete(offset) = resumed
        .probe_upload(&uri, Some("fixture"), meta.bytes)
        .await
        .unwrap()
    else {
        panic!("expected a partially committed upload");
    };
    assert_eq!(
        resumed
            .upload_chunk(&uri, Some("fixture"), offset, meta.bytes, vec![1; 262_144])
            .await
            .unwrap(),
        UploadProgress::Complete(json!({"id":"reserved-drive-1"}))
    );
    assert_eq!(initiations.load(Ordering::SeqCst), 1);
    assert_eq!(
        provider
            .begin_youtube_upload(Some("fixture"), &meta, "Judul uji", "Deskripsi", &[])
            .await
            .unwrap(),
        uri
    );
    server.abort();
}
