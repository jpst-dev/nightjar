# 0.2.2 — Profiles, Server Identity and Share Viewers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** each person gets a display name and a photo, the admin gives the server its own name and icon, and a
sharer sees and hears who starts or stops watching their share.

**Architecture:**
- **Backend:** migration `0008` (`users.display_name`, `users.avatar`, `profile_images`, `server_settings`); a
  `profile.rs` module (name rules, profile and server routes), a `profile_images.rs` module (256×256 images on the
  existing upload pipeline), a pure `viewers.rs` registry (like `online.rs`) fed by the voice presence changes and a
  new `watching` client message; new events `user_updated`, `server_updated`, `share_viewers`.
- **App:** the reducer keeps the new fields; one `shownName` rule and an `Avatar` photo everywhere a person shows;
  a crop editor shared by the profile dialog and the admin's server section; the watched list goes to the server
  over the WebSocket; an eye count in the dock and two new call sounds.

**Tech Stack:** Rust (axum, sqlx/SQLite, ts-rs), React 19 + TypeScript, vitest (node environment, no DOM; UI is
checked with `app/scripts/ui-shots.ps1`), PowerShell 7.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`, "Voice" → "Profiles, server identity and
share viewers (0.2.2; user decisions 2026-11-13)". Read it before any task; this plan argues from it.

**Base:** branch `feature/profiles` from `main` at `51a90d3`, in the worktree `.claude/worktrees/profiles`. In
parallel, the session "Automatic backup of the Nightjar server data" works on `claude/server-backup-d27705` and adds
a backend module plus small hooks in `main.rs`, `config.rs` and possibly `state.rs`: conflicts would be textual;
whoever merges second re-runs every check.

**Results file:** `docs/plans/2026-11-13-plan-0-2-2-results.md` (created in Task 1, completed in Task 10).

## Global Constraints

- **Dependencies:** none new (no crate, no npm package). Feather's `eye` icon is MIT and already credited in
  `app/public/licenses/`.
- **Schema:** exactly migration `0008` as in the spec (approved by the user with the design, 2026-11-13); LF line
  endings (`tests/migrations.rs` guards it).
- **API version stays 1.** Only fields, events, routes and one client message are added. Every JSON body goes
  through `ApiJson` (bad body → `400 invalid_body`); errors are `{"code": "..."}`; every read-then-write
  transaction uses `BEGIN IMMEDIATE`.
- **Exact values:** display name and server name 1–32 Unicode scalar values after trimming; refused characters:
  `char::is_control`, U+200B–U+200F, U+202A–U+202E, U+2060–U+2064, U+2066–U+2069, U+FEFF. Profile image: PNG,
  JPEG or WebP (never GIF), exactly 256×256, at most 262 144 bytes (256 KiB); codes `415 unsupported_media_type`,
  `413 upload_too_large`, `400 invalid_image_size`, `400 invalid_display_name`, `400 invalid_server_name`. App
  output: WebP quality 0.9, 256×256. Crop zoom 1×–4×. Viewer grace 15 s; `quiet` for 3 s after a share starts
  and 60 s after the server starts.
- **Bindings:** `api-types/` regenerated with `$env:UPDATE_API_TYPES=1; cargo test --manifest-path
  backend/Cargo.toml --test api_types` and committed; every new root type is added to `api::export_all`.
- **Lock order:** voice presence lock → viewers lock, never the reverse; never `.await` under either; events go to
  the hub while holding the lock that produced them (the `update_online` pattern).
- **Old apps and old servers:** the app tolerates a `hello_ok` without `server` / `share_viewers` and a `User`
  without `display_name` / `avatar` (a 0.2.2 app may meet a server not yet deployed).
- **UI text** in pt-BR from `app/src/copy.ts`, exactly as in this plan; code, identifiers, logs and commits in
  English.
- **Styling:** `app/src/ui/shell.css`, class-based on the tokens; no inline styles (the existing `avatarColor`
  background is the only one); the accent is never text; font sizes only from `--t-*` / `--d-*`; motion ≤ 200 ms;
  no border on in-flow elements (`ui/shell-css.test.ts`). New layers start below the title strip.
- **Sounds:** agent checks never play a sound (`NIGHTJAR_SOUNDS_DRY_RUN=1` / `VITE_NIGHTJAR_SOUNDS_DRY_RUN=1`; the
  harness scripts set both).
- **Rust in the worktree:** backend commands with `CARGO_TARGET_DIR` set to the main checkout's `backend\target`
  (Windows App Control, `os error 4551`).
- **Checks:** backend `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (each with
  `--manifest-path backend/Cargo.toml`); app `npm run check` in `app/`. Agent checks only on the test stack with
  test accounts; any windowed run needs the user's ok in chat after listing the open processes; only one backend
  at a time; leave the definitive stack running.
- **Commits:** one per task on `feature/profiles`, only after the user's ok in chat (asked once for this plan's
  task commits); never merge, push, deploy or delete a branch without asking.

