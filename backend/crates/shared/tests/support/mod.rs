use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{Connection, PgConnection, PgPool};
use std::env;
use uuid::Uuid;

// Both integration binaries use this fixture. No shared tables, even when
// cargo launches multiple processes against the same PostgreSQL service.
pub async fn isolated_pool() -> PgPool {
    let pool = isolated_unmigrated_pool().await;
    sqlx::migrate!("../core-api/migrations")
        .run(&pool)
        .await
        .expect("migrate test schema");
    pool
}

pub async fn isolated_unmigrated_pool() -> PgPool {
    let url = env::var("TEST_DATABASE_URL")
        .or_else(|_| env::var("DATABASE_URL"))
        .expect("set TEST_DATABASE_URL to a local PostgreSQL database ending in _test");
    let options: PgConnectOptions = url.parse().expect("invalid PostgreSQL test URL");
    assert!(
        matches!(options.get_host(), "localhost" | "127.0.0.1" | "::1")
            && options.get_socket().is_none()
            && options
                .get_database()
                .is_some_and(|db| db.ends_with("_test")),
        "integration tests require a loopback database ending in _test"
    );

    let schema = format!("s2_{}", Uuid::new_v4().simple());
    let mut conn = PgConnection::connect_with(&options)
        .await
        .expect("connect to test database");
    sqlx::query(&format!("CREATE SCHEMA {schema}"))
        .execute(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();

    // Set search_path at startup for every connection, including replacements.
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect_with(options.options([("search_path", schema.as_str())]))
        .await
        .unwrap();
    let current: String = sqlx::query_scalar("SELECT current_schema()")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(current, schema);
    pool
}
