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
