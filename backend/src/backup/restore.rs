//! `--restore`: puts a backup copy in place of the live data. Nothing is ever
//! deleted: the current database files and uploads folder are renamed aside.

use std::path::{Path, PathBuf};

use anyhow::{Context, bail};

use super::{db_copy, names, uploads};
use crate::config::Config;
use crate::uploads::valid_name;

#[derive(Debug)]
pub struct RestoreReport {
    pub copy: String,
    pub db_aside: PathBuf,
    pub uploads_aside: Option<PathBuf>,
    pub uploads_restored: usize,
}

/// Refuses a backup folder tagged by another data dir. Unlike a backup run it
/// never creates the marker (or the folder).
fn check_marker(backup_dir: &Path, data_dir: &Path) -> anyhow::Result<()> {
    let ours = names::marker_name(data_dir)?;
    for entry in std::fs::read_dir(backup_dir)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if name.starts_with("nightjar-backup-") && name.ends_with(".marker") && name != ours {
            bail!(
                "backup folder belongs to another data dir: {}",
                backup_dir.display()
            );
        }
    }
    Ok(())
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut s = path.as_os_str().to_owned();
    s.push(suffix);
    PathBuf::from(s)
}

/// Restores `which` (`latest` or an exact `app-<stamp>.db` name).
pub async fn restore(config: &Config, which: &str, now: i64) -> anyhow::Result<RestoreReport> {
    let paths = super::paths(config).context("--restore needs a [backup] section")?;
    if !paths.backup_dir.is_dir() {
        bail!("backup folder not found: {}", paths.backup_dir.display());
    }
    check_marker(&paths.backup_dir, &paths.data_dir)?;

    let bind = &config.server.bind;
    match std::net::TcpListener::bind(bind) {
        Ok(listener) => drop(listener),
        Err(_) => bail!("the server is running on {bind}: stop it first"),
    }

    let db_dir = paths.db_dir();
    let copies =
        db_copy::list_copies(&db_dir).with_context(|| format!("listing {}", db_dir.display()))?;
    let copy = if which == "latest" {
        copies
            .last()
            .map(|(_, name)| name.clone())
            .with_context(|| format!("no database copies in {}", db_dir.display()))?
    } else {
        copies
            .iter()
            .find(|(_, name)| name == which)
            .map(|(_, name)| name.clone())
            .with_context(|| format!("no such database copy: {which}"))?
    };
    let copy_path = db_dir.join(&copy);
    db_copy::quick_check(&copy_path)
        .await
        .with_context(|| format!("the copy {copy} is damaged"))?;

    let stamp = names::format_stamp(now);
    let live_db = paths.data_dir.join("app.db");
    let db_aside = paths
        .data_dir
        .join(format!("app.db.{stamp}-before-restore"));
    let mut db_moves = Vec::new();
    for suffix in ["", "-wal", "-shm"] {
        let from = with_suffix(&live_db, suffix);
        if from.exists() {
            db_moves.push((from, with_suffix(&db_aside, suffix)));
        }
    }
    let uploads_name = paths
        .uploads_dir
        .file_name()
        .context("uploads dir has no name")?
        .to_string_lossy()
        .into_owned();
    let uploads_target = paths
        .uploads_dir
        .with_file_name(format!("{uploads_name}.{stamp}-before-restore"));
    let uploads_present = paths.uploads_dir.exists();

    // Renaming onto an existing path could replace something: refuse first.
    for to in db_moves
        .iter()
        .map(|(_, to)| to)
        .chain(uploads_present.then_some(&uploads_target))
    {
        if to.exists() {
            bail!("{} already exists: try again in a second", to.display());
        }
    }

    let uploads_backup = paths.uploads_backup();
    let uploads_dir = paths.uploads_dir.clone();
    let data_dir = paths.data_dir.clone();
    let target = uploads_target.clone();
    let uploads_restored = tokio::task::spawn_blocking(move || {
        let mut moved: Vec<String> = Vec::new();
        let result = (|| -> anyhow::Result<usize> {
            std::fs::create_dir_all(&data_dir).context("creating the data dir")?;
            for (from, to) in &db_moves {
                std::fs::rename(from, to)
                    .with_context(|| format!("moving {} aside", from.display()))?;
                moved.push(format!("{} -> {}", from.display(), to.display()));
            }
            let part = data_dir.join(format!("app.db.{}.part", super::unique_tag()));
            let put = std::fs::copy(&copy_path, &part)
                .and_then(|_| std::fs::rename(&part, data_dir.join("app.db")));
            if let Err(e) = put {
                let _ = std::fs::remove_file(&part);
                return Err(e).context("copying the backup database into place");
            }
            if uploads_present {
                std::fs::rename(&uploads_dir, &target)
                    .context("moving the uploads folder aside")?;
                moved.push(format!("{} -> {}", uploads_dir.display(), target.display()));
            }
            std::fs::create_dir_all(&uploads_dir).context("creating the uploads folder")?;
            let mut count = 0;
            if uploads_backup.is_dir() {
                for entry in std::fs::read_dir(&uploads_backup)? {
                    let entry = entry?;
                    let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                        continue;
                    };
                    if valid_name(&name)
                        && entry.file_type().is_ok_and(|t| t.is_file())
                        && uploads::copy_one(&uploads_backup, &uploads_dir, &name)
                            .with_context(|| format!("restoring upload {name}"))?
                    {
                        count += 1;
                    }
                }
            }
            Ok(count)
        })();
        result.map_err(|e| {
            if moved.is_empty() {
                e
            } else {
                e.context(format!(
                    "restore stopped half way; nothing was deleted. Moved aside: {}",
                    moved.join("; ")
                ))
            }
        })
    })
    .await
    .context("restore task failed")??;

    Ok(RestoreReport {
        copy,
        db_aside,
        uploads_aside: uploads_present.then_some(uploads_target),
        uploads_restored,
    })
}