## Review Focus

1. **A photo replaced while the hourly sweep runs** must keep the new file and remove the old one, never the
   reverse. Pinned in Task 2 by `sweep_keeps_profile_images_and_drops_replaced_ones`.
2. **A hand-made request** (a 256×256 GIF, a 4000×4000 PNG, 300 KB of WebP) must be refused before it becomes
   anyone's avatar. Pinned in Task 2 by `profile_image_refuses_gif_wrong_size_and_too_big`.
3. **A viewer's Wi-Fi blip** (connection closes and comes back within 15 s) must not make the sharer hear "parou"
   then "começou". Pinned in Task 4 by `reconnect_within_grace_sends_nothing`.
4. **A display name made only of invisible characters** must be refused, not stored as a blank-looking name.
   Pinned in Task 1 by `display_name_refuses_invisible_and_bidi`.
5. **The 0.2.2 app on a server not yet deployed** (or a photo that fails to load) must show logins and initials,
   not crash or show a broken image. Pinned in Task 5 by `hello_ok from an older server` and `avatar falls back to
   initials`; the load-failure fallback (`onError`, not reachable in static markup) is checked in Task 10 Step 2
   with an avatar whose file was removed.

---

### Task 1: Migration 0008, display names and `user_updated`

**Files:**
- Create: `backend/migrations/0008_profiles.sql`, `backend/src/profile.rs`,
  `docs/plans/2026-11-13-plan-0-2-2-results.md` (header, base commit, a "Tasks" list to fill in)
- Modify: `backend/src/api.rs`, `backend/src/lib.rs` (routes, `mod profile`), `backend/src/auth/session.rs:44-60`,
  `backend/src/auth/mod.rs` (register literal, login, `list_all`), `backend/src/users.rs` (`find`, `enable`),
  `api-types/*`
- Test: `backend/tests/profile.rs` (new), `backend/tests/migrations.rs`, unit tests in `profile.rs`

**Interfaces:**
- Produces: `api::User { id, username, is_admin, disabled, display_name: Option<String>, avatar: Option<String> }`;
  `api::UpdateProfileRequest { display_name: Option<String> }`; `ServerMessage::UserUpdated { user: User }`;
  `profile::clean_name(raw: Option<&str>, code: &'static str) -> Result<Option<String>, ApiError>` (Task 3 reuses
  it with `"invalid_server_name"`); `profile::load_user(pool, id) -> Result<Option<User>, sqlx::Error>` (one SELECT
  with all six columns; the other places that build a `User` use the same column list).

- [ ] **Step 1: Write the migration** `0008_profiles.sql`, verbatim from the spec's "Schema": `profile_images`
  first, then `ALTER TABLE users ADD COLUMN display_name TEXT NULL`, `ALTER TABLE users ADD COLUMN avatar TEXT NULL
  REFERENCES profile_images(name) ON DELETE SET NULL`, then `server_settings` and `INSERT INTO server_settings (id)
  VALUES (1)`.

- [ ] **Step 2: Failing tests**
  - `profile.rs` unit: `display_name_trims_and_clears` (`" Carlos "` → `Some("Carlos")`; `"   "`, `""`, `None` →
    `None`); `display_name_counts_scalar_values` (32 × `"é"` ok, 33 refused; `"👍"` × 32 ok);
    `display_name_refuses_invisible_and_bidi` (`"\u{200B}"`, `"a\u{202E}b"`, `"a\nb"`, `"\u{FEFF}x"`, `"a\u{2066}"` →
    `400 invalid_display_name`); `display_name_keeps_accents_spaces_emoji` (`"João Ninguém 🎮"` unchanged).
  - `tests/migrations.rs`: `migration_0008_adds_profiles` (columns exist and are NULL for an existing user;
    `server_settings` has exactly the row `id = 1` with NULL name and icon).
  - `tests/profile.rs`: `patch_profile_sets_and_clears_display_name` (204; `GET /api/me` and `GET /api/users`
    carry it; `null` clears); `patch_profile_broadcasts_user_updated` (a second user's WebSocket receives
    `user_updated` with the new `User`); `admin_removes_display_name` (`DELETE /api/users/{id}/display-name` → 204
    and `user_updated`; non-admin → 403; unknown id → 404); `hello_ok_users_carry_profile_fields`.

- [ ] **Step 3: Run them** — `cargo test --manifest-path backend/Cargo.toml profile migration_0008` → FAIL (missing
  module, columns, routes).

