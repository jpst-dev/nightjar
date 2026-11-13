# Server Backups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The backend copies its SQLite database (daily, 30 kept) and its uploads (once each) to a backup folder
while it runs, and can restore a copy with `--restore`.

**Architecture:** A new module `backend/src/backup/` (names, database copy, uploads sync, restore, scheduler). The
database is copied with `VACUUM INTO` through a pool, checked with `PRAGMA quick_check`, then published into the
backup folder through a `.part` file and a rename. A tokio task checks hourly. Two CLI flags in `main.rs`:
`--backup-now`, `--restore <latest|name>`.

**Tech Stack:** Rust 2024, tokio, sqlx 0.9 (sqlite), serde/serde_json, sha2 + hex, tempfile (tests). No new crate.

**Spec:** `docs/superpowers/specs/2026-11-13-server-backups-design.md` (read it first). Spec amendment: the
"SQLite backup" bullet in `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`.

## Global Constraints

- No new dependency (crate or feature). No migration (the main session owns `0008`). No API, app or schema change.
- Backend changes stay isolated: new files under `backend/src/backup/`, plus `pub mod backup;` in `lib.rs`, the
  `[backup]` section in `config.rs`, and the CLI/spawn hook in `main.rs`. Touch nothing else in `src/`.
- Never a raw copy of a live database. Never read a backup file during a backup run (list, write, delete only).
- Restore never deletes: it renames the current database files and the current uploads dir aside.
- Only names the module creates are ever deleted: `app-<stamp>.db`, `<32 hex>` (via `uploads::valid_name`),
  `*.part`, `backup-<pid>.tmp.db`.
- Timestamps: UTC, `YYYYMMDDTHHMMSSZ` (e.g. `20261113T040000Z`), from unix seconds; no date crate.
- Logs and identifiers in English; follow the neighbouring style (`uploads.rs`: `now: i64` arguments, blocking file
  work on `spawn_blocking`, quiet removal of already-gone files).
- Build and test with `CARGO_TARGET_DIR` set to the main checkout's backend cache
  (`C:\Users\João Teixeira\Documents\www\discord-clone\backend\target\agent`): the running `backend.exe` locks the
  default `target\debug`, and Windows App Control blocks build scripts in a fresh cache (`os error 4551`).
- Tests never touch `data\main`, the real OneDrive folder or the running servers.
- Stopping or starting the local stack (Task 7) needs the user's ok first; the main session may be using it.

## Review Focus

