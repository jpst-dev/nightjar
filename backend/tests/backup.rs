mod common;

use backend::backup::{self, RunStats};
use backend::config::BackupConfig;
use common::TestApp;

const T: i64 = 1_700_000_000;

async fn app_with_backup() -> (TestApp, backup::Paths) {
    let app = TestApp::spawn_with(|c| {
        c.backup = Some(BackupConfig {
            dir: c.server.data_dir.join("backups"),
            keep: 2,
            interval_hours: 24,
        });
    })
    .await;
    common::register_admin(&app).await;
    let paths = backup::paths(&app.state.config).expect("backup configured");
    (app, paths)
}

fn db_copies(paths: &backup::Paths) -> Vec<(i64, String)> {
    backup::db_copy::list_copies(&paths.db_dir()).unwrap()
}

#[tokio::test]
async fn run_once_copies_db_and_uploads() {
    let (app, paths) = app_with_backup().await;
    let name = "0123456789abcdef0123456789abcdef";
    std::fs::write(paths.uploads_dir.join(name), b"image").unwrap();

    let stats = backup::run_once(&app.pool, &paths, 2, T).await.unwrap();
    assert_eq!(stats.new_uploads, 1);
    assert_eq!(stats.pruned_db, 0);
    assert!(paths.db_dir().join(&stats.db_name).exists());
    assert_eq!(
        std::fs::read(paths.uploads_backup().join(name)).unwrap(),
        b"image"
    );
    let marker = backup::names::marker_name(&paths.data_dir).unwrap();
    assert!(paths.backup_dir.join(marker).exists());

    let again = backup::run_once(&app.pool, &paths, 2, T + 1).await.unwrap();
    assert_eq!(again.new_uploads, 0);
}

#[tokio::test]
async fn run_once_keeps_only_keep_copies() {
    let (app, paths) = app_with_backup().await;
    let mut last = RunStats::default();
    for i in 0..3 {
        last = backup::run_once(&app.pool, &paths, 2, T + i).await.unwrap();
    }
    assert_eq!(last.pruned_db, 1);
    assert_eq!(db_copies(&paths).len(), 2);
}

#[tokio::test]
async fn run_once_refuses_foreign_marker() {
    let (app, paths) = app_with_backup().await;
    std::fs::create_dir_all(&paths.backup_dir).unwrap();
    std::fs::File::create(
        paths
            .backup_dir
            .join("nightjar-backup-0000000000000000.marker"),
    )
    .unwrap();

    let err = backup::run_once(&app.pool, &paths, 2, T).await.unwrap_err();
    assert!(
        format!("{err:#}").contains("belongs to another data dir"),
        "{err:#}"
    );
    assert!(!paths.db_dir().exists() || db_copies(&paths).is_empty());
}

#[tokio::test]
async fn run_once_twice_in_parallel_succeeds() {
    let (app, paths) = app_with_backup().await;
    let (a, b) = tokio::join!(
        backup::run_once(&app.pool, &paths, 2, T),
        backup::run_once(&app.pool, &paths, 2, T + 1),
    );
    a.unwrap();
    b.unwrap();
    assert_eq!(db_copies(&paths).len(), 2);
}

#[test]
fn log_line_format() {
    let stats = RunStats {
        db_name: "app-20231114T221320Z.db".into(),
        db_bytes: 4096,
        new_uploads: 3,
        pruned_db: 1,
        pruned_uploads: 2,
    };
    assert_eq!(
        backup::log_line(&stats),
        "backup done: db app-20231114T221320Z.db (4096 bytes), 3 new uploads, pruned 1 db copies and 2 uploads"
    );
}

// ---- restore ----

struct RestoreEnv {
    _dir: tempfile::TempDir,
    config: backend::config::Config,
    paths: backup::Paths,
}

fn restore_env() -> RestoreEnv {
    let dir = tempfile::tempdir().unwrap();
    let example = include_str!("../config.example.toml")
        .replace("api_secret = \"\"", "api_secret = \"test-secret\"");
    let mut config: backend::config::Config = toml::from_str(&example).unwrap();
    config.server.data_dir = dir.path().join("data");
    config.uploads.dir = config.server.data_dir.join("uploads");
    config.server.bind = "127.0.0.1:0".into();
    config.backup = Some(BackupConfig {
        dir: dir.path().join("backups"),
        keep: 2,
        interval_hours: 24,
    });
    std::fs::create_dir_all(&config.uploads.dir).unwrap();
    let paths = backup::paths(&config).unwrap();
    RestoreEnv {
        _dir: dir,
        config,
        paths,
    }
}

