use axum::http::HeaderValue;
use shared::db;
use std::env;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::from_path("../.env").ok();
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "core_api=info,tower_http=info".into()),
        )
        .init();
    let pool = db::connect(&env::var("DATABASE_URL")?).await?;
    core_api::migrate_and_prepare(&pool).await?;
    let origin: HeaderValue = env::var("FRONTEND_ORIGIN")
        .unwrap_or_else(|_| "http://localhost:5173".into())
        .parse()?;
    let app = core_api::router(pool, origin);
    let port: u16 = env::var("PORT").unwrap_or_else(|_| "3001".into()).parse()?;
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    tracing::info!(port, "core API listening");
    axum::serve(listener, app).await?;
    Ok(())
}