1. **Two processes at once** (`--backup-now` while the server's own run is going): no shared temp names, a
   vanished file is not an error, the state file is written by rename. Test: `run_once_twice_in_parallel_succeeds`
   (Task 5).
2. **The backup folder belongs to another data dir** (test and definitive configs pointing at one folder): refuse,
   delete nothing. Test: `run_once_refuses_foreign_marker` (Task 5) and `restore_refuses_foreign_marker` (Task 6).
3. **A crash mid-copy** leaves `.part` / `backup-*.tmp.db` files: the next run removes the old ones and never lists a
   `.part` as a copy. Test: `stale_part_files_are_removed_and_ignored` (Task 3).
4. **Restore while the server runs**: refused before anything moves. Test: `restore_refuses_when_bind_is_taken`
   (Task 6).
5. **An upload removed between listing and copy** (the sweep runs in parallel): skipped, the run still succeeds.
   Test: `sync_skips_a_file_removed_after_listing` (Task 4).

---

### Task 1: `[backup]` config section

**Files:**
- Modify: `backend/src/config.rs` (struct, `load`, `validate`, tests)
- Modify: `backend/config.example.toml` (commented section at the end)

**Interfaces:**
- Produces: `pub struct BackupConfig { pub dir: PathBuf, pub keep: usize, pub interval_hours: u64 }`
  (`Debug, Clone, Deserialize`); `Config.backup: Option<BackupConfig>` (missing section → `None`).

- [ ] **Step 1: Write the failing tests** in `config.rs` `mod tests`:
  - `backup_section_is_optional`: `example().backup.is_none()`.
  - `relative_backup_dir_resolves_against_config_dir`: same shape as
    `relative_uploads_dir_resolves_against_config_dir`, with `[backup] dir = "./bk"` → `<config dir>/bk`.
  - `rejects_invalid_backup_values`: `keep = 0` → `Err("backup.keep must be >= 1")`; `interval_hours = 0` →
    `Err("backup.interval_hours must be >= 1")`; `dir == server.data_dir` → `Err("backup.dir must not be the data dir")`;
    `dir = uploads.dir.join("x")` → `Err("backup.dir must not be inside uploads.dir")`.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --lib config` → the new tests fail to compile.
- [ ] **Step 3: Implement.** `load` resolves a relative `backup.dir` like `uploads.dir`. `validate` adds the four
  checks with those exact messages (compare paths with `Path::starts_with` on the paths as loaded; no canonicalize).
  `config.example.toml` gets, commented out:
  ```toml
  # Automatic backups (plan 5, docs/superpowers/specs/2026-11-13-server-backups-design.md). Off without this section.
  # [backup]
  # dir = "./backups"      # absolute, or relative to this file's folder; never the data dir or inside uploads.dir
  # keep = 30              # database copies kept
  # interval_hours = 24    # a new copy when the newest one is at least this old
  ```
- [ ] **Step 4: Run** the same command → all `config` tests pass.
- [ ] **Step 5: Commit** `feat(backup): optional [backup] config section`.

### Task 2: Names, timestamps, marker, due check

**Files:**
- Create: `backend/src/backup/mod.rs` (module doc + `pub mod` lines; grows in Task 5), `backend/src/backup/names.rs`
- Modify: `backend/src/lib.rs` (`pub mod backup;`)

**Interfaces:**
- Produces (in `backup::names`):
  - `pub fn format_stamp(secs: i64) -> String` and `pub fn parse_stamp(s: &str) -> Option<i64>` (inverse; rejects
    anything but the exact 16-char form and invalid dates).
  - `pub fn db_name(secs: i64) -> String` → `app-<stamp>.db`; `pub fn parse_db_name(name: &str) -> Option<i64>`.
  - `pub fn marker_name(data_dir: &Path) -> std::io::Result<String>` → `nightjar-backup-<16 hex>.marker`, hex =
    first 16 of SHA-256 over the UTF-8 of `std::fs::canonicalize(data_dir)`'s display string.
  - `pub fn ensure_marker(backup_dir: &Path, data_dir: &Path) -> anyhow::Result<()>`: creates `backup_dir`, lists
    `nightjar-backup-*.marker`; none → create ours (empty file); ours → ok; any other → `bail!("backup folder belongs
    to another data dir: {backup_dir}")`.
  - `pub fn is_due(newest: Option<i64>, now: i64, interval_hours: u64) -> bool`: `None` → true; else
    `now - newest >= interval_hours * 3600`.

- [ ] **Step 1: Write the failing unit tests** in `names.rs`:
  - `format_stamp(0) == "19700101T000000Z"`, `format_stamp(1_794_542_400) == "20261113T040000Z"`,
    a leap day `format_stamp(951_782_400) == "20000229T000000Z"`; `parse_stamp` round-trips those three and a sweep
    of `0..=4_102_444_800` in steps of 86_399.
  - `parse_stamp` rejects `"20261313T000000Z"`, `"20261113T040000"`, `"20261113t040000Z"`, `""`.
  - `parse_db_name("app-20261113T040000Z.db") == Some(1_794_542_400)`; `None` for `"app-20261113T040000Z.db.123.part"`
    and `"app.db"`.
  - `is_due(None, 0, 24)`; `!is_due(Some(0), 86_399, 24)`; `is_due(Some(0), 86_400, 24)`.
  - `marker_is_created_then_accepted_then_foreign_refused` (tempdir: two data dirs, one backup dir).
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --lib backup::names` → fails to compile.
- [ ] **Step 3: Implement.** Dates: days-from-civil / civil-from-days (Howard Hinnant's algorithms) on `i64`.
- [ ] **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `feat(backup): backup names, UTC stamps and folder marker`.

### Task 3: Database copy and pruning

**Files:**
- Create: `backend/src/backup/db_copy.rs`

**Interfaces:**
- Consumes: `names::{db_name, parse_db_name}`.
- Produces (in `backup::db_copy`):
  - `pub async fn snapshot(pool: &SqlitePool, data_dir: &Path, db_dir: &Path, now: i64) -> anyhow::Result<(String, u64)>`:
    `VACUUM INTO ?` (bound path) to `data_dir/backup-<pid>.tmp.db` (removed first if present), `quick_check` it on a
    read-only connection (anything but a single `ok` row → error naming the result), copy to
    `db_dir/<db_name(now)>.<pid>.part`, rename into place, remove the temp file. Returns (name, bytes).
  - `pub fn list_copies(db_dir: &Path) -> std::io::Result<Vec<(i64, String)>>`: `app-*.db` only, sorted oldest first.
  - `pub fn prune_copies(db_dir: &Path, keep: usize) -> std::io::Result<usize>`: deletes all but the newest `keep`.
  - `pub fn remove_stale(dir: &Path, now: i64) -> std::io::Result<usize>`: removes `*.part` and
    `backup-*.tmp.db` entries modified more than 3600 s before `now`.
  - `pub async fn open_existing(data_dir: &Path) -> anyhow::Result<SqlitePool>`: `app.db` with WAL, foreign keys,
    5 s busy timeout, `create_if_missing(false)`, **no migrations**.

- [ ] **Step 1: Write the failing tests** (`#[tokio::test]`, tempdirs; database made with `crate::db::open` and one
  `INSERT INTO users` like the other tests' fixtures, or `register_admin` style raw SQL):
  - `snapshot_is_a_readable_copy`: the copy exists as `app-<stamp>.db`, no `.part` left, the temp file is gone, a
    pool on the copy reads the same `users` count; written while another connection holds an open write transaction
    on the source (`BEGIN IMMEDIATE` + insert, not committed) and the copy does not contain the uncommitted row.
  - `prune_keeps_the_newest`: five names with stamps 1..5 plus `notes.txt` and a `.part`; `prune_copies(dir, 3)`
    returns 2, leaves stamps 3,4,5, `notes.txt` and the `.part`.
  - `stale_part_files_are_removed_and_ignored`: an old `.part` (set mtime with `File::set_modified`) is removed, a
    fresh one stays, `list_copies` never returns either.
  - `open_existing_does_not_migrate_or_create`: on an empty dir → error; on a database whose
    `_sqlx_migrations` lacks the last row, the row count is unchanged after `open_existing`.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --lib backup::db_copy` → fails.
- [ ] **Step 3: Implement** (file copies on `spawn_blocking`).
- [ ] **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `feat(backup): consistent database copy with VACUUM INTO and pruning`.

### Task 4: Uploads sync, pruning and state file

**Files:**
- Create: `backend/src/backup/uploads.rs`

**Interfaces:**
- Consumes: `crate::uploads::valid_name`.
- Produces (in `backup::uploads`):
  - `pub fn sync(uploads_dir: &Path, backup_uploads: &Path) -> std::io::Result<usize>`: copies each valid-named
    regular file of `uploads_dir` that `backup_uploads` does not list, through `<name>.<pid>.part` + rename; a source
    gone (`NotFound`) is skipped. Returns the number copied.
  - `pub struct State { pub missing_since: BTreeMap<String, i64> }` (serde), stored at `data_dir/backup-state.json`;
    `pub fn load_state(data_dir) -> State` (missing or unreadable → empty, warn on unreadable),
    `pub fn save_state(data_dir, &State) -> std::io::Result<()>` (temp file + rename).
  - `pub fn prune(uploads_dir, backup_uploads, state: &mut State, oldest_kept: Option<i64>, now: i64) -> std::io::Result<usize>`:
    for each valid name in `backup_uploads`: present in `uploads_dir` → drop from state; absent and not in state →
    insert `now`; absent with `since < oldest_kept` → delete the backup file and the entry. Entries for names no
    longer in `backup_uploads` are dropped. `oldest_kept == None` → delete nothing.

- [ ] **Step 1: Write the failing tests:**
  - `sync_copies_each_upload_once`: 2 valid files + `x.part` + `readme.txt` → returns 2; second call returns 0;
    contents equal.
  - `sync_skips_a_file_removed_after_listing`: call the per-file copy helper on a name that no longer exists → `Ok`
    without a copy (expose the helper as `pub(crate) fn copy_one(...) -> io::Result<bool>`).
  - `prune_waits_for_the_oldest_kept_copy`: backup has `a`, server has none; `prune(..., Some(100), now=200)` → 0
    deleted, state `a=200`; `prune(..., Some(150), 300)` → 0; `prune(..., Some(201), 400)` → 1, file gone, state empty.
  - `prune_forgets_a_name_that_came_back`: state `a=10`, `a` present on the server → state empty, file kept.
  - `state_round_trips_and_survives_garbage`: save/load equal; a file with `not json` loads as empty.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --lib backup::uploads` → fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `feat(backup): copy uploads once and prune them after the oldest kept copy`.

### Task 5: One run, the hourly task and `--backup-now`

**Files:**
- Modify: `backend/src/backup/mod.rs`, `backend/src/main.rs`
- Create: `backend/tests/backup.rs`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces (in `backup`):
  - `pub struct Paths { pub data_dir: PathBuf, pub uploads_dir: PathBuf, pub backup_dir: PathBuf }`;
    `impl Paths { pub fn db_dir(&self) -> PathBuf /* backup_dir/db */; pub fn uploads_backup(&self) -> PathBuf /* backup_dir/uploads */ }`;
    `pub fn paths(config: &Config) -> Option<Paths>`.
  - `#[derive(Debug, Default, PartialEq)] pub struct RunStats { pub db_name: String, pub db_bytes: u64, pub new_uploads: usize, pub pruned_db: usize, pub pruned_uploads: usize }`.
  - `pub async fn run_once(pool: &SqlitePool, paths: &Paths, keep: usize, now: i64) -> anyhow::Result<RunStats>`:
    marker → `remove_stale` (db dir, uploads backup, data dir) → `snapshot` → `sync` → `prune_copies` → load state,
    `prune` with the oldest remaining copy, save state.
  - `pub fn log_line(stats: &RunStats) -> String` →
    `backup done: db {db_name} ({db_bytes} bytes), {new_uploads} new uploads, pruned {pruned_db} db copies and {pruned_uploads} uploads`.
  - `pub fn spawn(state: AppState)`: no `[backup]` → `info!("backups off: no [backup] section")` and return. Else a
    task with `tokio::time::interval(3600 s)`, `MissedTickBehavior::Delay`, first tick immediate; each tick: newest
    from `list_copies` (a listing error counts as "due"), `is_due` → `run_once` → `info!(log_line)`, or
    `error!("backup failed: {e:#}")`.
- `main.rs`: `--backup-now` and `--restore <which>` (Task 6 fills restore; this task only parses it if convenient),
  mutually exclusive with each other and `--reset-password` (`bail!("--backup-now, --restore and --reset-password
  are exclusive")`). `--backup-now` runs after `validate`, before `db::open`: `paths()` or
  `bail!("--backup-now needs a [backup] section")`, `open_existing`, `run_once(.., now())`, prints `log_line`, exits.
  The server path calls `backend::backup::spawn(state.clone())` next to `spawn_sweeper`.

- [ ] **Step 1: Write the failing integration tests** in `backend/tests/backup.rs` (using `common::TestApp::spawn_with`
  with `c.backup = Some(BackupConfig { dir: c.server.data_dir.join("backups"), keep: 2, interval_hours: 24 })`, and
  `common::register_admin`; uploads made by writing valid-named files into `uploads.dir`):
  - `run_once_copies_db_and_uploads`: stats has `new_uploads == 1`, `pruned_db == 0`; `db/<db_name>` exists; the
    marker exists; a second run at `now + 1` has `new_uploads == 0`.
  - `run_once_keeps_only_keep_copies`: three runs at `t`, `t+1`, `t+2` → two copies left, `pruned_db == 1` on the third.
  - `run_once_refuses_foreign_marker`: a `nightjar-backup-0000000000000000.marker` in the folder → `Err` containing
    `belongs to another data dir`; no `db/` copy written.
  - `run_once_twice_in_parallel_succeeds`: `tokio::join!` two `run_once` at different `now` → both `Ok`, two copies.
  - `log_line` exact string for a fixed `RunStats`.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --test backup` → fails.
- [ ] **Step 3: Implement** `mod.rs` and the `main.rs` hook.
- [ ] **Step 4: Run** `--test backup` → pass; then manual: with a tempdir config copy of `config.example.toml`
  (`api_secret` set, `data_dir`/`uploads.dir`/`backup.dir` under the tempdir; create the database with
  `--reset-password nobody`, which opens and migrates it, then exits 1), run
  `backend --config <tmp> --backup-now` twice → two log lines, the second with `0 new uploads`.
- [ ] **Step 5: Commit** `feat(backup): hourly backup task and --backup-now`.

### Task 6: Restore

**Files:**
- Create: `backend/src/backup/restore.rs`
- Modify: `backend/src/main.rs` (`--restore`), `backend/tests/backup.rs`

**Interfaces:**
- Consumes: `Paths`, `names::*`, `db_copy::list_copies`, the quick-check helper from Task 3 (make it
  `pub(crate) async fn quick_check(path: &Path) -> anyhow::Result<()>`).
- Produces: `pub async fn restore(config: &Config, which: &str, now: i64) -> anyhow::Result<RestoreReport>`;
  `pub struct RestoreReport { pub copy: String, pub db_aside: PathBuf, pub uploads_aside: Option<PathBuf>, pub uploads_restored: usize }`.
  Order: `paths()` or bail → marker check → `std::net::TcpListener::bind(&config.server.bind)` fails →
  `bail!("the server is running on {bind}: stop it first")` (drop the listener at once) → pick the copy (`latest` =
  newest of `list_copies`; else an exact `app-<stamp>.db` name; none → bail) → `quick_check` the copy → rename
  `app.db`, `app.db-wal`, `app.db-shm` (those present) to `app.db.<stamp(now)>-before-restore[-wal|-shm]` → copy the
  backup to `app.db` (through `.part` + rename) → rename the uploads dir (if present) to
  `<uploads dir name>.<stamp(now)>-before-restore` beside it, create an empty uploads dir, copy every valid-named
  backup upload into it.
  `main.rs`: `--restore` runs after `validate` and before `db::open`, prints
  `restored {copy}; old database at {db_aside}; old uploads at {uploads_aside or "none"}; {n} uploads restored; start the stack`.

- [ ] **Step 1: Write the failing tests** in `backend/tests/backup.rs` (a config built from `config.example.toml`
  like `common` does, `server.bind = "127.0.0.1:0"`, database via `db::open`, pool closed before restore):
  - `restore_round_trip`: user A + upload `u1` → `run_once` → user B + upload `u2` → close pool → `restore(.., "latest")`
    → reopened database has A only; `uploads/` holds `u1` only; the aside uploads dir holds `u1` and `u2`;
    `app.db.<stamp>-before-restore` exists and has A and B.
  - `restore_refuses_when_bind_is_taken`: hold a `TcpListener` on `127.0.0.1:0`, set `server.bind` to its address →
    `Err` containing `stop it first`; `app.db` untouched (same bytes).
  - `restore_refuses_foreign_marker` and `restore_rejects_unknown_name` (`"app-20990101T000000Z.db"` → `Err`, nothing
    moved).
- [ ] **Step 2: Run** `--test backup` → fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the whole suite: `cargo fmt --manifest-path backend/Cargo.toml -- --check`,
  `cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings`,
  `cargo test --manifest-path backend/Cargo.toml` → all pass.
- [ ] **Step 5: Commit** `feat(backup): --restore moves the current data aside and restores a copy`.

### Task 7: Configs, end-to-end check on the test stack, docs, results

**Files:**
- Modify (git-ignored, user-approved 2026-11-13): main checkout `backend\config.e2e.local.toml`
  (`[backup] dir = "./data/e2e/backups"`, `keep = 30`, `interval_hours = 24`) and `backend\config.local.toml`
  (`dir = 'C:\Users\João Teixeira\OneDrive\Nightjar\backups'`, same numbers); create that OneDrive folder (empty).
- Modify: `backend/README.md` (new "Backups" section: config, what a run does, `--backup-now`, restore steps, the
  OneDrive "Liberar espaço" step), `CLAUDE.md` (a short "Backups" note), `docs/plans/2026-11-07-roadmap.md` (row 5
  status).
- Create: `docs/plans/2026-11-13-plan-backups-results.md`.

- [ ] **Step 1:** Edit the two configs (show the diff of the `[backup]` lines only; never print secrets).
- [ ] **Step 2: Ask the user** before touching the stack (the main session may be using it). With the ok:
  `deploy\stop-local.ps1`, build the branch backend into the agent cache, start LiveKit + the branch backend with
  `-Config backend\config.e2e.local.toml` (the branch binary, not `target\debug`).
- [ ] **Step 3: End-to-end check (test stack only):** with `e2e.ps1` tokens: post a text message and an image in a
  test channel → the startup log shows `backup done:`; post a second message and a second image → stop the backend
  → `--restore latest` with the test config → start → the first message and image are there, the second are not;
  `data\e2e\app.db.<stamp>-before-restore` and `data\e2e\uploads.<stamp>-before-restore` exist. Also
  `--backup-now` while the test backend runs → `backup done:`. Record outputs.
- [ ] **Step 4:** Stop the test stack and start the definitive one (`deploy\start-local.ps1`, today's binary) so it is
  running at the end; confirm `curl.exe -s http://127.0.0.1:3100/api/setup` answers.
- [ ] **Step 5:** README, CLAUDE.md note, roadmap row, results doc (test outputs, the e2e check, user steps left:
  merge, rebuild + restart the definitive backend, mark the OneDrive folder "Liberar espaço", check the first
  `backup done:` line and the files in OneDrive).
- [ ] **Step 6:** Final `fmt` / `clippy` / `test` run, output in the results doc. **Commit** `docs(backup): results,
  README and notes`. Leave the branch for the user to merge.
