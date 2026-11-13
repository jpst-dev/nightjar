//! Consistent copies of the live SQLite database (`VACUUM INTO`), publishing
//! through a `.part` file, pruning old copies and opening a database without
//! running migrations.

use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use anyhow::{Context, bail};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{ConnectOptions, SqlitePool};

use super::names::{db_name, parse_db_name};

/// A `.part` or temp file older than this is a leftover of a dead run.
const STALE_AFTER_SECS: i64 = 3600;

/// Runs `PRAGMA quick_check` on `path` through a read-only connection.
/// Anything but a single `ok` row is an error naming the result.
pub(crate) async fn quick_check(path: &Path) -> anyhow::Result<()> {
    let mut conn = SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .connect()
        .await
        .with_context(|| format!("opening {} for the integrity check", path.display()))?;
    let rows: Result<Vec<String>, sqlx::Error> = sqlx::query_scalar("PRAGMA quick_check")
        .fetch_all(&mut conn)
        .await;
    // Close first: Windows will not let the file be renamed or removed while open.
    let _ = sqlx::Connection::close(conn).await;
    let rows = rows.context("running quick_check")?;
    if rows.len() == 1 && rows[0] == "ok" {
        Ok(())
    } else {
        bail!("quick_check failed: {}", rows.join("; "));
    }
}

fn remove_if_present(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Writes a consistent copy of the database to `db_dir/app-<stamp>.db`.
/// Returns the file name and its size in bytes.
pub async fn snapshot(
    pool: &SqlitePool,
    data_dir: &Path,
    db_dir: &Path,
    now: i64,
) -> anyhow::Result<(String, u64)> {
    let pid = super::unique_tag();
    let temp = data_dir.join(format!("backup-{pid}.tmp.db"));
    let name = db_name(now);
    let part = db_dir.join(format!("{name}.{pid}.part"));
    let final_path = db_dir.join(&name);

    let result = copy_and_publish(pool, &temp, &part, &final_path).await;
    // Whatever happened, leave neither the temp file nor a half-written .part.
    tokio::task::spawn_blocking(move || {
        let _ = remove_if_present(&temp);
        let _ = remove_if_present(&part);
    })
    .await
    .context("cleanup task failed")?;
    Ok((name, result?))
}

async fn copy_and_publish(
    pool: &SqlitePool,
    temp: &Path,
    part: &Path,
    final_path: &Path,
) -> anyhow::Result<u64> {
    {
        let temp = temp.to_path_buf();
        tokio::task::spawn_blocking(move || remove_if_present(&temp))
            .await
            .context("remove task failed")?
            .context("removing an old temp copy")?;
    }
    let temp_str = temp
        .to_str()
        .context("temp path is not valid UTF-8")?
        .to_owned();
    sqlx::query("VACUUM INTO ?")
        .bind(temp_str)
        .execute(pool)
        .await
        .context("VACUUM INTO")?;
    quick_check(temp).await?;

    let (temp, part, final_path) = (
        temp.to_path_buf(),
        part.to_path_buf(),
        final_path.to_path_buf(),
    );
    tokio::task::spawn_blocking(move || -> std::io::Result<u64> {
        let bytes = std::fs::copy(&temp, &part)?;
        std::fs::rename(&part, &final_path)?;
        Ok(bytes)
    })
    .await
    .context("copy task failed")?
    .context("publishing the copy")
}

/// The `app-*.db` copies in `db_dir`, oldest first.
pub fn list_copies(db_dir: &Path) -> std::io::Result<Vec<(i64, String)>> {
    let mut copies = Vec::new();
    for entry in std::fs::read_dir(db_dir)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if let Some(stamp) = parse_db_name(&name) {
            copies.push((stamp, name));
        }
    }
    copies.sort();
    Ok(copies)
}