- [ ] **Step 4: Implement**
  - `api.rs`: the two `User` fields (`Option<String>`, ts `string | null`), `UpdateProfileRequest`, `UserUpdated`;
    add new root types to `export_all`.
  - `profile.rs`: `clean_name`; `update_me(State, AuthUser, ApiJson<UpdateProfileRequest>) -> Result<StatusCode,
    ApiError>` (UPDATE, `load_user`, `hub.send(UserUpdated)`, 204); `admin_clear_display_name(State, AdminUser,
    Path<String>) -> Result<StatusCode, ApiError>` (parse the id like `users::disable`; 404 when unknown).
  - Every `User` builder reads `display_name` and `avatar`; register's literal sets both `None`.
  - Routes: `PATCH /api/me/profile`, `DELETE /api/users/{id}/display-name`.

- [ ] **Step 5: Run** — `cargo test --manifest-path backend/Cargo.toml` → PASS; regenerate bindings; `cargo fmt
  --check`, `cargo clippy --all-targets -- -D warnings` clean. In `app/`, `npm run check` still passes: the
  reducer's exhaustive `never` check needs a case for every new `ServerMessage` variant, so Tasks 1, 3 and 4 each
  add a stub `case "<variant>": return state;` (marked `// Task 5`), which Task 5 replaces.

- [ ] **Step 6: Commit** — `feat(backend): display names and migration 0008`.

### Task 2: Profile images and the avatar routes

**Files:**
- Create: `backend/src/profile_images.rs`
- Modify: `backend/src/uploads.rs` (`receive` returns dimensions; `serve` and `sweep` read both tables),
  `backend/src/profile.rs` (avatar routes), `backend/src/lib.rs` (routes, `Method::PUT` in CORS
  `allow_methods`, line ~66)
- Test: `backend/tests/profile_images.rs` (new), `backend/tests/uploads.rs`

