//! Copies uploads into the backup folder once, and prunes them only after no
//! kept database copy can refer to them (tracked in a small local state file).

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::uploads::valid_name;

const STATE_FILE: &str = "backup-state.json";

/// For each backup upload the server no longer has: the unix time it was first
/// seen missing.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct State {
    #[serde(default)]
    pub missing_since: BTreeMap<String, i64>,
}

/// Valid upload names listed in `dir`, skipping entries that vanish mid-listing.
fn list_names(dir: &Path) -> io::Result<BTreeSet<String>> {
    let mut names = BTreeSet::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if !valid_name(&name) {
            continue;
        }
        match entry.file_type() {
            Ok(t) if t.is_file() => {
                names.insert(name);
            }
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(names)
}

/// Copies `name` from `src_dir` to `dst_dir` through `<name>.<tag>.part`.
/// Returns `false` when the source is gone.
pub(crate) fn copy_one(src_dir: &Path, dst_dir: &Path, name: &str) -> io::Result<bool> {
    let part = dst_dir.join(format!("{name}.{}.part", super::unique_tag()));
    match std::fs::copy(src_dir.join(name), &part) {
        Ok(_) => {}
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            return if e.kind() == io::ErrorKind::NotFound {
                Ok(false)
            } else {
                Err(e)
            };
        }
    }
    if let Err(e) = std::fs::rename(&part, dst_dir.join(name)) {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    Ok(true)
}

pub fn sync(uploads_dir: &Path, backup_uploads: &Path) -> io::Result<usize> {
    std::fs::create_dir_all(backup_uploads)?;
    let have = list_names(backup_uploads)?;
    let mut copied = 0;
    for name in list_names(uploads_dir)? {
        if have.contains(&name) {
            continue;
        }
        // Still missing from the backup, so the next run retries it.
        match copy_one(uploads_dir, backup_uploads, &name) {
            Ok(true) => copied += 1,
            Ok(false) => {}
            Err(e) => tracing::warn!("backup: copying upload {name}: {e}"),
        }
    }
    Ok(copied)
}

pub fn load_state(data_dir: &Path) -> State {
    match std::fs::read(data_dir.join(STATE_FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
            tracing::warn!("backup state file is unreadable, starting empty: {e}");
            State::default()
        }),
        Err(e) if e.kind() == io::ErrorKind::NotFound => State::default(),
        Err(e) => {
            tracing::warn!("backup state file is unreadable, starting empty: {e}");
            State::default()
        }
    }
}

pub fn save_state(data_dir: &Path, state: &State) -> io::Result<()> {
    let temp = data_dir.join(format!("{STATE_FILE}.{}.part", super::unique_tag()));
    let json = serde_json::to_vec_pretty(state).map_err(io::Error::other)?;
    std::fs::write(&temp, json)?;
    if let Err(e) = std::fs::rename(&temp, data_dir.join(STATE_FILE)) {
        let _ = std::fs::remove_file(&temp);
        return Err(e);
    }
    Ok(())
}