/// Deletes all but the newest `keep` copies; returns how many were removed.
pub fn prune_copies(db_dir: &Path, keep: usize) -> std::io::Result<usize> {
    prune_listed(db_dir, &list_copies(db_dir)?, keep)
}

/// A copy that another process already removed is not an error.
fn prune_listed(db_dir: &Path, copies: &[(i64, String)], keep: usize) -> std::io::Result<usize> {
    let excess = copies.len().saturating_sub(keep);
    for (_, name) in &copies[..excess] {
        remove_if_present(&db_dir.join(name))?;
    }
    Ok(excess)
}

/// The file's modification time in unix seconds (`i64::MIN` before the
/// epoch), or `None` when the entry vanished meanwhile.
fn modified_secs(path: &Path) -> std::io::Result<Option<i64>> {
    // A real stat: a directory entry's cached metadata would not notice a removal.
    match std::fs::metadata(path).and_then(|m| m.modified()) {
        Ok(t) => Ok(Some(match t.duration_since(UNIX_EPOCH) {
            Ok(d) => d.as_secs() as i64,
            Err(_) => i64::MIN,
        })),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Removes `*.part` and `backup-*.tmp.db` files modified more than an hour
/// before `now`; returns how many were removed.
pub fn remove_stale(dir: &Path, now: i64) -> std::io::Result<usize> {
    let mut removed = 0;
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_leftover =
            name.ends_with(".part") || (name.starts_with("backup-") && name.ends_with(".tmp.db"));
        if !is_leftover {
            continue;
        }
        match entry.file_type() {
            Ok(t) if t.is_file() => {}
            Ok(_) => continue,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e),
        }
        let Some(modified) = modified_secs(&entry.path())? else {
            continue;
        };
        if now.saturating_sub(modified) > STALE_AFTER_SECS {
            remove_if_present(&entry.path())?;
            removed += 1;
        }
    }
    Ok(removed)
}