async fn add_user(pool: &sqlx::SqlitePool, name: &str) {
    sqlx::query(
        "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES (?, 'x', 0, 1)",
    )
    .bind(name)
    .execute(pool)
    .await
    .unwrap();
}

async fn user_names(data_dir: &std::path::Path) -> Vec<String> {
    let pool = backup::db_copy::open_existing(data_dir).await.unwrap();
    let names = sqlx::query_scalar("SELECT username FROM users ORDER BY id")
        .fetch_all(&pool)
        .await
        .unwrap();
    pool.close().await;
    names
}

fn dir_names(dir: &std::path::Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    v.sort();
    v
}

const U1: &str = "11111111111111111111111111111111";
const U2: &str = "22222222222222222222222222222222";

#[tokio::test]
async fn restore_round_trip() {
    let env = restore_env();
    let pool = backend::db::open(&env.config.server.data_dir)
        .await
        .unwrap();
    add_user(&pool, "a").await;
    std::fs::write(env.paths.uploads_dir.join(U1), b"one").unwrap();
    backup::run_once(&pool, &env.paths, 2, T).await.unwrap();
    add_user(&pool, "b").await;
    std::fs::write(env.paths.uploads_dir.join(U2), b"two").unwrap();
    pool.close().await;

    let now = T + 100;
    let report = backup::restore::restore(&env.config, "latest", now)
        .await
        .unwrap();
    let stamp = backup::names::format_stamp(now);

    assert_eq!(report.copy, backup::names::db_name(T));
    assert_eq!(report.uploads_restored, 1);
    assert_eq!(user_names(&env.paths.data_dir).await, vec!["a"]);
    assert_eq!(dir_names(&env.paths.uploads_dir), vec![U1.to_string()]);

    let uploads_aside = report.uploads_aside.expect("uploads moved aside");
    assert_eq!(
        uploads_aside.file_name().unwrap().to_string_lossy(),
        format!("uploads.{stamp}-before-restore")
    );
    assert_eq!(
        dir_names(&uploads_aside),
        vec![U1.to_string(), U2.to_string()]
    );

    assert_eq!(
        report.db_aside,
        env.paths
            .data_dir
            .join(format!("app.db.{stamp}-before-restore"))
    );
    assert!(report.db_aside.exists());
    let aside_dir = env.paths.data_dir.join("aside-check");
    std::fs::create_dir_all(&aside_dir).unwrap();
    std::fs::copy(&report.db_aside, aside_dir.join("app.db")).unwrap();
    assert_eq!(user_names(&aside_dir).await, vec!["a", "b"]);
}

#[tokio::test]
async fn restore_refuses_when_bind_is_taken() {
    let env = restore_env();
    let pool = backend::db::open(&env.config.server.data_dir)
        .await
        .unwrap();
    add_user(&pool, "a").await;
    backup::run_once(&pool, &env.paths, 2, T).await.unwrap();
    pool.close().await;
    let before = std::fs::read(env.paths.data_dir.join("app.db")).unwrap();

    let held = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let mut config = env.config.clone();
    config.server.bind = held.local_addr().unwrap().to_string();
    let err = backup::restore::restore(&config, "latest", T + 1)
        .await
        .unwrap_err();
    assert!(format!("{err:#}").contains("stop it first"), "{err:#}");
    assert_eq!(
        std::fs::read(env.paths.data_dir.join("app.db")).unwrap(),
        before
    );
    assert!(env.paths.uploads_dir.exists());
}

#[tokio::test]
async fn restore_refuses_foreign_marker() {
    let env = restore_env();
    let pool = backend::db::open(&env.config.server.data_dir)
        .await
        .unwrap();
    backup::run_once(&pool, &env.paths, 2, T).await.unwrap();
    pool.close().await;
    std::fs::File::create(
        env.paths
            .backup_dir
            .join("nightjar-backup-0000000000000000.marker"),
    )
    .unwrap();

    let err = backup::restore::restore(&env.config, "latest", T + 1)
        .await
        .unwrap_err();
    assert!(
        format!("{err:#}").contains("belongs to another data dir"),
        "{err:#}"
    );
    assert!(env.paths.data_dir.join("app.db").exists());
    assert!(
        !dir_names(&env.paths.data_dir)
            .iter()
            .any(|n| n.contains("before-restore"))
    );
}

