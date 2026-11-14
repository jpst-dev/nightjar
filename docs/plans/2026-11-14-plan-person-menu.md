# Person Menu and Voice Moderation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person menu (volume, "Silenciar para mim", profile, mention) opened from any listed person, plus admin voice moderation: persistent server mute/deafen enforced by LiveKit, move to another room (menu and drag and drop), and disconnect from the call.

**Architecture:** The backend stores `server_muted` / `server_deafened` on `users` (migration `0009`), carries them on `User`, issues LiveKit tokens without the blocked sources, and changes a live participant's permission with `update_participant` (re-applied on `participant_joined` and by the reconcile). Moves are asked of the person's own app with a per-user `voice_move` WebSocket message, with a 10 s server-side removal fallback. The app reads its own LiveKit permission to lock the mic/audio, joins listen-only, drops share audio, and renders one `PersonMenu` everywhere a person is listed.

**Tech Stack:** Rust (axum, sqlx/SQLite, tokio, ts-rs, `livekit-api 0.10.1`), React + TypeScript (vitest), `livekit-client`, Tauri 2.

**Spec:** `docs/superpowers/specs/2026-11-14-person-menu-design.md` (approved 2026-11-14, commit `1d65445`). Read it before any task; this plan argues from it.

**Branch / worktree:** `feature/person-menu` in `.claude/worktrees/person-menu`.

## Global Constraints

- UI text in pt-BR, exactly as written here and in the spec; code, identifiers, logs and commits in English. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **No new dependency** (no crate, no npm package, no new Cargo feature). `livekit-protocol` is not a direct dependency: proto values are used through type inference only, never named (see the module comment in `backend/src/media/livekit.rs`).
- Backend errors are always `{"code": "..."}`; every JSON-body route uses `ApiJson<T>` (bad body → `400 invalid_body`); read-then-write transactions use `BEGIN IMMEDIATE`.
- `API_VERSION_MIN`/`API_VERSION_MAX` stay `1`. Generated API types in `api-types/` are committed; regenerate with `$env:UPDATE_API_TYPES="1"; cargo test --test api_types` (from `backend/`), then unset it.
- Migration files are LF only (`tests/migrations.rs` checks).
- No `.await` while holding the presence lock or the viewers lock; lock order presence → viewers.
- App styling: class-based CSS in `app/src/ui/shell.css` on the tokens; font sizes only from `--t-*` / `--d-*`; motion ≤ 200 ms; no border on in-flow elements; the accent (gold) is never text; `--danger` for the server marks and the three moderation items. Any new fixed or full-window layer starts below the title strip (`--titlebar-h`). `"dragDropEnabled": false` stays.
- Every moderation permission check goes through one function: `can_moderate(&User) -> bool` (backend, `= user.is_admin`) and `canModerate(u: User): boolean` (app, `= u.is_admin`).
- Rust builds in the worktree: `CARGO_TARGET_DIR` = the main checkout's `backend\target` for `backend/` and `app\src-tauri\target` for `app/src-tauri/` (Windows App Control).
- Agent checks only on the test stack (`backend/config.e2e.local.toml`, `data/e2e`); agents never log into real accounts; leave the definitive stack running at the end of each block; never touch `tailscale serve`. Headless checks use `app/scripts/ui-shots.ps1` (sets the sound dry-run variables). Any check that starts a focus-taking window needs the user's ok in chat for that run.
- Commit on the branch freely; merge, push, deploy and the migration on the definitive database each need the user's ok in chat (Task 12).

## Review Focus

1. **A person dragged over the chat** must not open the image-drop overlay, and **a file dragged over the channel list** must not move anyone. → Task 11: `person drag is not a file drag` / `file drag is not a person drop`.
2. **An admin who server-muted themselves** must still find the unchecking box in their own menu (in a call or not). → Task 10: `own menu shows server boxes to an admin who carries a block`.
3. **A moderation change between the token and the join** (token issued unmuted, mute lands, then the participant joins) must still end muted. → Task 4: `mute_between_token_and_join_is_applied_on_join`.
4. **A `voice_move` that reaches a connection not in a call, one still connecting, or one already in the target room** must do nothing; only the in-call connection moves. → Task 11: `moveAction` table test.
5. **Lifting a block must not undo the person's own choice**: unmute by an admin keeps a self-muted person muted; removing server deafen while server mute stays keeps the mic blocked. → Task 7: `effectiveAudio` table test; Task 3: `undeafen_keeps_server_mute`.

---

### Task 1: Migration `0009` and the `User` flags

