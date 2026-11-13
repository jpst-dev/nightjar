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