#[tokio::test]
async fn restore_rejects_unknown_name_and_missing_folder() {
    let env = restore_env();
    let pool = backend::db::open(&env.config.server.data_dir)
        .await
        .unwrap();

    // No backup folder yet: an error, and restore creates nothing there.
    let err = backup::restore::restore(&env.config, "latest", T)
        .await
        .unwrap_err();
    assert!(
        format!("{err:#}").contains("backup folder not found"),
        "{err:#}"
    );
    assert!(!env.paths.backup_dir.exists());

    backup::run_once(&pool, &env.paths, 2, T).await.unwrap();
    pool.close().await;
    let err = backup::restore::restore(&env.config, "app-20990101T000000Z.db", T + 1)
        .await
        .unwrap_err();
    assert!(
        format!("{err:#}").contains("app-20990101T000000Z.db"),
        "{err:#}"
    );
    assert!(
        !dir_names(&env.paths.data_dir)
            .iter()
            .any(|n| n.contains("before-restore"))
    );
}

#[tokio::test]
async fn restore_into_a_missing_data_dir() {
    let env = restore_env();
    let pool = backend::db::open(&env.config.server.data_dir)
        .await
        .unwrap();
    add_user(&pool, "a").await;
    std::fs::write(env.paths.uploads_dir.join(U1), b"one").unwrap();
    backup::run_once(&pool, &env.paths, 2, T).await.unwrap();
    pool.close().await;
    // A fresh checkout or a new disk: no data dir at all (uploads live inside it).
    std::fs::remove_dir_all(&env.paths.data_dir).unwrap();

    let report = backup::restore::restore(&env.config, "latest", T + 100)
        .await
        .unwrap();

    assert_eq!(report.uploads_aside, None);
    assert_eq!(report.uploads_restored, 1);
    assert_eq!(user_names(&env.paths.data_dir).await, vec!["a"]);
    assert_eq!(dir_names(&env.paths.uploads_dir), vec![U1.to_string()]);
}

#[tokio::test]
async fn restore_moves_wal_and_shm_aside() {
    let env = restore_env();
    let pool = backend::db::open(&env.config.server.data_dir)
        .await
        .unwrap();
    add_user(&pool, "a").await;
    backup::run_once(&pool, &env.paths, 2, T).await.unwrap();
    pool.close().await;
    // Closing the pool checkpoints and removes these; put stray ones back.
    let data = &env.paths.data_dir;
    std::fs::write(data.join("app.db-wal"), b"wal bytes").unwrap();
    std::fs::write(data.join("app.db-shm"), b"shm bytes").unwrap();

    let now = T + 100;
    backup::restore::restore(&env.config, "latest", now)
        .await
        .unwrap();
    let stamp = backup::names::format_stamp(now);

    assert_eq!(
        std::fs::read(data.join(format!("app.db.{stamp}-before-restore-wal"))).unwrap(),
        b"wal bytes"
    );
    assert_eq!(
        std::fs::read(data.join(format!("app.db.{stamp}-before-restore-shm"))).unwrap(),
        b"shm bytes"
    );
    assert!(!data.join("app.db-wal").exists());
    assert!(!data.join("app.db-shm").exists());
    assert_eq!(user_names(data).await, vec!["a"]);
}

#[tokio::test]
async fn run_once_prunes_even_when_the_uploads_sync_copies_nothing() {
    let env = restore_env();
    let pool = backend::db::open(&env.config.server.data_dir)
        .await
        .unwrap();
    backup::run_once(&pool, &env.paths, 1, T).await.unwrap();
    let stats = backup::run_once(&pool, &env.paths, 1, T + 100)
        .await
        .unwrap();
    pool.close().await;
    assert_eq!(stats.new_uploads, 0);
    assert_eq!(stats.pruned_db, 1);
    let names: Vec<String> = dir_names(&env.paths.db_dir());
    assert_eq!(names, vec![backup::names::db_name(T + 100)]);
}