pub fn prune(
    uploads_dir: &Path,
    backup_uploads: &Path,
    state: &mut State,
    oldest_kept: Option<i64>,
    now: i64,
) -> io::Result<usize> {
    let in_backup = list_names(backup_uploads)?;
    state
        .missing_since
        .retain(|name, _| in_backup.contains(name));
    let mut deleted = 0;
    for name in &in_backup {
        // An unreadable source is treated as present: never delete on doubt.
        if uploads_dir.join(name).try_exists().unwrap_or(true) {
            state.missing_since.remove(name);
            continue;
        }
        let since = *state.missing_since.entry(name.clone()).or_insert(now);
        if oldest_kept.is_some_and(|oldest| since < oldest) {
            match std::fs::remove_file(backup_uploads.join(name)) {
                Ok(()) => deleted += 1,
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
            state.missing_since.remove(name);
        }
    }
    Ok(deleted)
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    fn dirs() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let up = t.path().join("up");
        let bk = t.path().join("bk");
        std::fs::create_dir(&up).unwrap();
        std::fs::create_dir(&bk).unwrap();
        (t, up, bk)
    }

    #[test]
    fn sync_copies_each_upload_once() {
        let (_t, up, bk) = dirs();
        std::fs::write(up.join(A), b"one").unwrap();
        std::fs::write(up.join(B), b"two").unwrap();
        std::fs::write(up.join("x.part"), b"p").unwrap();
        std::fs::write(up.join("readme.txt"), b"r").unwrap();
        assert_eq!(sync(&up, &bk).unwrap(), 2);
        assert_eq!(sync(&up, &bk).unwrap(), 0);
        assert_eq!(std::fs::read(bk.join(A)).unwrap(), b"one");
        assert_eq!(std::fs::read(bk.join(B)).unwrap(), b"two");
        assert_eq!(std::fs::read_dir(&bk).unwrap().count(), 2);
    }

    #[test]
    fn sync_warns_and_continues_when_one_file_cannot_be_copied() {
        let (_t, up, bk) = dirs();
        std::fs::write(up.join(A), b"one").unwrap();
        std::fs::write(up.join(B), b"two").unwrap();
        // A directory with the upload's name blocks the final rename of A only.
        std::fs::create_dir(bk.join(A)).unwrap();
        assert_eq!(sync(&up, &bk).unwrap(), 1);
        assert_eq!(std::fs::read(bk.join(B)).unwrap(), b"two");
        assert!(bk.join(A).is_dir());
        assert!(
            std::fs::read_dir(&bk).unwrap().all(|e| !e
                .unwrap()
                .file_name()
                .to_string_lossy()
                .ends_with(".part"))
        );
    }

    #[test]
    fn leftover_state_temp_is_swept_by_remove_stale() {
        let t = tempfile::tempdir().unwrap();
        let leftover = t.path().join(format!("{STATE_FILE}.1-1.part"));
        std::fs::write(&leftover, b"{}").unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(2 * 3600);
        std::fs::File::options()
            .write(true)
            .open(&leftover)
            .unwrap()
            .set_modified(old)
            .unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        assert_eq!(
            super::super::db_copy::remove_stale(t.path(), now).unwrap(),
            1
        );
        assert!(!leftover.exists());
    }

    #[test]
    fn sync_skips_a_file_removed_after_listing() {
        let (_t, up, bk) = dirs();
        assert!(!copy_one(&up, &bk, A).unwrap());
        assert_eq!(std::fs::read_dir(&bk).unwrap().count(), 0);
    }

    #[test]
    fn prune_waits_for_the_oldest_kept_copy() {
        let (_t, up, bk) = dirs();
        std::fs::write(bk.join(A), b"x").unwrap();
        let mut st = State::default();
        assert_eq!(prune(&up, &bk, &mut st, Some(100), 200).unwrap(), 0);
        assert_eq!(st.missing_since.get(A), Some(&200));
        assert_eq!(prune(&up, &bk, &mut st, Some(150), 300).unwrap(), 0);
        assert_eq!(st.missing_since.get(A), Some(&200));
        assert!(bk.join(A).exists());
        assert_eq!(prune(&up, &bk, &mut st, Some(201), 400).unwrap(), 1);
        assert!(!bk.join(A).exists());
        assert!(st.missing_since.is_empty());
    }

    #[test]
    fn prune_deletes_nothing_without_a_kept_copy() {
        let (_t, up, bk) = dirs();
        std::fs::write(bk.join(A), b"x").unwrap();
        let mut st = State::default();
        st.missing_since.insert(A.into(), 1);
        assert_eq!(prune(&up, &bk, &mut st, None, 999).unwrap(), 0);
        assert!(bk.join(A).exists());
    }

    #[test]
    fn prune_forgets_a_name_that_came_back() {
        let (_t, up, bk) = dirs();
        std::fs::write(up.join(A), b"x").unwrap();
        std::fs::write(bk.join(A), b"x").unwrap();
        let mut st = State::default();
        st.missing_since.insert(A.into(), 10);
        st.missing_since.insert(B.into(), 10); // not in the backup any more
        assert_eq!(prune(&up, &bk, &mut st, Some(1000), 500).unwrap(), 0);
        assert!(st.missing_since.is_empty());
        assert!(bk.join(A).exists());
    }

    #[test]
    fn state_round_trips_and_survives_garbage() {
        let t = tempfile::tempdir().unwrap();
        let mut st = State::default();
        st.missing_since.insert(A.into(), 42);
        save_state(t.path(), &st).unwrap();
        assert_eq!(load_state(t.path()), st);
        std::fs::write(t.path().join(STATE_FILE), "not json").unwrap();
        assert_eq!(load_state(t.path()), State::default());
    }
}
