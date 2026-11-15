# Plan: first close-to-tray notice (audit N10)

Approved: orquestrador, provisional, 2026-11-14. Spec: `docs/superpowers/specs/2026-11-14-tray-notice-design.md`.
Branch `feature/tray-notice` from `main` `afbd688`, worktree `.claude\worktrees\tray-notice`. App only (Rust): no
backend change, no migration, no new dependency, no new crate feature, no page change.

**Rust checks** run in `app/src-tauri`, with
`CARGO_TARGET_DIR=C:\Users\João Teixeira\Documents\www\discord-clone\app\src-tauri\target`. They are `cargo test`,
`cargo clippy --all-targets -- -D warnings` and `cargo fmt --check`.

**App checks** run in `app/`: `npm run check` and `npm run build`.

Nobody runs the app, shows a real toast or starts a server.

## Task 1: the decision and the marker (TDD)

New module `app/src-tauri/src/tray_notice.rs`:

- **The decision.** `decide(hide, dry_run, installed, decided, marker) -> Step`, the spec's table (D4).
  - `Step` is `Nothing`, `DryRun`, `NotInstalled` or `Show`.
  - `Seen` is `Absent`, `Shown` or `Unreadable`. It is passed lazily (a closure), so the marker is read only when
    the table needs it.
- **The marker.** `read_seen(path)` and `write_shown(path)`:
  - a file that is not found is `Absent`;
  - any other read error is `Unreadable`;
  - the write creates the dir.
- **The texts.** `title(name)` and `body(in_call)`, D5.

Steps:

1. Write the tests first:
   - the table row by row;
   - the marker read is never called for `Exit`, dry run, not installed or decided;
   - the file round trip in a temp dir (absent, then shown after a write; a dir in its place is `Unreadable`);
   - the texts verbatim, with the test build's name too, and both bodies under the 300-character cut.
2. Run `cargo test tray_notice`. RED: it must not compile, or the tests must fail.
3. Implement until it is green.
4. Commit `feat(app): tray notice decision and marker (N10)`.

## Task 2: wiring and guard tests

- `notify.rs`: `toast_field`, `dry_run`, `DRY_RUN_ENV` and `BODY_MAX_CHARS`/`TITLE_MAX_CHARS` become `pub(crate)`
  (same values).
- `tray_notice::TrayNotice`, the managed state:
  - `decided: AtomicBool`;
  - `marker: Option<PathBuf>`;
  - `installed: bool`, which is `!tauri::is_dev()` and `is_installed(exe dir)`.

  It is made in `setup` before the tray. `after_hide(app, in_call)` runs the table and logs. On `Show` it writes
  the marker first, then shows the toast:
  - the title and body go through `toast_field`;
  - no sound;
  - no extra.
- `tray.rs`:
  - `Tray::in_call()` reads the stored `TrayState` (`Call` or `Muted`);
  - the `Hide` arm of `on_window_event` calls `tray_notice::after_hide(app, in_call)` after `window.hide()`;
  - the `Exit` arm does not.
- Guard tests, in `tray_notice.rs`, written before the wiring (RED):
  - `tray.rs` calls `after_hide` only inside the `Hide` arm, after the hide;
  - `tray_notice.rs` has no `.extra(`, `.sound(`, `show_main`, `set_focus`, `SendInput` and no
    `request_user_attention`;
  - the toast without `channel_id` is ignored by `notify::channel_of` (an `ActionPerformed` like the one the plugin
    builds from our toast's data);
  - `lib.rs` manages `TrayNotice` before `tray::setup`.
- Commit `feat(app): first close-to-tray toast, once (N10)`.

## Task 3: checks and results

- Run every check above and copy the lines verbatim into `docs/plans/2026-11-14-plan-tray-notice-results.md`. The
  file also has the RED lines, the decisions and "For the live test".
- Commit `docs: tray notice results (N10)`.