**Files:**
- Create: `backend/migrations/0009_voice_moderation.sql`
- Modify: `backend/src/api.rs` (`User`), `backend/src/profile.rs` (`UserRow`, `user_from_row`, `load_user`), `backend/src/auth/mod.rs` (login row, `list_all`), `backend/src/auth/session.rs` (`lookup`), `backend/src/users.rs` (`enable` keeps the flags through `..user`)
- Modify: `api-types/User.ts` (regenerated); every app object literal typed `User` (fixtures in tests, found with `rg "is_admin:" app/src`) gains `server_muted: false, server_deafened: false`
- Test: `backend/tests/migrations.rs`, `backend/tests/users.rs`

**Interfaces:**
- Produces: `User { .., server_muted: bool, server_deafened: bool }` (last two fields, in this order). `UserRow` becomes 8 columns: `id, username, is_admin, disabled, display_name, avatar, server_muted, server_deafened`; every query building a `User` selects them in this order.

- [ ] **Step 1: Write the failing tests**
  - `migrations.rs`: `migration_0009_adds_moderation_flags` — after migrating, `PRAGMA table_info(users)` has `server_muted` and `server_deafened`, `INTEGER NOT NULL DEFAULT 0`; an existing row reads `0, 0`.
  - `users.rs`: `new_user_has_no_moderation_flags` — `GET /api/me` for a fresh member returns `"server_muted": false, "server_deafened": false`; `GET /api/users` shows the same for every user.
- [ ] **Step 2: Run them, expect FAIL** — `cargo test --test migrations --test users` (from `backend/`): missing columns / missing JSON fields.
- [ ] **Step 3: Implement** — the migration is two `ALTER TABLE users ADD COLUMN ... INTEGER NOT NULL DEFAULT 0` lines (LF). Extend `User`, `UserRow`, `user_from_row` and the four `SELECT`s.
- [ ] **Step 4: Regenerate API types** (Global Constraints command), then run `cargo test` (whole backend) and, from `app/`, `npx tsc --noEmit` and `npm test -- --run`: PASS.
- [ ] **Step 5: Commit** — `feat(backend): server mute and deafen flags on users (migration 0009)`.

### Task 2: Voice permission in tokens and in the media server

**Files:**
- Modify: `backend/src/media/mod.rs`, `backend/src/media/livekit.rs`, `backend/src/media/fake.rs`, `backend/src/channels.rs` (`voice_token`)
- Test: unit tests in `backend/src/media/mod.rs` and `livekit.rs`; `backend/tests/voice_token.rs`

