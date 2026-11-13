//! Automatic backups of the SQLite database and the uploads folder.

pub mod db_copy;
pub mod names;
pub mod restore;
pub mod uploads;

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use anyhow::Context;
use sqlx::SqlitePool;
use tracing::{error, info};

use crate::config::Config;
use crate::state::AppState;

const TICK: Duration = Duration::from_secs(3600);

/// `<pid>-<n>`: unique per process and per call, so two runs (even in one
/// process) never share a temp or `.part` file.
pub(crate) fn unique_tag() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!(
        "{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

#[derive(Debug, Clone)]
pub struct Paths {
    pub data_dir: PathBuf,
    pub uploads_dir: PathBuf,
    pub backup_dir: PathBuf,
}

impl Paths {
    pub fn db_dir(&self) -> PathBuf {
        self.backup_dir.join("db")
    }

    pub fn uploads_backup(&self) -> PathBuf {
        self.backup_dir.join("uploads")
    }
}

/// `None` when the config has no `[backup]` section.
pub fn paths(config: &Config) -> Option<Paths> {
    let backup = config.backup.as_ref()?;
    Some(Paths {
        data_dir: config.server.data_dir.clone(),
        uploads_dir: config.uploads.dir.clone(),
        backup_dir: backup.dir.clone(),
    })
}

#[derive(Debug, Default, PartialEq)]
pub struct RunStats {
    pub db_name: String,
    pub db_bytes: u64,
    pub new_uploads: usize,
    pub pruned_db: usize,
    pub pruned_uploads: usize,
}

pub fn log_line(stats: &RunStats) -> String {
    format!(
        "backup done: db {} ({} bytes), {} new uploads, pruned {} db copies and {} uploads",
        stats.db_name, stats.db_bytes, stats.new_uploads, stats.pruned_db, stats.pruned_uploads
    )
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> anyhow::Result<T> + Send + 'static,
) -> anyhow::Result<T> {
    tokio::task::spawn_blocking(f)
        .await
        .context("backup task failed")?
}

/// One backup: marker, stale leftovers, database copy, database pruning,
/// uploads sync, uploads pruning.
/// The database copy comes before the uploads sync on purpose: every upload
/// the copy refers to is then already in the backup.
pub async fn run_once(
    pool: &SqlitePool,
    paths: &Paths,
    keep: usize,
    now: i64,
) -> anyhow::Result<RunStats> {
    let p = paths.clone();
    blocking(move || {
        names::ensure_marker(&p.backup_dir, &p.data_dir)?;
        std::fs::create_dir_all(p.db_dir()).context("creating the database backup folder")?;
        std::fs::create_dir_all(p.uploads_backup())
            .context("creating the uploads backup folder")?;
        // The server creates it at startup; `--backup-now` may run before that.
        std::fs::create_dir_all(&p.uploads_dir).context("creating the uploads folder")?;
        for dir in [p.db_dir(), p.uploads_backup(), p.data_dir.clone()] {
            db_copy::remove_stale(&dir, now)
                .with_context(|| format!("removing stale files in {}", dir.display()))?;
        }
        Ok(())
    })
    .await?;

    let (db_name, db_bytes) =
        db_copy::snapshot(pool, &paths.data_dir, &paths.db_dir(), now).await?;

    // Pruning right after the copy: a failing uploads sync never stops it.
    let p = paths.clone();
    let pruned_db =
        blocking(move || db_copy::prune_copies(&p.db_dir(), keep).context("pruning db copies"))
            .await?;

    let p = paths.clone();
    let new_uploads = blocking(move || {
        uploads::sync(&p.uploads_dir, &p.uploads_backup()).context("copying uploads")
    })
    .await?;

    let p = paths.clone();
    let pruned_uploads = blocking(move || {
        let oldest = db_copy::list_copies(&p.db_dir())
            .context("listing db copies")?
            .first()
            .map(|(stamp, _)| *stamp);
        let mut state = uploads::load_state(&p.data_dir);
        let pruned_uploads =
            uploads::prune(&p.uploads_dir, &p.uploads_backup(), &mut state, oldest, now)
                .context("pruning uploads")?;
        uploads::save_state(&p.data_dir, &state).context("saving the backup state")?;
        Ok(pruned_uploads)
    })
    .await?;

    Ok(RunStats {
        db_name,
        db_bytes,
        new_uploads,
        pruned_db,
        pruned_uploads,
    })
}

/// Starts the hourly backup task, or logs that backups are off.
pub fn spawn(state: AppState) {
    let (Some(paths), Some(cfg)) = (paths(&state.config), state.config.backup.clone()) else {
        info!("backups off: no [backup] section");
        return;
    };
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(TICK);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            // The first tick is immediate: that is the startup check.
            ticker.tick().await;
            let now = crate::now();
            let db_dir = paths.db_dir();
            let newest = tokio::task::spawn_blocking(move || {
                db_copy::list_copies(&db_dir)
                    .ok()
                    .and_then(|c| c.last().map(|(stamp, _)| *stamp))
            })
            .await
            .unwrap_or(None);
            if !names::is_due(newest, now, cfg.interval_hours) {
                continue;
            }
            match run_once(&state.pool, &paths, cfg.keep, now).await {
                Ok(stats) => info!("{}", log_line(&stats)),
                Err(e) => error!("backup failed: {e:#}"),
            }
        }
    });
}
