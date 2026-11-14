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

#[tokio::test]
async fn migration_0004_creates_uploads() {
    let app = common::TestApp::spawn().await;
    let pool = &app.pool;
    sqlx::query(
        "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('u', 'x', 0, 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    let uid: i64 = sqlx::query_scalar("SELECT id FROM users WHERE username = 'u'")
        .fetch_one(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO channels (kind, name, position, created_at) VALUES ('text', 'Geral', 1, 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    let cid: i64 = sqlx::query_scalar("SELECT id FROM channels")
        .fetch_one(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO messages (channel_id, author_id, client_id, body, created_at) VALUES (?, ?, 'c1', '', 1)",
    )
    .bind(cid)
    .bind(uid)
    .execute(pool)
    .await
    .unwrap();
    let mid: i64 = sqlx::query_scalar("SELECT id FROM messages")
        .fetch_one(pool)
        .await
        .unwrap();

    let insert = |name: &'static str,
                  message_id: Option<i64>,
                  purpose: &'static str,
                  ct: &'static str| {
        sqlx::query(
            "INSERT INTO uploads (name, uploader_id, message_id, purpose, content_type, size, width, height, created_at)
             VALUES (?, ?, ?, ?, ?, 10, 1, 1, 1)",
        )
        .bind(name)
        .bind(uid)
        .bind(message_id)
        .bind(purpose)
        .bind(ct)
        .execute(pool)
    };

    assert!(insert("a", Some(mid), "other", "image/png").await.is_err());
    assert!(
        insert("b", Some(mid), "attachment", "text/html")
            .await
            .is_err()
    );

    insert("c", Some(mid), "attachment", "image/png")
        .await
        .unwrap();
    assert!(
        insert("d", Some(mid), "attachment", "image/gif")
            .await
            .is_err()
    );

    sqlx::query("DELETE FROM messages WHERE id = ?")
        .bind(mid)
        .execute(pool)
        .await
        .unwrap();
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM uploads")
        .fetch_one(pool)
        .await
        .unwrap();
    assert_eq!(left, 0, "deleting the message must delete its upload row");
}

#[tokio::test]
async fn migration_0005_applies() {
    let app = common::TestApp::spawn().await;
    let pool = &app.pool;
    sqlx::query(
        "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('u', 'x', 0, 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO channels (kind, name, position, created_at) VALUES ('text', 'Geral', 1, 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO messages (channel_id, author_id, client_id, body, created_at) VALUES (1, 1, 'c1', 'x', 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    let everyone: i64 = sqlx::query_scalar("SELECT mentions_everyone FROM messages")
        .fetch_one(pool)
        .await
        .unwrap();
    assert_eq!(everyone, 0);
    sqlx::query("INSERT INTO message_mentions (message_id, user_id) VALUES (1, 1)")
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO channel_mutes (user_id, channel_id) VALUES (1, 1)")
        .execute(pool)
        .await
        .unwrap();
    // A mention row is stored once per user.
    assert!(
        sqlx::query("INSERT INTO message_mentions (message_id, user_id) VALUES (1, 1)")
            .execute(pool)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn migration_0006_applies() {
    let app = common::TestApp::spawn().await;
    let pool = &app.pool;
    sqlx::query(
        "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('u', 'x', 0, 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO channels (kind, name, position, created_at) VALUES ('text', 'Geral', 1, 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO messages (channel_id, author_id, client_id, body, created_at) VALUES (1, 1, 'c1', 'x', 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    let name = "0123456789abcdef0123456789abcdef";
    sqlx::query(
        "INSERT INTO uploads (name, uploader_id, message_id, purpose, content_type, size, width, height, created_at)
         VALUES (?, 1, NULL, 'preview', 'image/png', 10, 2, 2, 1)",
    )
    .bind(name)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO link_previews (message_id, url, image_name, fetched_at) VALUES (1, 'https://example.com', ?, 1)",
    )
    .bind(name)
    .execute(pool)
    .await
    .unwrap();
    // One preview per message.
    assert!(
        sqlx::query(
            "INSERT INTO link_previews (message_id, url, fetched_at) VALUES (1, 'https://b.example', 1)"
        )
        .execute(pool)
        .await
        .is_err()
    );
    // Deleting the upload nulls the image name.
    sqlx::query("DELETE FROM uploads WHERE name = ?")
        .bind(name)
        .execute(pool)
        .await
        .unwrap();
    let image: Option<String> =
        sqlx::query_scalar("SELECT image_name FROM link_previews WHERE message_id = 1")
            .fetch_one(pool)
            .await
            .unwrap();
    assert_eq!(image, None);
    // Deleting the message removes the row.
    sqlx::query("DELETE FROM messages WHERE id = 1")
        .execute(pool)
        .await
        .unwrap();
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM link_previews")
        .fetch_one(pool)
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn migration_0007_adds_status_with_default_and_check() {
    let app = common::TestApp::spawn().await;
    let pool = &app.pool;
    let (notnull, dflt): (i64, String) = sqlx::query_as(
        "SELECT \"notnull\", dflt_value FROM pragma_table_info('users') WHERE name = 'status'",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    assert_eq!(notnull, 1);
    assert_eq!(dflt, "'online'");
    sqlx::query(
        "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('u', 'x', 0, 1)",
    )
    .execute(pool)
    .await
    .unwrap();
    let status: String = sqlx::query_scalar("SELECT status FROM users WHERE username = 'u'")
        .fetch_one(pool)
        .await
        .unwrap();
    assert_eq!(status, "online");
    assert!(
        sqlx::query("UPDATE users SET status = 'busy'")
            .execute(pool)
            .await
            .is_err()
    );
    sqlx::query("UPDATE users SET status = 'dnd'")
        .execute(pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn migration_0008_adds_profiles() {
    let app = common::TestApp::spawn().await;
    let (_token, id) = common::register_admin(&app).await;
    let (name, avatar): (Option<String>, Option<String>) =
        sqlx::query_as("SELECT display_name, avatar FROM users WHERE id = ?")
            .bind(id)
            .fetch_one(&app.pool)
            .await
            .unwrap();
    assert_eq!((name, avatar), (None, None));
    let rows: Vec<(i64, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT id, name, icon FROM server_settings")
            .fetch_all(&app.pool)
            .await
            .unwrap();
    assert_eq!(rows, [(1, None, None)]);
    let images: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM profile_images")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(images, 0);
}

#[tokio::test]
async fn migration_0009_adds_moderation_flags() {
    let app = common::TestApp::spawn().await;
    let (_token, id) = common::register_admin(&app).await;
    // (name, type, notnull, dflt_value)
    let cols: Vec<(String, String, i64, Option<String>)> = sqlx::query_as(
        "SELECT name, type, \"notnull\", dflt_value FROM pragma_table_info('users')
         WHERE name IN ('server_muted', 'server_deafened') ORDER BY name",
    )
    .fetch_all(&app.pool)
    .await
    .unwrap();
    let expected = |n: &str| {
        (
            n.to_string(),
            "INTEGER".to_string(),
            1,
            Some("0".to_string()),
        )
    };
    assert_eq!(
        cols,
        [expected("server_deafened"), expected("server_muted")]
    );
    let flags: (i64, i64) =
        sqlx::query_as("SELECT server_muted, server_deafened FROM users WHERE id = ?")
            .bind(id)
            .fetch_one(&app.pool)
            .await
            .unwrap();
    assert_eq!(flags, (0, 0));
}
