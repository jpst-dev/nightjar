mod common;

// sqlx stores a checksum of each applied migration's bytes. A CRLF checkout of a
// migration changes those bytes, and an existing database then fails to start with
// "migration N was previously applied but has been modified". `.gitattributes`
// pins `backend/migrations/**` to LF; this test catches a file that still has CR.

#[test]
fn migrations_have_no_carriage_returns() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let mut checked = 0;
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) != Some("sql") {
            continue;
        }
        let bytes = std::fs::read(&path).unwrap();
        let crs = bytes.iter().filter(|&&b| b == b'\r').count();
        assert_eq!(
            crs,
            0,
            "{} has {crs} CR bytes (must be LF only)",
            path.display()
        );
        checked += 1;
    }
    assert!(checked > 0, "no .sql migrations found in {}", dir.display());
}

#[tokio::test]
async fn migration_0002_adds_nullable_disabled_at() {
    let app = common::TestApp::spawn().await;
    let (_token, id) = common::register_admin(&app).await;
    let cols: Vec<(String, i64)> =
        sqlx::query_as("SELECT name, \"notnull\" FROM pragma_table_info('users')")
            .fetch_all(&app.pool)
            .await
            .unwrap();
    assert!(
        cols.iter()
            .any(|(n, notnull)| n == "disabled_at" && *notnull == 0),
        "disabled_at column missing or NOT NULL: {cols:?}"
    );
    let disabled_at: Option<i64> = sqlx::query_scalar("SELECT disabled_at FROM users WHERE id = ?")
        .bind(id)
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(disabled_at, None);
}

#[tokio::test]
async fn migration_0002_leaves_existing_users_enabled() {
    use sqlx::sqlite::SqliteConnectOptions;

    let dir = tempfile::tempdir().unwrap();
    let pool = sqlx::SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(dir.path().join("app.db"))
            .create_if_missing(true),
    )
    .await
    .unwrap();

    // Apply only 0001, insert a user, then apply the rest (0002).
    let mut first_only = sqlx::migrate!();
    first_only.migrations = first_only
        .migrations
        .iter()
        .filter(|m| m.version == 1)
        .cloned()
        .collect();
    assert_eq!(first_only.migrations.len(), 1);
    first_only.run(&pool).await.unwrap();
    sqlx::query(
        "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('old', 'x', 0, 1)",
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::migrate!().run(&pool).await.unwrap();

    let disabled_at: Option<i64> =
        sqlx::query_scalar("SELECT disabled_at FROM users WHERE username = 'old'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(disabled_at, None);
}

#[tokio::test]
async fn migration_0003_creates_messages_and_reads() {
    let app = common::TestApp::spawn().await;
    let tables: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE type = 'table'
         AND name IN ('messages', 'channel_reads') ORDER BY name",
    )
    .fetch_all(&app.pool)
    .await
    .unwrap();
    assert_eq!(tables, ["channel_reads", "messages"]);

    // Columns of every UNIQUE index on messages, in index order.
    let uniques: Vec<String> = sqlx::query_scalar(
        "SELECT group_concat(ii.name, ',') FROM pragma_index_list('messages') il,
         pragma_index_info(il.name) ii WHERE il.\"unique\" = 1 GROUP BY il.name",
    )
    .fetch_all(&app.pool)
    .await
    .unwrap();
    assert!(
        uniques.iter().any(|cols| cols == "author_id,client_id"),
        "no UNIQUE (author_id, client_id) on messages: {uniques:?}"
    );

    let without_rowid: i64 =
        sqlx::query_scalar("SELECT wr FROM pragma_table_list WHERE name = 'channel_reads'")
            .fetch_one(&app.pool)
            .await
            .unwrap();
    assert_eq!(without_rowid, 1, "channel_reads must be WITHOUT ROWID");
}

#[tokio::test]
async fn migration_0003_keeps_existing_channels() {
    use sqlx::sqlite::SqliteConnectOptions;

    let dir = tempfile::tempdir().unwrap();
    let pool = sqlx::SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(dir.path().join("app.db"))
            .create_if_missing(true),
    )
    .await
    .unwrap();

    // Apply only 0001-0002, insert a user and a channel, then apply the rest (0003).
    let mut before = sqlx::migrate!();
    before.migrations = before
        .migrations
        .iter()
        .filter(|m| m.version <= 2)
        .cloned()
        .collect();
    assert_eq!(before.migrations.len(), 2);
    before.run(&pool).await.unwrap();
    sqlx::query(
        "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('old', 'x', 0, 1)",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO channels (kind, name, position, created_at) VALUES ('voice', 'Geral', 1, 1)",
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::migrate!().run(&pool).await.unwrap();

    let names: Vec<String> = sqlx::query_scalar("SELECT name FROM channels")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(names, ["Geral"]);
    let reads: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM channel_reads")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(reads, 0);
}