**Interfaces:**
- Produces (in `media/mod.rs`):
  - `#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub struct VoicePermission { pub mic: bool, pub receive: bool }`; `VoicePermission::FULL = { mic: true, receive: true }`.
  - `pub fn voice_permission(server_muted: bool, server_deafened: bool) -> VoicePermission` — `mic = !(server_muted || server_deafened)`, `receive = !server_deafened`.
  - `TokenRequest` gains `pub permission: VoicePermission`.
  - `ParticipantInfo` gains `pub permission: VoicePermission` (parsed from LiveKit's participant permission).
  - `MediaServer` gains `async fn set_permission(&self, room: &str, identity: &str, perm: VoicePermission) -> anyhow::Result<()>`.
- Produces (in `media/livekit.rs`): `fn publish_sources(perm: VoicePermission) -> Vec<&'static str>` (token, string names) and `fn publish_source_ids(perm: VoicePermission) -> Vec<i32>` (proto values: `MICROPHONE = 2`, `SCREEN_SHARE = 3`, `SCREEN_SHARE_AUDIO = 4`, as named constants with a comment pointing at `livekit_models.proto` `TrackSource`); `fn permission_from_sources(can_subscribe: bool, sources: &[i32]) -> VoicePermission` (an **empty** list means every source is allowed).
- Produces (fake): `FakeMediaServer::permission_updates() -> Vec<(String, String, VoicePermission)>`, `set_fail_permission(bool)`; participants set through the existing helpers carry `VoicePermission::FULL` unless given.

- [ ] **Step 1: Write the failing tests**
  - `voice_permission_table`: `(false,false) → {mic:true, receive:true}`, `(true,false) → {false,true}`, `(false,true) → {false,false}`, `(true,true) → {false,false}`.
  - `publish_sources_drop_mic_and_share_audio`: `FULL → ["microphone","screen_share","screen_share_audio"]`; `{mic:false,..} → ["screen_share"]`. Same for `publish_source_ids`: `[2,3,4]` / `[3]`.
  - `permission_from_sources_reads_mic`: `(true,[2,3,4]) → FULL`; `(true,[3]) → {mic:false, receive:true}`; `(false,[3]) → {false,false}`; `(true,[]) → FULL`.
  - `voice_token.rs`: `token_carries_server_block` — a member with `server_muted = 1` (set in SQL) asks for a voice token; `media.issued_tokens().last().permission == {mic:false, receive:true}`; with `server_deafened = 1`, `{false,false}`.
- [ ] **Step 2: Run, expect FAIL** (missing items).
- [ ] **Step 3: Implement.** The token's grants use `publish_sources(perm)` and `can_subscribe: Some(perm.receive)` (`can_publish` stays `true`: screen share video is always allowed). `set_permission` calls `RoomClient::update_participant` with `UpdateParticipantOptions { permission: Some(..), ..Default::default() }`, building the permission through inference: `can_subscribe = perm.receive`, `can_publish = true`, `can_publish_data = false`, `can_publish_sources = publish_source_ids(perm)`; everything else default. `list_participants` fills `permission` with `permission_from_sources` (a participant with no permission → `FULL`). `voice_token` passes `voice_permission(user.server_muted, user.server_deafened)`.
- [ ] **Step 4: Run** `cargo test` (backend): PASS.
- [ ] **Step 5: Commit** — `feat(backend): voice permission in tokens and set_permission on the media server`.

### Task 3: `POST /api/users/{id}/voice-moderation`

**Files:**
- Create: `backend/src/moderation.rs` (this route, and Task 5's two)
- Modify: `backend/src/auth/session.rs` (`Moderator` extractor), `backend/src/api.rs` (request type, `export_all`), `backend/src/lib.rs` (module + route), `api-types/` (regenerated)
- Test: `backend/tests/moderation.rs`

**Interfaces:**
- Produces: `pub fn can_moderate(user: &User) -> bool` (in `auth/session.rs`) and `pub struct Moderator(pub User)` (`FromRequestParts`, `403 forbidden` like `AdminUser`).
- Produces: `#[derive(Serialize, Deserialize, TS, ..)] pub struct VoiceModerationRequest { pub server_muted: Option<bool>, pub server_deafened: Option<bool> }` (both `#[ts(optional)]`).
- Produces: `pub async fn voice_moderation(State, Moderator, Path<String>, ApiJson<VoiceModerationRequest>) -> Result<StatusCode, ApiError>` → `204`.
- Produces: `async fn apply_permission(state: &AppState, user_id: i64, perm: VoicePermission)` — every room where presence has `user_id` (rooms collected before any await, as in `users::disable`); a failure is logged `voice moderation: set permission for user {id} in {room} failed: {e:#}` and never fails the request. Task 4 and Task 5 reuse it.

- [ ] **Step 1: Write the failing tests** (`tests/moderation.rs`, with the `register_member` helper pattern from `tests/users.rs`):
  - `member_cannot_moderate` → `403 {"code":"forbidden"}`.
  - `empty_body_is_invalid` (`{}`) → `400 {"code":"invalid_body"}`.
  - `unknown_or_disabled_user_is_not_found` → `404 {"code":"not_found"}` for both.
  - `mute_sets_flag_and_broadcasts` — admin posts `{"server_muted":true}` for bob → `204`; `GET /api/users` shows bob `server_muted: true`; a connected WebSocket gets `user_updated` with bob's new flags.
  - `mute_is_idempotent_and_silent` — posting the same value twice: second `204`, no second `user_updated` (`ws_try_next` is `None`).
  - `mute_updates_live_participant` — bob in `voice-<id>` (webhook `joined`) → `media.permission_updates() == [("voice-<id>", "<bob>", {mic:false, receive:true})]`.
  - `undeafen_keeps_server_mute` — set both, then `{"server_deafened":false}` → flags `true/false`; last permission update `{mic:false, receive:true}`.
  - `failed_permission_update_still_succeeds` — `set_fail_permission(true)` → `204`, flag stored.
  - `admin_can_moderate_self_and_other_admin` → `204`.
- [ ] **Step 2: Run, expect FAIL** (`404` on the route).
- [ ] **Step 3: Implement.** `BEGIN IMMEDIATE`; load the user (`profile::load_user`; missing or disabled → `not_found`); `UPDATE` only the given fields; compare with the old flags; commit; when changed: `hub.send(UserUpdated { user })`, log `voice moderation: user {id} server_muted={b} server_deafened={b} by {admin_id}`, then `apply_permission(.., voice_permission(..))`.
- [ ] **Step 4: Regenerate API types; run** `cargo test`: PASS.
- [ ] **Step 5: Commit** — `feat(backend): server mute and deafen route`.

### Task 4: Re-apply the permission on join and in the reconcile

**Files:**
- Modify: `backend/src/webhook.rs`, `backend/src/reconcile.rs`
- Test: `backend/tests/moderation.rs`

**Interfaces:**
- Consumes: `apply_permission`, `voice_permission`, `ParticipantInfo.permission`, `MediaServer::set_permission`.
- Produces: `async fn blocked_users(pool: &SqlitePool) -> anyhow::Result<HashMap<i64, VoicePermission>>` in `moderation.rs` (only users with a flag set).

- [ ] **Step 1: Write the failing tests**
  - `mute_between_token_and_join_is_applied_on_join` — bob gets a token (unmuted), admin mutes bob (bob not yet in presence: no update), then the `participant_joined` webhook for bob → one `permission_updates()` entry `{mic:false, receive:true}`.
  - `join_of_unblocked_user_sends_no_update` → `permission_updates()` empty.
  - `reconcile_corrects_permission` — fake room lists bob with `FULL` while bob is server-muted → after `app.reconcile()` one update `{mic:false, receive:true}`; a second reconcile with the fake now showing the right permission sends none.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** In the webhook handler, after `update_presence`, for `ParticipantJoined` with a canonical user id identity: read that user's flags; when blocked, `set_permission` for that room (log on failure). In `run_once`, load `blocked_users` next to `disabled` (on error: log and use an empty map, as `disabled` does); for each listed participant, desired = map value or `FULL`; when `p.permission != desired`, `set_permission` (log on failure).
- [ ] **Step 4: Run** `cargo test`: PASS.
- [ ] **Step 5: Commit** — `feat(backend): re-apply voice permission on join and in the reconcile`.

### Task 5: Move and disconnect routes

**Files:**
- Modify: `backend/src/moderation.rs`, `backend/src/api.rs` (`VoiceMoveRequest`, `ServerMessage::VoiceMove`), `backend/src/ws/mod.rs` (owner filter), `backend/src/config.rs` (`livekit.move_timeout_ms`), `backend/src/lib.rs` (routes), `api-types/`, `app/src/state/reducer.ts` (`case "voice_move": return state;` — the switch is exhaustive; Shell acts on it in Task 11)
- Test: `backend/tests/moderation.rs`

**Interfaces:**
- Produces: `pub struct VoiceMoveRequest { #[ts(type = "number")] pub channel_id: i64 }`.
- Produces: `ServerMessage::VoiceMove { #[ts(type = "number")] channel_id: i64, #[serde(skip)] #[ts(skip)] user_id: i64 }` — added to the owner-only arm in `ws/mod.rs` next to `MentionCount`.
- Produces: `LiveKitConfig.move_timeout_ms: u64`, `#[serde(default = ..)]` = `10000`, validated `> 0` (`"livekit.move_timeout_ms must be > 0"`). No config file changes.
- Produces: `POST /api/users/{id}/voice-move` → `202`; `POST /api/users/{id}/voice-disconnect` → `204`. Both `Moderator`.

- [ ] **Step 1: Write the failing tests**
  - `move_validates` — `400 not_voice_channel` (a text channel); `404 not_found` (unknown channel, unknown user); `409 not_in_voice` (bob in no room); `409 already_there` (target = bob's room).
  - `move_sends_voice_move_only_to_the_person` — bob in room A, admin moves bob to B → `202`; bob's socket gets `{"type":"voice_move","channel_id":B}`; carol's socket gets nothing.
  - `move_fallback_removes_after_timeout` — config `move_timeout_ms = 200`; bob stays in A → after ~400 ms `media.removed() == [("voice-A","<bob>")]`.
  - `move_fallback_skips_when_arrived` — `move_timeout_ms = 200`; webhooks move bob to B within 100 ms → `removed()` empty after 400 ms.
  - `disconnect_removes_from_every_room` → `204`, `removed()` lists bob's room; `409 not_in_voice` when bob is in none; member → `403`.
  - Config unit test: `move_timeout_ms = 0` is rejected (add to the existing table in `config.rs`).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Move: validate, `hub.send(VoiceMove { channel_id, user_id })`, log `voice move: user {id} to channel {channel_id} by {admin_id}`, spawn a task that sleeps `move_timeout_ms`, then (presence read, no await under the lock) if bob is not in the target room and still in the old room → `remove_participant(old room)` and log `voice move fallback: removed user {id} from {room}`. Disconnect: rooms from presence, `remove_participant` for each, log `voice disconnect: user {id} by {admin_id}`; a failed removal is logged (the response is still `204`).
- [ ] **Step 4: Regenerate API types; run** `cargo test`, `cargo clippy --all-targets -- -D warnings`, and from `app/` `npx tsc --noEmit`: PASS / no warnings.
- [ ] **Step 5: Commit** — `feat(backend): move and disconnect a person from the call`.

### Task 6: LiveKit probe on the test stack (decides Task 8's details)

**Files:**
- Create: `docs/plans/2026-11-14-plan-person-menu-results.md` (section "LiveKit probe")
- Possibly modify: `backend/src/media/livekit.rs` (only if the probe says so)

- [ ] **Step 1: Start the test stack** with the branch's backend (`deploy/stop-local.ps1`, then `deploy/start-local.ps1 -Config backend\config.e2e.local.toml` with the branch binary), and two headless clients: `app/scripts/ui-shots.ps1 -Start -Clients 2` (headless, no focus). Log both in with test accounts; both join the same room.
- [ ] **Step 2: Mute A** through the route (admin token from `backend/scripts/e2e.ps1`). Over CDP on client B, read A's microphone publication (`room.remoteParticipants`): record whether it is **unpublished**, **muted**, or still live. On A, record the `ParticipantPermissionsChanged` event and whether `localParticipant` still lists the mic publication.
- [ ] **Step 3: Deafen A**; on A, record whether existing subscriptions end (`TrackUnsubscribed`) and whether a share from B can still be subscribed.
- [ ] **Step 4: Unmute / undeafen A**; record whether A's app can publish the mic again and resubscribe.
- [ ] **Step 5: Decide and record.** If the mic still reaches B after Step 2, add a `mute_published_track` call for A's microphone after `set_permission` (Task 3's `apply_permission`), with a test in `moderation.rs`, and say so in the results. Write the observed behaviour (verbatim event names and states) in the results file; Task 8 follows it.
- [ ] **Step 6: Stop the probe clients, put the definitive stack back** (`deploy/start-local.ps1` default config). Commit — `docs: LiveKit permission probe for the person menu`.

### Task 7: App models — server block, local mute, status marks

**Files:**
- Create: `app/src/voice/moderation.ts`, `app/src/voice/moderation.test.ts`
- Modify: `app/src/settings/volumes.ts` (+ test), `app/src/voice/room.ts` (`applyVolume`, `setLocalMute`), `app/src/ui/shell-model.ts` (`statusMarks`, `SidebarPerson`, `Tile`) (+ tests)

**Interfaces:**
- Produces (`voice/moderation.ts`):
  - `export type ServerBlock = { mic: boolean; receive: boolean }` — `serverBlock(u: Pick<User, "server_muted" | "server_deafened"> | undefined): ServerBlock` (`mic = muted || deafened`, `receive = deafened`; `undefined` → no block).
  - `export function canModerate(u: User): boolean` (`= u.is_admin`).
  - `export type EffectiveAudio = { micMuted: boolean; deafened: boolean; micLocked: boolean; audioLocked: boolean }` — `effectiveAudio(a: Audio, b: ServerBlock): EffectiveAudio` (`micMuted = a.micMuted || b.mic`, `deafened = a.deafened || b.receive`, locks = the block).
  - `export function guardToggle(a: Audio, b: ServerBlock, kind: "mute" | "deafen"): Audio` — returns `a` unchanged when the matching lock is on, else `toggleMute`/`toggleDeafen`.
- Produces (`settings/volumes.ts`): `isLocallyMuted(storage, userId): boolean`, `setLocallyMuted(storage, userId, on): void` (key `voice-mutes.v1`, a JSON array of ids; bad data → empty).
- Produces (`room.ts`): `Call.setLocalMute(userId: number, on: boolean): void`; `applyVolume` uses voice volume `0` while locally muted (share audio untouched).
- Produces (`shell-model.ts`): `statusMarks(p: { micMuted: boolean; deafened: boolean; serverMuted: boolean; serverDeafened: boolean })` returns `icons: { name: "micOff" | "headOff"; server: boolean }[]` and `text`; a server mark replaces the matching own mark. `SidebarPerson` and `Tile` gain `serverMuted`, `serverDeafened`, `localMuted` (filled from `User` flags and storage).

- [ ] **Step 1: Write the failing tests**
  - `effectiveAudio` table: own unmuted + `{mic:true}` → `micMuted:true, micLocked:true`; own muted + no block → `micMuted:true, micLocked:false`; own muted + block lifted → stays `micMuted:true`; `{mic:true, receive:false}` after a deafen is lifted while mute stays → `micLocked:true, audioLocked:false`.
  - `guardToggle`: mute toggle while `micLocked` → same object; deafen toggle while `audioLocked` → same; otherwise equals `toggleMute`/`toggleDeafen`.
  - `serverBlock(undefined)` → `{mic:false, receive:false}`.
  - Local mutes: set/get round-trip; malformed JSON → `false`; `applyVolume` with a muted id sets mic volume `0` and leaves share-audio volume as stored (`room.test.ts`, existing fakes).
  - `statusMarks`: server mute + own mute → one `micOff` with `server:true`; server deafen → `headOff` `server:true`; text for server marks is `"Silenciado no servidor"` / `"Áudio desativado no servidor"`.
- [ ] **Step 2: Run** `npm test -- --run voice/moderation settings/volumes ui/shell-model voice/room` (from `app/`): FAIL.
- [ ] **Step 3: Implement**; copy strings go in `copy.ts` (`copy.moderation.serverMuted = "Silenciado no servidor"`, `copy.moderation.serverDeafened = "Áudio desativado no servidor"`).
- [ ] **Step 4: Run the same tests, then** `npm test -- --run` and `npx tsc --noEmit`: PASS.
- [ ] **Step 5: Commit** — `feat(app): server block, local mute and status-mark models`.

### Task 8: `Call` follows its LiveKit permission

**Files:**
- Modify: `app/src/voice/room.ts`, `app/src/share/session.ts`
- Test: `app/src/voice/room.test.ts`, `app/src/share/session.test.ts`

**Interfaces:**
- Consumes: Task 6's recorded behaviour.
- Produces: `CallView.server: { micAllowed: boolean; receiveAllowed: boolean }` (both `true` when idle); `export function micAllowed(sources: number[] | undefined): boolean` and `receiveAllowed(canSubscribe: boolean | undefined): boolean` in `room.ts` (an empty or missing source list = allowed; `livekit-client`'s `TrackSource.MICROPHONE`).
- Produces: `ShareSession.dropAudio(): Promise<void>` — unpublishes the running share's audio track only; the state's `audio` becomes `false`; video keeps going.
- Produces: `Call.watch(userId)` is a no-op while `!receiveAllowed`.

- [ ] **Step 1: Write the failing tests** (`room.test.ts` style, fake Room):
  - `join without mic permission connects listen-only` — permission sources `[SCREEN_SHARE]`: status `connected`, no mic publish call, `view.server.micAllowed === false`.
  - `losing mic permission mid-call drops share audio` — live share with audio, permission event without `SCREEN_SHARE_AUDIO` → `dropAudio` called, share stays `live`.
  - `regaining mic permission republishes the mic once` (if Task 6 recorded an unpublish) and keeps `micMuted` as the person set it.
  - `losing receive permission resets watch and blocks watch()` → `view.watch` empty; `watch(5)` leaves it empty.
  - `dropAudio keeps video` in `session.test.ts`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** In `join`, read `room.localParticipant.permissions` after `connect`; skip the mic publish when not allowed (the Mic still starts, so "Testar microfone" and a later republish work). Wire `RoomEvent.ParticipantPermissionsChanged` for the local participant: update `view.server`, then act per Task 6 (republish the mic when allowed again and not published; `dropAudio` when share audio is no longer allowed; reset watch and re-apply subscriptions when receive is lost). Empty `watching` follows from the reset watch (`lib/ws.ts` already sends the diff).
- [ ] **Step 4: Run** `npm test -- --run` and `npx tsc --noEmit`: PASS.
- [ ] **Step 5: Commit** — `feat(app): the call follows its LiveKit permission`.

### Task 9: Locks and marks in the UI

**Files:**
- Modify: `app/src/ui/Shell.tsx`, `app/src/ui/CallRow.tsx`, the dock in `app/src/ui/Stage.tsx`, `app/src/ui/Sidebar.tsx`, `app/src/ui/Perch.tsx`, `app/src/ui/PeoplePanel.tsx` / `people-model.ts`, `app/src/ui/ShareDialog.tsx`, `app/src/ui/shell.css`, `app/src/copy.ts`
- Test: `Sidebar.test.tsx`, `Perch.test.tsx`, `PeoplePanel.test.tsx`, `people-model.test.ts`, a new `ShareDialog.test.tsx`, `shell-css.test.ts` (still green)

**Interfaces:**
- Consumes: `serverBlock`, `effectiveAudio`, `guardToggle`, `statusMarks`, `CallView.server`.
- Produces: `ShareDialogProps.audioBlocked: boolean`; `PersonRow` gains `serverMuted`, `serverDeafened`.

- [ ] **Step 1: Write the failing tests**
  - Sidebar: a server-muted person shows `micOff` with class `server` and label `"Silenciado no servidor"`; a server-deafened one shows `headOff` `server` `"Áudio desativado no servidor"`.
  - People column: same marks for a server-muted person outside any call.
  - ShareDialog with `audioBlocked`: the audio checkbox is unchecked, disabled, `title="Silenciado no servidor"`; `onStart` gets `includeAudio:false`.
  - Dock/call row: with `micLocked`, the mic button is `aria-disabled="true"` with the tooltip `"Silenciado no servidor"`; with `audioLocked`, the audio button shows `"Áudio desativado no servidor"`; "Assistir" is disabled with that tooltip.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Shell derives `block = serverBlock(me)` and `eff = effectiveAudio(audio, block)`; `call.setMicMuted(eff.micMuted)` and the deafen volume follow `eff`; every toggle (dock, call row, tray handler `toggleMute`) goes through `guardToggle`; `ptt.setMuted(eff.micMuted)`; `setTrayState(inCall, eff.micMuted)`. A watched share while `!view.server.receiveAllowed` shows the notice `"Áudio desativado no servidor"` in the share's place. CSS: `.icon-off.server { color: var(--danger) }`.
- [ ] **Step 4: Run** `npm test -- --run`, `npx tsc --noEmit`, `npm run check`: PASS.
- [ ] **Step 5: Commit** — `feat(app): server-block locks and red marks`.

### Task 10: `PersonMenu`, profile card and mention

**Files:**
- Create: `app/src/ui/person-menu-model.ts` (+ test), `app/src/ui/PersonMenu.tsx` (+ test), `app/src/ui/ProfileCard.tsx`, `app/src/ui/person-actions.ts`
- Modify: `Sidebar.tsx` (person rows become buttons; click, right-click, ContextMenu key and Shift+F10 open the menu), `Perch.tsx` (opens `PersonMenu` instead of `VolumePopover`), `PeoplePanel.tsx`, `ChatView.tsx` / `ChatComposer.tsx` (mention insert), `Shell.tsx`, `shell.css`, `copy.ts`
- Delete: `app/src/ui/VolumePopover.tsx` (its sliders move into `PersonMenu`)

**Interfaces:**
- Produces (`person-menu-model.ts`):
  ```ts
  export type PersonMenuInput = {
    me: User; person: User; inVoice: boolean; sharingWithAudio: boolean;
    chatOnScreen: boolean; otherVoiceRooms: { id: number; name: string }[];
  };
  export type PersonMenuModel = {
    mention: boolean; local: boolean; shareVolume: boolean;
    moderation: null | { move: { id: number; name: string }[] | null; serverMute: { checked: boolean; disabled: boolean };
                         serverDeafen: { checked: boolean }; disconnect: boolean };
  };
  export function personMenu(i: PersonMenuInput): PersonMenuModel;
  ```
  Rules: `local` = not me; `shareVolume` = not me and `sharingWithAudio`; `mention` = `chatOnScreen`; `moderation` when `canModerate(me)` and (`inVoice` or the person carries a flag); for me, `move` and `disconnect` are off; `move` is `null` unless `inVoice`; `serverMute.checked = server_muted || server_deafened`, `disabled = server_deafened`.
- Produces (`person-actions.ts`): `personActions(api: Api) => { setServerMuted(id, on), setServerDeafened(id, on), move(id, channelId), disconnect(id) }` (each `Promise<void>`, POSTing Task 3/5 routes).
- Produces: `PersonMenu` props `{ model, person, volume, shareVolume, localMuted, onVolume, onShareVolume, onLocalMute, onProfile, onMention, onMove, onServerMute, onServerDeafen, onDisconnect, onClose }` — a popover (`role="dialog"`, labelled by the name), Escape and outside click close it (`useEscapeLayer`, as `VolumePopover` did).
- Produces: `ChatComposer` prop `mention?: { login: string; seq: number }` — each new `seq` appends `@login ` at the caret and focuses the field.

- [ ] **Step 1: Write the failing tests**
  - `person-menu-model.test.ts` table: member opening another member in voice → `moderation: null`, `local: true`; admin → all moderation items, `move` lists the other rooms; admin opening a server-muted member **not** in voice → `serverMute.checked`, `move: null`, `disconnect: false`; `own menu shows server boxes to an admin who carries a block` (admin, self, `server_muted`, not in voice → `moderation.serverMute.checked`, `local: false`); deafened person → `serverMute { checked: true, disabled: true }`; `mention` follows `chatOnScreen`.
  - `PersonMenu.test.tsx`: renders the pt-BR labels (`"Perfil"`, `"Mencionar"`, `"Volume da voz"`, `"Volume da transmissão"`, `"Silenciar para mim"`, `"Mover para"`, `"Silenciar no servidor"`, `"Desativar áudio no servidor"`, `"Desconectar da chamada"`); toggling a server box calls its handler once with the new value; Escape calls `onClose`.
  - `Sidebar.test.tsx`: a person row is a button; click and `contextmenu` open the menu; Shift+F10 opens it.
  - `ChatComposer.test.tsx`: a new `mention.seq` inserts `@bob ` and focuses; the same `seq` twice inserts once.
  - Sidebar / Perch / people column: a person I muted for myself (`localMuted`) shows a grey mark with the label `"Silenciado para mim"` (the builder picks the icon from `icons.tsx`; not `--danger`).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Failed actions show the existing error banner/toast style (text: `"Não deu para concluir a ação."`). The profile card shows the photo (large), shown name, `@login` and the online status; read only. Shell wires the handlers (`call.setVolume`, `call.setShareVolume`, `call.setLocalMute`, `personActions(api)`).
- [ ] **Step 4: Run** `npm test -- --run`, `npx tsc --noEmit`, `npm run check`: PASS.
- [ ] **Step 5: Commit** — `feat(app): person menu, profile card and mention`.

### Task 11: Drag and drop, and obeying `voice_move`

**Files:**
- Create: `app/src/ui/person-drag.ts` (+ test)
- Modify: `app/src/ui/Sidebar.tsx`, `app/src/ui/Shell.tsx`, `app/src/ui/file-drag.ts` (+ test), `shell.css`
- Test: `person-drag.test.ts`, `Sidebar.test.tsx`, `file-drag.test.ts`, `shell-model.test.ts`

**Interfaces:**
- Produces (`person-drag.ts`): `export const PERSON_MIME = "application/x-nightjar-person"`; `isPersonDrag(types: readonly string[]): boolean`; `dropTarget(drag: { userId: number; fromChannel: number }, overChannel: number | null): number | null` (null for the same room or no room).
- Produces (`shell-model.ts`): `moveAction(view: CallView, channelId: number): "join" | "ignore"` — `"join"` only when `view.status === "connected"` and `view.channelId !== channelId`.
- Consumes: `personActions(api).move`, `canModerate`.

- [ ] **Step 1: Write the failing tests**
  - `dropTarget`: same room → `null`; other room → its id; `null` → `null`.
  - `person drag is not a file drag`: `file-drag.ts`'s file check returns false for `[PERSON_MIME]`.
  - `file drag is not a person drop`: `isPersonDrag(["Files"]) === false`.
  - Sidebar: for an admin, people under a room are `draggable`; for a member, not; dropping a person drag on another room's row calls `onMovePerson(userId, channelId)`; the hovered target row gets class `drop-target`.
  - `moveAction` table: idle → ignore; connecting → ignore; connected to the target → ignore; connected elsewhere → join.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Shell handles `voice_move` from `onServerMessage`: `moveAction(call.current, m.channel_id) === "join"` → the existing `join(m.channel_id)`.
- [ ] **Step 4: Run** `npm test -- --run`, `npx tsc --noEmit`, `npm run check`: PASS.
- [ ] **Step 5: Commit** — `feat(app): drag a person to another room and follow voice_move`.

### Task 12: Checks, results and the hand-off to the user

**Files:**
- Modify: `docs/plans/2026-11-14-plan-person-menu-results.md`, `CLAUDE.md` (a short "Person menu" section), `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` (one line under Voice pointing to the design)

- [ ] **Step 1: Full checks.** Backend: `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`. App: `npm test -- --run`, `npx tsc --noEmit`, `npm run check`, `npm run build`; `node design/tools/contrast.mjs --css app/src/theme/tokens.css`. Paste the summary lines in the results file.
- [ ] **Step 2: Headless visual checks** on the test stack (`ui-shots.ps1 -Start -Clients 2`, 1280x800 and 960x600): the menu from the channel list, the perch and the people column (member and admin); the red marks; the locked dock; the share dialog with audio blocked; a drag in progress over a room. Screenshots go in the results file's folder note. A real move and a real disconnect between the two headless clients.
- [ ] **Step 3: Results file** — what was built, the probe outcome, deviations, known items, and the release items: (a) a server-muted person on 0.2.2 can't join (accepted, spec); (b) the migration `0009` deploy needs a `--backup-now` first.
- [ ] **Step 4: Put the definitive stack back; commit** — `docs: person menu results and notes`.
- [ ] **Step 5: Stop for the user** with the review summary. Merge to `main`, the backend deploy (migration `0009`) and the M1 with the group each wait for the user's ok in chat.