/// Opens an existing `app.db` (WAL, foreign keys, 5 s busy timeout) without
/// creating it and without running migrations.
pub async fn open_existing(data_dir: &Path) -> anyhow::Result<SqlitePool> {
    let path: PathBuf = data_dir.join("app.db");
    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(false)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5));
    SqlitePoolOptions::new()
        .connect_with(options)
        .await
        .with_context(|| format!("opening {}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::time::SystemTime;

    async fn add_user(pool: &SqlitePool, name: &str) {
        sqlx::query(
            "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES (?, 'x', 0, 1)",
        )
        .bind(name)
        .execute(pool)
        .await
        .unwrap();
    }

    async fn count_users(pool: &SqlitePool) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(pool)
            .await
            .unwrap()
    }

    fn touch(dir: &Path, name: &str) {
        File::create(dir.join(name)).unwrap();
    }

    fn file_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[tokio::test]
    async fn snapshot_is_a_readable_copy() {
        let data = tempfile::tempdir().unwrap();
        let backups = tempfile::tempdir().unwrap();
        let pool = crate::db::open(data.path()).await.unwrap();
        add_user(&pool, "ana").await;

        // Another connection holds an uncommitted write while we copy.
        let mut writer = pool.acquire().await.unwrap();
        sqlx::query("BEGIN IMMEDIATE")
            .execute(&mut *writer)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('bia', 'x', 0, 1)",
        )
        .execute(&mut *writer)
        .await
        .unwrap();

        let now = 1_700_000_000;
        let (name, bytes) = snapshot(&pool, data.path(), backups.path(), now)
            .await
            .unwrap();
        assert_eq!(name, db_name(now));
        assert!(bytes > 0);
        sqlx::query("ROLLBACK").execute(&mut *writer).await.unwrap();
        drop(writer);

        assert_eq!(file_names(backups.path()), vec![name.clone()]);
        assert!(
            file_names(data.path())
                .iter()
                .all(|n| !n.ends_with(".tmp.db")),
            "temp file left"
        );

        let copy_dir = tempfile::tempdir().unwrap();
        std::fs::copy(backups.path().join(&name), copy_dir.path().join("app.db")).unwrap();
        let copy = open_existing(copy_dir.path()).await.unwrap();
        assert_eq!(count_users(&copy).await, 1);
    }

    #[tokio::test]
    async fn quick_check_rejects_a_corrupt_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.db");
        std::fs::write(&path, vec![0x42u8; 8192]).unwrap();
        assert!(quick_check(&path).await.is_err());
    }

    #[test]
    fn prune_keeps_the_newest() {
        let dir = tempfile::tempdir().unwrap();
        for stamp in 1..=5 {
            touch(dir.path(), &db_name(stamp));
        }
        touch(dir.path(), "notes.txt");
        let part = format!("{}.1.part", db_name(9));
        touch(dir.path(), &part);

        assert_eq!(prune_copies(dir.path(), 3).unwrap(), 2);
        let left: Vec<i64> = list_copies(dir.path())
            .unwrap()
            .into_iter()
            .map(|(s, _)| s)
            .collect();
        assert_eq!(left, vec![3, 4, 5]);
        assert!(dir.path().join("notes.txt").exists());
        assert!(dir.path().join(&part).exists());
    }

    #[test]
    fn prune_ignores_a_copy_removed_by_someone_else() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), &db_name(2));
        touch(dir.path(), &db_name(3));
        // Listed a moment ago, removed by another process since.
        let listed = vec![(1, db_name(1)), (2, db_name(2)), (3, db_name(3))];
        assert_eq!(prune_listed(dir.path(), &listed, 1).unwrap(), 2);
        assert_eq!(file_names(dir.path()), vec![db_name(3)]);
    }

    #[test]
    fn modified_secs_is_none_for_a_vanished_file() {
        let dir = tempfile::tempdir().unwrap();
        touch(dir.path(), "x.part");
        let path = dir.path().join("x.part");
        assert!(modified_secs(&path).unwrap().is_some());
        std::fs::remove_file(&path).unwrap();
        assert_eq!(modified_secs(&path).unwrap(), None);
    }

    #[test]
    fn stale_part_files_are_removed_and_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let old_part = format!("{}.1.part", db_name(1));
        let fresh_part = format!("{}.2.part", db_name(2));
        touch(dir.path(), &old_part);
        touch(dir.path(), &fresh_part);
        touch(dir.path(), "backup-7.tmp.db");

        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let old = SystemTime::now() - Duration::from_secs(2 * 3600);
        for name in [old_part.as_str(), "backup-7.tmp.db"] {
            File::options()
                .write(true)
                .open(dir.path().join(name))
                .unwrap()
                .set_modified(old)
                .unwrap();
        }

        assert_eq!(remove_stale(dir.path(), now).unwrap(), 2);
        assert!(!dir.path().join(&old_part).exists());
        assert!(!dir.path().join("backup-7.tmp.db").exists());
        assert!(dir.path().join(&fresh_part).exists());
        assert!(list_copies(dir.path()).unwrap().is_empty());
    }

    #[tokio::test]
    async fn open_existing_does_not_migrate_or_create() {
        let empty = tempfile::tempdir().unwrap();
        assert!(open_existing(empty.path()).await.is_err());
        assert!(!empty.path().join("app.db").exists());

        let data = tempfile::tempdir().unwrap();
        let pool = crate::db::open(data.path()).await.unwrap();
        sqlx::query(
            "DELETE FROM _sqlx_migrations WHERE version = (SELECT MAX(version) FROM _sqlx_migrations)",
        )
        .execute(&pool)
        .await
        .unwrap();
        let before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM _sqlx_migrations")
            .fetch_one(&pool)
            .await
            .unwrap();
        pool.close().await;

        let reopened = open_existing(data.path()).await.unwrap();
        let after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM _sqlx_migrations")
            .fetch_one(&reopened)
            .await
            .unwrap();
        assert_eq!(before, after);
    }
}