**Interfaces:**
- Consumes: `profile::load_user`, `UserUpdated` (Task 1).
- Produces: in `uploads.rs`, `pub(crate) struct Received { pub content_type: &'static str, pub size: u64, pub width:
  u32, pub height: u32 }` and `pub(crate) async fn receive(body, part, max_bytes) -> Result<Received, ApiError>`
  (`check_dimensions` returns `Result<Option<(u32, u32)>, ApiError>`); in `profile_images.rs`,
  `pub const PROFILE_IMAGE_SIDE: u32 = 256`, `pub const PROFILE_IMAGE_MAX_BYTES: u64 = 262_144`,
  `pub async fn store(state: &AppState, uploader_id: i64, req: Request) -> Result<StoredImage, ApiError>` (file in
  place and row inserted; returns `StoredImage { name: String }`), `pub async fn drop_image(conn: &mut
  SqliteConnection, name: &str)` (deletes the row inside the caller's transaction), `pub fn remove_file_later(dir,
  name)` (after commit). Task 3 uses all three for the icon.

- [ ] **Step 1: Failing tests** (`tests/profile_images.rs`, images built in the test with tiny valid headers
  like `tests/uploads.rs` does)
  - `put_avatar_sets_it_and_broadcasts` (`PUT /api/me/avatar` with a 256×256 PNG → 200 with the `User`;
    `avatar` is a 32-hex name; `GET /files/{name}` → 200 with `image/png`; `user_updated` received).
  - `profile_image_refuses_gif_wrong_size_and_too_big` (GIF 256×256 → 415; PNG 255×256 and 4000×4000 → `400
    invalid_image_size`; a body over 262 144 bytes → 413; no row and no file left behind in each case).
  - `replacing_avatar_drops_the_old_one` (second PUT: old row gone, old file gone, `/files/<old>` → 404).
  - `delete_avatar_clears_it` (`DELETE /api/me/avatar` → 204, `avatar` null, row and file gone);
    `admin_removes_avatar` (`DELETE /api/users/{id}/avatar` → 204; non-admin → 403).
  - `sweep_keeps_profile_images_and_drops_replaced_ones` (`uploads::sweep` at now + 2 h keeps the current
    avatar's file; a 32-hex file with no row in either table is removed).
  - `tests/uploads.rs` keeps passing unchanged (chat uploads still accept GIF and large images).

- [ ] **Step 2: Run** — FAIL.

- [ ] **Step 3: Implement**
  - `store`: Content-Length over the limit → 413 before reading; `receive` with `PROFILE_IMAGE_MAX_BYTES`; GIF →
    415; not 256×256 → `400 invalid_image_size`; then rename `.part` → name and INSERT into `profile_images`
    (same order and cleanup as `uploads::create`).
  - `PUT /api/me/avatar`: `store`, then `BEGIN IMMEDIATE`: read the old `avatar`, set the new one, `drop_image` the
    old one; commit; remove the old file; broadcast `UserUpdated`; 200 with the `User`. If the transaction fails,
    remove the new row and file.
  - `DELETE /api/me/avatar` and admin `DELETE /api/users/{id}/avatar`: same transaction with `NULL`.
  - `serve`: look the name up in `uploads`, then in `profile_images`. `sweep`: the recorded set is the union of
    both tables' names.

- [ ] **Step 4: Run** all backend checks → PASS; bindings regenerated if a type changed.

- [ ] **Step 5: Commit** — `feat(backend): profile images and avatars`.

### Task 3: Server identity

**Files:**
- Modify: `backend/src/profile.rs` (server routes), `backend/src/api.rs`, `backend/src/ws/mod.rs` (`hello_ok`),
  `backend/src/lib.rs`, `api-types/*`
- Test: `backend/tests/profile.rs`

**Interfaces:**
- Consumes: `clean_name` (Task 1), `profile_images::{store, drop_image, remove_file_later}` (Task 2).
- Produces: `api::ServerIdentity { name: Option<String>, icon: Option<String> }`; `api::UpdateServerRequest { name:
  Option<String> }`; `ServerMessage::ServerUpdated { server: ServerIdentity }`; `HelloOk.server: ServerIdentity`;
  `profile::load_server(pool) -> Result<ServerIdentity, sqlx::Error>`.

- [ ] **Step 1: Failing tests** — `server_name_set_and_cleared_by_admin` (`PATCH /api/server` → 204;
  `server_updated` broadcast; `hello_ok.server.name` matches; `null` clears); `server_name_rules` (`"\u{202E}x"` →
  `400 invalid_server_name`; 33 characters refused); `server_icon_put_and_delete` (`PUT /api/server/icon` with a
  256×256 WebP → 200 with `ServerIdentity`; replace drops the old file; `DELETE` clears it); `server_routes_need_admin`
  (each of the three → 403 for a member).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the three routes (`PATCH /api/server`, `PUT /api/server/icon`, `DELETE
  /api/server/icon`, all `AdminUser`), the `hello_ok.server` field (read with `load_server` in the handshake) and
  the event.
- [ ] **Step 4: Run** all backend checks → PASS; bindings regenerated.
- [ ] **Step 5: Commit** — `feat(backend): server name and icon`.

### Task 4: Share viewers registry

**Files:**
- Create: `backend/src/viewers.rs`
- Modify: `backend/src/api.rs` (`ClientMessage::Watching`, `ServerMessage::ShareViewers`, `HelloOk.share_viewers`),
  `backend/src/state.rs` (field `viewers: Arc<Mutex<Viewers>>`, `update_viewers`, `read_viewers`, and the call from
  `update_presence`), `backend/src/main.rs` and `backend/tests/common/mod.rs:72` (the `AppState` literals),
  `backend/src/ws/mod.rs` (dispatch, own-only filter, guard, snapshot), `api-types/*`
- Test: unit tests in `viewers.rs`, `backend/tests/viewers.rs` (new), `ws/mod.rs` unit tests

**Interfaces:**
- Consumes: `presence::PresenceChange::{Joined, Left, ShareStarted, ShareStopped}`, `online::ConnId`.
- Produces:
  ```rust
  pub const GRACE: Duration = Duration::from_secs(15);
  pub const QUIET_AFTER_SHARE: Duration = Duration::from_secs(3);
  pub const QUIET_AFTER_START: Duration = Duration::from_secs(60);
  pub struct Viewers { /* private */ }
  impl Viewers {
      pub fn new(server_started: Instant) -> Self;
      pub fn set_watching(&mut self, viewer: i64, conn: ConnId, sharer: i64, watching: bool, now: Instant) -> Vec<ServerMessage>;
      pub fn disconnect(&mut self, viewer: i64, conn: ConnId, now: Instant) -> Vec<ServerMessage>; // flags linger until now + GRACE
      pub fn expire(&mut self, now: Instant) -> Vec<ServerMessage>;
      pub fn presence_changed(&mut self, changes: &[PresenceChange], now: Instant) -> Vec<ServerMessage>;
      pub fn list_for(&self, sharer: i64) -> Vec<i64>; // sorted ids
  }
  ```
  `ClientMessage::Watching { user_id: i64, watching: bool }` (wire `{"type":"watching","user_id":…,"watching":…}`);
  `ServerMessage::ShareViewers { user_ids: Vec<i64>, quiet: bool, #[serde(skip)] #[ts(skip)] user_id: i64 }`;
  `HelloOk.share_viewers: Vec<i64>` (ts `Array<number>`).

The registry keeps its own mirror of the voice facts it needs (who is in which room, who shares and since when),
updated only by `presence_changed`; it never reads `Presence`. A sharer's list = distinct viewer ids ≠ sharer having
a live or lingering connection flag for that sharer, in the sharer's room, while the sharer shares. After every
mutation it recomputes the lists, compares each with the last one sent, and emits `ShareViewers` for each sharer
whose list changed. `quiet` = `now < server_started + 60 s` or `now < share_started + 3 s`, and always `true` for
the empty list emitted when a share stops. Recording `share_started` and clearing the last list happen on
`ShareStarted`; a share that starts with a non-empty list emits it (quiet).

- [ ] **Step 1: Failing unit tests** (`viewers.rs`, times as `t0 + Duration`, `t0` = server start, presence fed
  through `presence_changed`, all past the 60 s window unless named)
  - `viewer_in_same_room_counts_and_sharer_is_told` (join both, sharer `ShareStarted` at t0+100 s, viewer
    `watching` at t0+110 s → one `ShareViewers { user_ids: [v], quiet: false, user_id: sharer }`).
  - `flag_before_presence_counts_when_presence_arrives` (watching first, then `Joined` of the viewer → list `[v]`).
  - `sharer_in_another_room_not_counted`; `leaving_room_removes_at_once`; `watching_false_removes_at_once`.
  - `two_connections_count_once_and_leave_with_the_last`.
  - `reconnect_within_grace_sends_nothing` (disconnect conn 1 at t, new conn 2 sends `true` at t + 5 s, `expire` at
    t + 16 s → no message at all).
  - `disconnect_without_reconnect_removes_after_grace` (nothing at disconnect; `expire` at t + 15 s → `[]`, not
    quiet).
  - `share_stop_sends_empty_quiet_and_restart_restores_quietly` (stop → `[]`, quiet; `ShareStarted` again at s →
    `[v]`, quiet; a new viewer at s + 4 s → not quiet).
  - `updates_in_first_minute_are_quiet` (same as the first test at t0 + 30 s → quiet).
  - `list_for_is_sorted_and_excludes_sharer`.
- [ ] **Step 2: Failing integration tests** (`tests/viewers.rs`, presence through `webhook(...)` like
  `tests/online.rs`). The test `AppState` literal builds `Viewers::new(Instant::now().checked_sub(QUIET_AFTER_START
  + Duration::from_secs(1)).unwrap())`, so tests are outside the 60 s window without sleeping:
  `share_viewers_reaches_only_the_sharer` (a third user's socket never sees it); `hello_ok_carries_my_viewer_list`;
  `closing_the_viewer_socket_removes_after_grace` (close the viewer's socket, check nothing arrives within 1 s,
  then call `state.update_viewers(|v| v.expire(Instant::now() + GRACE))` and expect `[]` at the sharer).
  `ws/mod.rs` unit: `watching_frame_reaches_on_client`, `share_viewers_for_another_user_is_not_forwarded`.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement**
  - `state.rs`: `update_viewers` / `read_viewers` exactly like `update_online` / `read_online`; `update_presence`
    calls `self.update_viewers(|v| v.presence_changed(&changes, Instant::now()))` after sending its own events,
    still under the presence lock.
  - `ws/mod.rs`: dispatch `Watching` in `client_loop` next to `Idle`; `on_client` calls `set_watching`; add
    `ShareViewers` to the own-only filter; a `ViewersGuard` (like `OnlineGuard`) whose `Drop` calls `disconnect`
    and spawns `tokio::time::sleep(GRACE)` then `update_viewers(|v| v.expire(Instant::now()))` on the current
    runtime handle when one exists; `hello_ok.share_viewers = read_viewers(|v| v.list_for(user_id))`.
  - `main.rs` / test literal: `Viewers::new(Instant::now())`.
- [ ] **Step 5: Run** all backend checks → PASS; bindings regenerated.
- [ ] **Step 6: Commit** — `feat(backend): share viewers registry`.

### Task 5: App state, shown names and avatar photos

**Files:**
- Create: `app/src/state/people.ts` (+ `people.test.ts`)
- Modify: `app/src/state/reducer.ts` (+ test), `app/src/ui/Avatar.tsx`, `app/src/ui/shell-model.ts` (`displayName`,
  `initials` from the shown name, tile/card/channel models gain `photo`), `app/src/ui/people-model.ts`,
  `app/src/ui/ChatMessage.tsx` (`authorName`), `app/src/ui/ChatDeleteDialog.tsx`, `app/src/ui/ChatImageViewer.tsx`,
  `app/src/chat/notify.ts` callers in `Shell.tsx`, `app/src/ui/Shell.tsx` (own-user bar, fallback `me` literal,
  diagnostics person), `app/src/ui/AdminPage.tsx` + `admin-model.ts` (`splitUsers` order), every `Avatar` call site
  (`Sidebar.tsx`, `PeoplePanel.tsx`, `ChatMessage.tsx`, `ChatDeleteDialog.tsx`, `ChatImageViewer.tsx`,
  `ChatComposer.tsx`, `ChatBand.tsx`, `Home.tsx`, `ShareGrid.tsx`, `SharePlayer.tsx`, `Perch.tsx`, `AdminPage.tsx`),
  `app/src/ui/shell.css`

**Interfaces:**
- Consumes: bindings `User`, `ServerIdentity`, `ServerMessage` variants from Tasks 1–4.
- Produces:
  - `people.ts`: `shownName(u: { username: string; display_name?: string | null }): string` (display name when
    present, else login); `photoUrl(serverUrl: string, name: string | null | undefined): string | null`
    (`${serverUrl}/files/${name}`); `foldName(s: string): string` (lower case, NFD without combining marks — Task 6
    uses it).
  - `ServerState` gains `server: ServerIdentity` (default `{ name: null, icon: null }`) and `shareViewers: number[]`.
  - `Avatar` gains `photo?: string | null`: renders an `<img alt="" draggable={false}>` inside the same span when
    set, and falls back to the initials when the image fails to load (`onError` → local state).

- [ ] **Step 1: Failing tests**
  - `people.test.ts`: `shownName prefers the display name`; `shownName falls back to the login when null, empty or
    missing`; `photoUrl builds the files URL and is null without a name`; `foldName drops accents and case`
    (`"João"` → `"joao"`).
  - `reducer.test.ts`: `hello_ok from an older server` (no `server`, no `share_viewers`, users without the new
    fields → defaults, no throw); `user_updated replaces the user`; `user_updated for an unknown user adds it`;
    `server_updated sets the identity`; `share_viewers sets the list`; `hello_ok keeps share_viewers`.
  - Component (static markup): `avatar renders the photo` (an `img` with the src, initials not rendered);
    `avatar falls back to initials` (no photo → initials); `shell-model` / `people-model` existing tests updated so
    names come from `shownName` and order follows the shown name (pt-BR collation as today).
- [ ] **Step 2: Run** `npm run check` in `app/` → FAIL.
- [ ] **Step 3: Implement** the reducer cases and defaults; swap every name read to `shownName`; pass `photo` at
  every `Avatar` call site (view models carry it; components get `serverUrl` from where `imageSrc` gets it today);
  the chat author's name and the people column rows get `title="@<login>"`; CSS: `.avatar img` fills the circle
  (`object-fit: cover`, inherits the radius).
- [ ] **Step 4: Run** `npm run check` → PASS.
- [ ] **Step 5: Commit** — `feat(app): display names and avatar photos`.

### Task 6: Mention picker with both names

**Files:**
- Modify: `app/src/chat/mention-picker.ts` (+ test), `app/src/ui/ChatComposer.tsx:174-175, 286`
- Test: `app/src/chat/mention-picker.test.ts`

**Interfaces:**
- Consumes: `shownName`, `foldName` (Task 5).
- Produces: `PickerItem` user variant gains `shown: string`; filtering and order as below; insertion unchanged
  (`item.username`).

- [ ] **Step 1: Failing tests** — `picker matches the login prefix` (unchanged behavior); `picker matches a word of
  the display name` (user `cri` / "Carlos Souza": queries `car` and `sou` find it); `picker ignores accents in the
  display name` (`"João"` found by `jo`, `joa`); `picker sorts by shown name`; `picker inserts the login`
  (choosing "Carlos" inserts `@cri `).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** — a user matches when `username` starts with the query (case-insensitive) or any
  whitespace-separated word of `foldName(shown)` starts with `foldName(query)`. `mentionQuery`'s character class
  stays as it is (mentions are typed in login characters). The row shows `shown · @login` when the shown name
  differs from the login, else `@login`.
- [ ] **Step 4: Run** `npm run check` → PASS.
- [ ] **Step 5: Commit** — `feat(app): mention picker shows display names`.

### Task 7: Crop editor and profile dialog

**Files:**
- Create: `app/src/profile/crop.ts` (+ `crop.test.ts`), `app/src/profile/pick-image.ts` (+ test),
  `app/src/ui/CropEditor.tsx`, `app/src/ui/ProfileDialog.tsx`
- Modify: `app/src/lib/api.ts` (`putImage`, `updateProfile`, `deleteAvatar`, `adminClearAvatar`,
  `adminClearDisplayName`), `app/src/ui/Sidebar.tsx` (menu item), `app/src/ui/Shell.tsx` (dialog state),
  `app/src/ui/AdminPage.tsx` (`UsersCard` remove actions), `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Consumes: `Api` (existing), `checkImageFile`, `readImageSize`, `MAX_IMAGE_PIXELS` (`chat/image-file.ts`).
- Produces (Task 8 reuses `CropEditor` and `putImage`):
  - `crop.ts`: `type Crop = { zoom: number; x: number; y: number }` (zoom 1–4 over the cover scale; `x`, `y` = the
    image centre's offset from the mask centre, in mask pixels); `coverScale(imgW, imgH, mask): number`;
    `clampCrop(c: Crop, imgW, imgH, mask): Crop` (zoom into [1, 4], offsets so the image always covers the mask);
    `panBy(c, dx, dy, imgW, imgH, mask): Crop`; `zoomTo(c, zoom, imgW, imgH, mask): Crop` (keeps the mask centre's
    point fixed); `sourceRect(c, imgW, imgH, mask): { sx: number; sy: number; sw: number; sh: number }` (the image
    region drawn into the 256×256 output).
  - `pick-image.ts`: `pickImage(file: File): Promise<{ bitmap: ImageBitmap } | { error: "type" | "size" | "pixels"
    | "decode" }>` (PNG, JPEG, WebP or GIF by sniffed type; `MAX_IMAGE_BYTES` and `MAX_IMAGE_PIXELS` checked
    before `createImageBitmap`).
  - `CropEditor({ bitmap, mask: "circle" | "rounded", onCancel, onSave(blob: Blob) })`: drag pans, the range input
    zooms, arrows pan by 8 px, `+` / `-` zoom by 0.25; preview at the `md` and `xl` avatar sizes; "Salvar" draws
    `sourceRect` into a 256×256 canvas and calls `onSave` with `canvas.toBlob(…, "image/webp", 0.9)`.
  - `Api.putImage(path: "/api/me/avatar" | "/api/server/icon", blob: Blob): Promise<unknown>` (`PUT`, body = blob,
    `Content-Type` = `blob.type`).

- [ ] **Step 1: Failing tests**
  - `crop.test.ts`: `cover scale fills the mask` (800×400 into 256 → 0.64; 400×800 → 0.64);
    `clamp keeps the image covering the mask` (an offset beyond the edge is pulled back; zoom 0.5 → 1, 9 → 4);
    `zoom keeps the centre point` (zoom 1 → 2 at offset (10, 0) gives offset (20, 0));
    `source rect of a centred square image is the whole image`; `source rect of a portrait at zoom 2 is the
    middle half`.
  - `pick-image.test.ts`: `refuses other types`, `refuses over the byte limit`, `refuses over the pixel limit
    before decoding` (decoder stub never called).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**
  - Sidebar's status menu gains, after the statuses, "Editar perfil" (menu id type widened to `UserStatus |
    "profile"`).
  - `ProfileDialog`: photo (Avatar `xl`) with "Trocar foto" (file input → `pickImage` → `CropEditor` circle →
    `putImage("/api/me/avatar")`) and "Remover" (only with a photo); field "Nome de exibição" (max 32) with the hint;
    "Cancelar" / "Salvar" (saves the name only; the photo saves from the editor). Errors under the field / photo.
  - Admin `UsersCard`: for each user with a photo, "Remover foto"; with a display name, "Remover nome".
  - Copy (`copy.ts`), verbatim: `profile.edit` "Editar perfil", `profile.title` "Editar perfil",
    `profile.changePhoto` "Trocar foto", `profile.removePhoto` "Remover", `profile.nameLabel` "Nome de exibição",
    `profile.nameHint` "Login: @{login} · menções usam o login", `profile.cancel` "Cancelar", `profile.save`
    "Salvar", `profile.errors.invalidName` "Esse nome tem caracteres que não são aceitos.", `profile.errors.type`
    "Use uma imagem PNG, JPEG, WebP ou GIF.", `profile.errors.size` "A imagem passa de 25 MB.",
    `profile.errors.pixels` "A imagem passa de 50 megapixels.", `profile.errors.decode` "Não foi possível abrir essa
    imagem.", `crop.zoom` "Zoom", `crop.hint` "Arraste para posicionar", `admin.removePhoto` "Remover foto",
    `admin.removeName` "Remover nome".
- [ ] **Step 4: Run** `npm run check` → PASS.
- [ ] **Step 5: Commit** — `feat(app): profile dialog and crop editor`.

### Task 8: Server identity in the app

**Files:**
- Modify: `app/src/ui/AdminPage.tsx` (new `ServerCard` first), `app/src/ui/Sidebar.tsx:68-70`, `app/src/lib/api.ts`
  (`updateServer`, `deleteServerIcon`), `app/src/copy.ts`, `app/src/ui/shell.css`
- Test: `app/src/ui/Sidebar.test.tsx`, a static-markup test for `ServerCard`

**Interfaces:**
- Consumes: `CropEditor` (mask `"rounded"`), `Api.putImage("/api/server/icon")` (Task 7), `ServerState.server`,
  `photoUrl` (Task 5).

- [ ] **Step 1: Failing tests** — `sidebar shows the server name and icon`; `sidebar falls back to Nightjar and the
  logo` (null name and icon); `server card shows remove only with an icon`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** — Sidebar head: `<img className="side-icon" alt="">` (30 px, the logo tile's radius)
  when there is an icon, else `<Logo variant="tile" size={30} />`; `<h2>` = server name or `copy.appName`. Admin
  `ServerCard`: "Nome do servidor" field (max 32) with "Salvar", the icon with "Trocar ícone" / "Remover". Copy:
  `admin.server.title` "Servidor", `admin.server.nameLabel` "Nome do servidor", `admin.server.nameHint` "Aparece no
  topo da barra lateral. Em branco: Nightjar.", `admin.server.changeIcon` "Trocar ícone", `admin.server.removeIcon`
  "Remover", `admin.server.save` "Salvar", `admin.server.invalidName` "Esse nome tem caracteres que não são
  aceitos.". The login screen, tray and window title stay "Nightjar".
- [ ] **Step 4: Run** `npm run check` → PASS.
- [ ] **Step 5: Commit** — `feat(app): server name and icon`.

### Task 9: Share viewers in the app

**Files:**
- Create: `app/src/share/viewers.ts` (+ test)
- Modify: `app/src/lib/ws.ts` (+ test), `app/src/App.tsx` (expose `setWatching` like `setIdle`),
  `app/src/ui/Shell.tsx` (send the watched list; viewer sounds), `app/src/ui/Stage.tsx:206-212` (eye count),
  `app/src/ui/icons.tsx` (`eye`), `app/src/voice/call-sounds.ts`, `app/src/voice/poleiro.ts` (+ test),
  `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Consumes: `ServerState.shareViewers` (Task 5), `ClientMessage::Watching` and `ShareViewers` (Task 4),
  `CallView.watch.watched` (`voice/room.ts`).
- Produces: `connectEvents(...)` returns also `setWatching(ids: readonly number[]): void` (keeps the set; sends
  `{"type":"watching","user_id":id,"watching":true|false}` for each difference when the socket is ready; after every
  `hello_ok` re-sends `true` for the whole set); `viewerSound(prev: readonly number[], next: readonly number[],
  quiet: boolean): "viewerJoin" | "viewerLeave" | null`; `CallSound` gains `"viewerJoin" | "viewerLeave"`.

- [ ] **Step 1: Failing tests**
  - `viewers.test.ts`: `join when someone was added` (`[1]` → `[1, 2]`); `join wins when one left and one came`
    (`[1]` → `[2]`); `leave when someone left`; `nothing when quiet`; `nothing when unchanged`.
  - `ws.test.ts`: `setWatching sends only the differences`; `setWatching before hello is sent after hello`;
    `reconnect re-sends the whole set`.
  - `poleiro.test.ts`: `viewer sounds have patterns in both kinds`; `no two sounds share a pattern`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**
  - Shell: whenever `CallView.watch.watched` changes (and `[]` when out of a call), call `setWatching`; on each
    `share_viewers` server message, play `viewerSound(lastList, msg.user_ids, msg.quiet)` through the existing
    sound player and keep `lastList`; `hello_ok` sets `lastList` without a sound.
  - Patterns (`poleiro.ts`, `[semitones, at, velocity]`): `viewerJoin` `[[7, 0, 0.45], [14, 0.08, 0.4]]`,
    `viewerLeave` `[[14, 0, 0.4], [7, 0.08, 0.35]]` — softer and higher than join/leave; if either equals an
    existing pattern, shift both up 2 semitones.
  - Stage dock: when my share is live and `shareViewers.length > 0`, after the share button a `<span
    className="viewers" title=… aria-label=…>` with `<Icon name="eye" />` and the count. Copy: `stage.viewers`
    "Assistindo: {names}" (shown names joined with ", ").
- [ ] **Step 4: Run** `npm run check` → PASS.
- [ ] **Step 5: Commit** — `feat(app): share viewers count and sounds`.

### Task 10: Visual checks, deploy runbook and docs

**Files:**
- Modify: `docs/plans/2026-11-13-plan-0-2-2-results.md`, `CLAUDE.md` (a short "0.2.2" note), `backend/README.md`
  (the new routes if it lists them), `docs/plans/2026-11-07-roadmap.md` (a 0.2.2 row)

- [ ] **Step 1: Full checks** — backend fmt, clippy, test; app `npm run check`; `node design/tools/contrast.mjs
  --css app/src/theme/tokens.css`. Paste the outputs into the results file.
- [ ] **Step 2: Headless visual checks** on the test stack (backend with `-Config backend\config.e2e.local.toml`,
  test accounts only), `app/scripts/ui-shots.ps1 -Start -Clients 2` at 1280×800 and 960×600: the profile dialog,
  the crop editor (circle and rounded), avatars in the sidebar, chat, people column and share cards, the admin
  server card, the sidebar head with a name and icon and without, the dock eye count with two viewers (second
  client watching), and an avatar whose file was deleted from the test uploads folder (initials, no broken image).
  Screenshots in the scratchpad; findings in the results file. Restore the definitive stack.
- [ ] **Step 3: Deploy runbook in the results file** (run only with the user's ok): stop the stack; copy
  `backend\data\main\app.db` to `backend\data\main\app.db.<date>-before-0008`; build the backend release; start the
  definitive stack; check `/health` and the log line of migration 0008. The app release stays with the user
  (`deploy/release.ps1`, server first).
- [ ] **Step 4: Docs** — CLAUDE.md note (where the spec and results are; `profile_images` and `server_settings`;
  lock order presence → viewers; the 15 s grace and the quiet windows); roadmap row; in the results file, the
  pending M1 with the group on 0.2.2 (also the updater's M1, spec "Checks").
- [ ] **Step 5: Commit** — `docs(0.2.2): results, runbook and notes`.
