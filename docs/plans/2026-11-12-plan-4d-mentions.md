# Plan 4d — Mentions, mute and notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- `@username` and `@todos` mention people in any chat.
- Mentions of me show as counts on the text row, on the room row's chat button and on my room's chat button in a
  call, and they tint the message.
- Each person can mute a channel or room on the server ("Silenciar" / "Reativar").
- A mention of me in a channel that is not muted raises a Windows notification. A click on it brings the window
  up and opens that chat.

**Architecture:**
- **Backend:**
  - Migration `0005` (the spec's schema, unchanged).
  - A pure mention finder (`mentions.rs`) runs on send and on edit, against the active users.
  - The server stores the mentions and computes each user's mention counts. It pushes them as a per-user event,
    filtered in the connection loop like `read_updated`.
  - Mute is one row per user and channel, with a `PUT` endpoint and a per-user event.
  - `hello_ok` gains `mentions` and `muted`; `Message` gains `mentions` and `mentions_everyone`.
- **App:**
  - The reducer keeps the counts and the muted set, taken only from the server.
  - The same finder rule in TypeScript styles the tokens. It styles only ids the server stored.
  - The composer gets the `@` list.
  - The sidebar and the call's chat button show the counts and the mute state, and each row gets a menu.
  - The page decides when to notify (`chat/notify.ts`). A Rust command shows the toast through
    `tauri-plugin-notification` **[needs ok: new dependency, D1]**. A click reaches Rust, which shows the window
    and tells the page which chat to open.

**Tech Stack:**
- Rust: axum + sqlx (SQLite), ts-rs.
- Tauri 2.12.5.
- App: React 19 + TypeScript, vitest with `renderToStaticMarkup` (no DOM), class-based CSS in `app/src/ui/shell.css`.
- New: `tauri-plugin-notification =2.8.1`, used from Rust only **[needs ok, D1]**. Nothing else is added: no npm
  package, and no new feature on an existing crate.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`:
- "Plan 4 (chat)":
  - Stages (4d row; the server is updated before the app; API version 1);
  - Schema `0005`;
  - API (4a) (`Message` 4d fields, `hello_ok` 4d fields, the client rules);
  - Read state and indicators (counts on text rows, room rows and my room's button);
  - Permissions (disabled users left out of the list; mentioning them does nothing);
  - "Mentions, mute and notifications (4d)";
  - Test-driven (mention parsing; mute; mention counts; the `@` list filter);
- "Visual identity" (the accent is never text);
- "Look of the messages" (tokens `--chat-mention-row`, `--chat-mention-me` and `--chat-mention`; the icon origin
  check).

**Approved sketch** (reference, never code): `Documents\www\nightjar-design\chat-mensagens.html`.
- Frame "Menções":
  - the tinted row with the 2 px accent mark on the left;
  - `.at` tokens: `--chat-mention-me` for me and `@todos`, `--chat-mention` for others;
  - the `@` list: "Pessoas", "na chamada", the separator, "todos" with "avisa o grupo inteiro", and the footer
    "↑ ↓ escolhe · Enter ou Tab insere · Esc fecha";
  - the count pill on a text row, and on a room's chat button with no hover.
- Frame 8: the muted row in `--faint` with the crossed bell.
- The three tokens are already in `app/src/theme/tokens.css` (added in 4a).

Base: `main` at `e268d3b`. Branch: `plan-4d/mentions`.

**Approved** by the user on 2026-11-12 with two adjustments, folded in below:
- **D4:** trailing `.`, `-` and `_` are dropped one at a time until a name matches, so `oi @jp...` mentions `jp`. The
  row is in both case tables.
- **D2:** it is recorded in the spec's 4d section in the results commit (Task 7 Step 7).

Also decided at approval:
- **D1 = A:** `tauri-plugin-notification =2.8.1`, Rust only, with no JS permissions of the plugin. The user approved
  the dependency. Above +500 KB of installer growth, stop and bring it to the user.
- **D2–D12:** accepted. The strings stay provisional, reviewed in use.
- **Execution:** subagent-driven, with the models below.
- **Still behind separate oks:** migration `0005` with the deploy, the toast probe with the user's click, the merge
  and the installer.

## Items that wait for the user's ok (marked **[needs ok]** where they occur)

1. **A new dependency: `tauri-plugin-notification = "=2.8.1"`** in `app/src-tauri/Cargo.toml` (Task 6).
   Decision D1 compares it with two options that add no dependency.
   - It is used from Rust only, and no npm package is added (`@tauri-apps/plugin-notification` is not needed).
   - Version 2.8.1 reports a click on Windows to a Rust `on_action` handler. Its own documentation sets two limits:
     - The click arrives only while the toast is on screen. A toast that has moved to the Action Center opens
       nothing.
     - It works only for installed apps. In `tauri dev` the toast shows PowerShell's name and icon.
   - It pulls `notify-rust` 4.18 and, on Windows, `tauri-winrt-notification` (WinRT toasts). The `windows` crate
     is already in the tree through Tauri (0.62.2).
   - Task 6 records the crates the lockfile gains and the installer's growth (the 4c installer is
     1,976,236 bytes). **If the installer grows by more than 500 KB, that goes back to the user** before the
     merge.
2. **Permissions and CSP: no change.**
   - **Capabilities:** the plugin's JS permissions (`notification:default`) are *not* granted. The page calls our own
     command `notify_mention`. App commands need no capability: `build.rs` has no app manifest, as with `open_url`.
   - **Click event:** the page listens to it with `core:event` (already in `core:default`).
   - **Window focus:** it is read with `isFocused` and `onFocusChanged` (in `core:window:default`, part of
     `core:default`).
   - **CSP:** `tauri.conf.json` is unchanged.
   - **A side effect to know about:** the plugin's init script replaces `window.Notification` in the page. We do not
     use it, and without its permissions its calls fail.

   If a task finds that a capability or the CSP must change after all, it stops and the change goes to the user.
3. **Migration `0005` and the server deploy** (Task 7 Step 5), with nobody in a call (the user confirms):
   - merge, then build `main`'s backend into `backend\target\debug`;
   - stop the stack (`deploy\stop-local.ps1`);
   - copy `backend\data\main\app.db` (and `-wal`/`-shm`) to `app.db.<date>-before-0005`, recording the path and the
     sha256;
   - start the definitive stack (`deploy\start-local.ps1`) and check `/health` and `_sqlx_migrations` up to 5.
   - The server goes first (spec, Stages). The 4c app ignores the new events and fields (see Global Constraints),
     so the friends keep working until they install the new app. No config change: `config.local.toml` and
     `config.e2e.local.toml` stay as they are.
   - The test database gets `0005` when the branch backend first runs on it (Task 7 Step 2). From then on, `main`'s
     old backend does not start on it (sqlx refuses an unknown applied migration) until the merge. Only the test
     stack is affected.
4. **This plan's commit and the branch** `plan-4d/mentions` (as in 4a–4c).
5. **Steps that open a window, take focus or switch stacks** follow the rules of 4a–4c.
   - **Rules:** the user's ok in chat for each run, with the open processes checked first, never with a game or
     anti-cheat running. Only the test stack, and the definitive stack running again at the end.
   - **The steps:** Task 6 Step 6 (the toast probe) and Task 7 Steps 2–3.
   - **The toast probe:** the **user clicks the toast themself**. No agent injects that click.
6. **Merge into `main` and the push** (Task 7 Step 5).
7. **The installer and M1 with the group** (Task 7 Step 6). The real toast, its sound and the click are checked on
   the installed build.

## Decisions for the user's review at approval (Claude's calls)

- **D1. How the notification is shown.** **[needs ok]** All three options use the same rule in the page; they
  differ only in the last step.

  | | **A. `tauri-plugin-notification` 2.8.1 (recommended)** | **B. WebView2's own web `Notification`** | **C. Tray balloon (`Shell_NotifyIconW`, `NIF_INFO`)** |
  |---|---|---|---|
  | New dependency | Yes (Rust: the plugin, `notify-rust`, `tauri-winrt-notification`) | None | None (`Win32_UI_Shell` is already on in `windows-sys`) |
  | What shows | A WinRT toast attributed to Nightjar (installed build), with Windows' default sound | A toast, if WebView2 shows the default one. Tauri does not support it on Windows; its attribution and the permission prompt are unknown | Windows 10/11 turns the balloon into a toast attributed to the exe, with the default sound |
  | Click | Rust `on_action` ("tap"), while the toast is on screen | `onclick` in the page, if WebView2 forwards it (unverified) | `NIN_BALLOONUSERCLICK` on our own message window |
  | Our code | A command and a handler (about 60 lines) | Little, but needs a probe first, and the plugin's polyfill would not be there | Our own notify icon and window: Tauri's tray icon does not expose its window or id, so a second icon (visible, or hidden, which may not show balloons) plus its message loop, with about 200 lines of unsafe Win32 to own |
  | Risk | Known limits (above) | Might not work at all | A second tray icon, Win32 code to maintain |

  **Recommendation: A.** It is the path the spec expected, and it has the least code of our own. Its click limit
  (only while on screen) also applies to C. B needs a probe whose likely outcome is "it does not work".
  - **If A is refused:** C is the fallback. It adds a probe task before Task 6, and a second tray icon goes to the
    user.
- **D2. The server computes the counts and pushes them**, as `mention_count {channel_id, count}`, only to the user's
  own connections.
  - **The spec's Claude's call** was that "the app updates counts from the events". But the app holds only the open
    chat's messages. An edit or a delete of a message it never loaded can remove a mention, and the app cannot know
    that.
  - **So the server sends the new count** to every user whose count can change:
    - on send: the mentioned users, everyone with `@todos`, and the author when their read position moved;
    - on edit and delete: the users mentioned before or after;
    - on a read that moved: the reader.
  - **On the app side,** `hello_ok.mentions` sets the counts after a reconnection, and the app never computes a
    count itself.
  - **Compatibility:** this adds one event type. Old apps ignore it, and the API version stays 1.
- **D3. Mute API:** `PUT /api/channels/{id}/mute`, body `{muted: bool}` → `204`.
  - An unknown channel is `404 not_found`. A bad body is `400 invalid_body`.
  - It is idempotent. When the state changed, it sends `mute_updated {channel_id, muted}` to the user's own
    connections, so the user's other PCs follow at once. `hello_ok.muted` lists the muted channel ids.
  - Deleting a channel takes its mutes and mentions with it (`ON DELETE CASCADE`).
- **D4. The mention rule.** The same rule runs in Rust and in TypeScript, and both test files carry the same case
  table.
  - **A mention starts at an `@`** that is at the start of the text, or after a character that is not a letter or
    digit (any script), `_`, `.`, `-`, `/` or `@`. So `joao@exemplo.com`, `https://x.com/@jp` and `@@jp` mention
    nobody.
  - **The name** is the run of `[A-Za-z0-9_.-]` after the `@`.
  - **Matching:** the run is compared without case with every active username and with `todos`. If none matches
    and the run ends in `.`, `-` or `_`, that last character is dropped and the run is compared again. This repeats
    one character at a time until a name matches or the run no longer ends in one of them (user, 2026-11-12).
    - So `@jp.`, `@jp-` and `oi @jp...` mention `jp`.
    - `@jp.silva` mentions `jp.silva` when that user exists.
    - `@jpx` mentions nobody.
  - **`@todos`** (any case) sets `mentions_everyone`.
  - **Disabled users never match.** A user who is disabled later keeps the stored rows, but they count for nobody.
  - **Storage:** ids are stored once each, sorted.
  - **The author:** an author who mentions themself is stored too, but their own messages never count, tint or
    notify for them.
- **D5. Counts on screen.**
  - **The count replaces the dot:**
    - on the text row, the pill replaces the unread dot;
    - on my room's chat button in a call, the pill replaces the 4a dot;
    - on the room row's chat button, the pill shows next to the chat icon, and the button stays visible with no
      hover while the count is above 0.
  - **The pill** is an accent background with `--accent-ink` text (sketch `.pill`). The accent stays a background,
    never text. Above 99 it shows "99+".
  - **On the chat on screen,** the count follows `countsAsRead`, like the dot in 4c's D4: at the end with the window
    visible, no count, so it does not blink before the read is posted. Scrolled up, hidden or covered, the count
    shows.
- **D6. A muted channel.**
  - **Its row:** in `--faint`, with the crossed bell after the name (sketch frame 8).
  - **Unread:** it never shows a count. While unread it keeps the dot, also in `--faint`, and the name is not
    bold.
  - **Room rows:** a muted room's chat button keeps today's hover-only behaviour.
  - **My room in a call, if muted:** its chat button keeps the 4a dot, and never shows a count.
  - **Notifications:** a muted channel never notifies, for `@todos` and direct mentions alike.
- **D7. The row menu.** A "⋯" button (Feather's `more-horizontal`) shows on hover and on keyboard focus in the row,
  as the room's chat button does. It opens the existing `Menu` with one item: "Silenciar", or "Reativar" when muted.
  - **On a text row:** it follows the channel button. The row becomes a `.chan-row` like a room's.
  - **On a room row:** it follows the chat button.
  - **The state** changes only from the server's `mute_updated`, which this connection also receives. A failed
    request leaves the state as it was and logs a warning.
  - **The alternative** was right-click. It is not reachable from the keyboard without the context-menu key, and
    nothing else in the app uses it.
- **D8. The `@` list.**
  - **Contents:** active users except me, in name order (as `visibleUsers`), filtered by a prefix of the username
    without case, at most 8. Then the separator and "todos", when "todos" starts with what was typed.
  - **"na chamada"** marks anyone in a call in any room.
  - **When it opens:** when the caret sits right after `@` plus zero or more name characters, with the D4 start
    rule.
  - **Keys and mouse:**
    - ↑ ↓ move;
    - Enter or Tab inserts `@username ` (the username as written on the server, then a space, unless a space
      already follows), and Enter never sends while the list is open;
    - Esc closes the list first, and the chat stays open;
    - a click on an item inserts it.
  - **It closes** when nothing matches, when the caret leaves the token, and when the field loses focus.
  - **Accessibility:** the field gets `aria-autocomplete="list"`, `aria-expanded`, `aria-controls` and
    `aria-activedescendant`. The list is a `listbox`, and each item is an `option` with `aria-selected`.
- **D9. When a notification shows.** A `message_created` where:
  - the author is not me;
  - the message mentions me directly or with `@todos`;
  - the channel is not muted;
  - and the window has no focus, **or** that chat is not visible. Visible means shown on the stage, under the band
    or in the panel, with the window not hidden and not covered by a full-screen share.

  **What never notifies:**
  - an edit;
  - a message seen twice (the subscribe-before-snapshot overlap): the notifier remembers the last 200 ids;
  - a message I missed while offline;
  - a channel the app does not know.
- **D10. The toast's text** (provisional strings):
  - **Title:** "{autor} em #{canal}" for a text channel, "{autor} em {sala}" for a room.
  - **Body:** the message text with whitespace runs collapsed to one space, cut at 140 characters with "…". With no
    text (an image only) it reads "Enviou uma imagem".
  - **Limits in Rust:** `notify_mention` cuts the title at 200 and the body at 300 characters again.
  - **Dry run:** with `NIGHTJAR_NOTIFY_DRY_RUN=1` it only logs `notify (dry run): channel {id}`, never the text.
  - **Sound:** Windows' default; the app sets no sound.
- **D11. The message tint.**
  - **Which rows:** a row gets `.mention` only when a message by someone else mentions me (my id in `mentions`, or
    `mentions_everyone`).
  - **Tokens:** a token is styled only when the server stored it. `@me` and `@todos` use `.at.me`
    (`--chat-mention-me`); someone else uses `.at` (`--chat-mention`). Text in `--text`, weight 600.
  - **Not styled:** a name that is not stored (a disabled user, a typo) stays plain text.
  - **Links:** mentions inside a link are not styled. Links are split first.
  - **Time:** the row's time is in `--muted` (the sketch: `--faint` falls to 4.21:1 on the light sky).
- **D12. Icons and credits** (`design/README.md`, "Third-party drawings"):
  - `at`: the sketch's drawing, which is Feather's `at-sign` scaled (radius 3.6). Credited as Feather-derived.
  - `bell`: Feather's `bell`, for "Reativar".
  - `bellOff`: the sketch's own drawing (`M8.5 5.2A6 6 0 0 1 18 10v4l1.5 2.5M6 9.5V14l-1.5 2.5h10M10 20h4M3 3l18 18`).
    It is not Feather's `bell-off`, so it is credited as drawn for Nightjar on 2026-11-11.
  - `more`: Feather's `more-horizontal`.
  - Feather's MIT notice already ships in `app/public/licenses/`.
- **Provisional strings** (the user reviews them at use):
  - "Pessoas", "na chamada", "todos", "avisa o grupo inteiro", "↑ ↓ escolhe · Enter ou Tab insere · Esc fecha"
    (from the sketch);
  - "Silenciar", "Reativar", "Opções de {nome}" (the ⋯ button's label), "silenciado" (screen-reader text of the
    bell);
  - "{n} menções" / "1 menção" (screen-reader text of the pill);
  - "{autor} em #{canal}", "{autor} em {sala}", "Enviou uma imagem".

## Global Constraints

- **Language:** code, identifiers, logs and commits in English; every UI string in pt-BR in `app/src/copy.ts`.
- **API version stays 1.** Every addition is optional for old apps:
  - new fields on `Message` and `hello_ok`;
  - the new event types `mention_count` and `mute_updated`.

  The 4c app ignores all of them: its `reduce` returns the state for an unknown type, and `ws.ts` passes any object
  frame. The server is deployed before the app.
- **Backend:**
  - errors are `{"code"}`;
  - every JSON-body route uses `ApiJson<T>`;
  - every transaction that reads then writes uses `BEGIN IMMEDIATE`;
  - events go out after the commit.
- **Per-user events:** `mention_count` and `mute_updated` carry `#[serde(skip)] #[ts(skip)] user_id`, like
  `ReadUpdated`. The connection loop drops them for every other user.
- **`api-types/` is regenerated** with the existing export test and committed (ts-rs).
- **No HTML from message text:** message text stays React text nodes, and mention tokens are `<span>`s around text
  nodes.
- **Styling:** class-based CSS on the tokens. The `shell-css.test.ts` rules hold:
  - the accent and the chat's accent tints are never `color`;
  - font sizes come from tokens;
  - motion is at most 200 ms;
  - in-flow elements have no border.

  The contrast gate (`node design/tools/contrast.mjs --css app/src/theme/tokens.css`) passes. It gains an
  `accent-ink` on `accent` row (the pill) if it has none.
- **Icons:** the set's stroke style, 24-unit viewBox, credited per D12.
- **Agents:**
  - test accounts and the test stack only; never `tailscale serve`;
  - the definitive stack is running again at the end of each block;
  - every agent check that could raise a real toast runs with `NIGHTJAR_NOTIFY_DRY_RUN=1`, except Task 6 Step 6.

## Review Focus

1. **A mention is edited away or deleted before I read it,** in a chat my app never loaded.
   - Expected: my count drops at once, on every PC.
   - Pinned by: Task 2, `edit_removing_a_mention_lowers_the_count` and `deleting_a_mention_lowers_the_count` (a
     WS client of the mentioned user gets `mention_count` with the lower value; the author's own connection gets
     none).
2. **I post `@todos` (or mention myself).**
   - Expected: everyone else's count rises; mine does not, my row is not tinted, and no toast shows on my other PC.
   - Pinned by:
     - Task 2, `own_todos_counts_for_others_only`;
     - Task 3, `own_message_never_notifies` and `own_message_is_not_tinted`.
3. **Mention-like text that is not a mention:** an e-mail, a URL path, `@@`, a trailing dot, a different case, a
   longer name sharing a prefix, a disabled user.
   - Expected: D4 exactly, the same in the server and the app.
   - Pinned by:
     - Task 1, `find_mentions_case_table`;
     - Task 3, `find_mentions_case_table` (the same rows);
     - Task 1, `disabled_user_is_not_mentioned`.
4. **A muted channel gets a direct mention and an `@todos`.**
   - Expected: no toast, no count; the row is dimmed with its dot.
   - Then on "Reativar": the count shows (the server kept counting).
   - Pinned by:
     - Task 3, `muted_channel_never_notifies` and `muted_row_has_no_count`;
     - Task 2, `muted_channel_still_counts`.
5. **The same `message_created` arrives twice** (the overlap after a reconnect), or a burst arrives while the
   window is hidden.
   - Expected: one toast per message, never two for one id.
   - Pinned by: Task 3, `same_message_notifies_once`.

---

## File structure

**Backend:**
- `backend/migrations/0005_mentions.sql` (new): the spec's SQL.
- `backend/src/mentions.rs` (new): the finder, storing, counting, the affected users.
- `backend/src/mutes.rs` (new): the endpoint, the muted list.
- `backend/src/messages.rs`: store mentions on send and edit, the row's new columns, the count events.
- `backend/src/api.rs`: `Message`, `ChannelMentions`, `SetMuteRequest`, `HelloOk`, the two events, `export_all`.
- `backend/src/ws/mod.rs`: `hello_ok` fields, the per-user filter.
- `backend/src/lib.rs`: the route.
- Tests: `backend/tests/mentions.rs` (new), `backend/tests/migrations.rs`, `backend/tests/ws.rs`.
- `api-types/*` (regenerated).

**App:**
- `app/src/chat/mentions.ts` (new): the finder, the display split, `mentionsMe`.
- `app/src/chat/mention-picker.ts` (new): the `@` list model.
- `app/src/chat/notify.ts` (new): `shouldNotify`, the notifier, the toast text.
- `app/src/state/reducer.ts`, `app/src/chat/read-state.ts`, `app/src/ui/shell-model.ts`.
- `app/src/ui/ChatMessage.tsx`, `app/src/ui/ChatComposer.tsx`, `app/src/ui/Sidebar.tsx`, `app/src/ui/ChatBand.tsx`
  (`CallChatButton`), `app/src/ui/Shell.tsx`.
- `app/src/lib/api.ts` (`setMute`), `app/src/lib/window-visibility.ts` (`watchWindowFocus`), `app/src/lib/notify.ts`
  (new: invoke and listen).
- `app/src/ui/icons.tsx`, `app/src/ui/shell.css`, `app/src/copy.ts`, tests next to each.
- `design/README.md`, `design/tools/contrast.mjs`.

**Tauri:**
- `app/src-tauri/Cargo.toml` + `Cargo.lock` (**[needs ok]**).
- `app/src-tauri/src/notify.rs` (new).
- `app/src-tauri/src/lib.rs`: the plugin, the command, the handler.

---

### Task 1: Migration 0005, the mention finder, mentions on send and edit

**Files:**
- Create: `backend/migrations/0005_mentions.sql`, `backend/src/mentions.rs`, `backend/tests/mentions.rs`
- Modify: `backend/src/lib.rs` (`mod mentions`), `backend/src/messages.rs`, `backend/src/api.rs`, `api-types/*`
- Test: `backend/tests/migrations.rs`, `backend/tests/mentions.rs`, unit tests in `mentions.rs`

**Interfaces:**
- Produces:
  - `pub struct Found { pub user_ids: Vec<i64>, pub everyone: bool }` (ids sorted, deduped);
  - `pub fn find_mentions(body: &str, active: &[(i64, String)]) -> Found`: pure, the D4 rule; `active` holds each
    active user's id and username;
  - `pub async fn active_users(conn: &mut SqliteConnection) -> Result<Vec<(i64, String)>, ApiError>`
    (`disabled_at IS NULL`);
  - `pub async fn store(conn: &mut SqliteConnection, message_id: i64, found: &Found) -> Result<(), ApiError>`: it
    replaces the message's rows in `message_mentions` and sets `messages.mentions_everyone`;
  - `Message` gains `mentions: Vec<i64>` (`#[ts(type = "Array<number>")]`) and `mentions_everyone: bool`;
  - `select_message!` gains `m.mentions_everyone` and
    `(SELECT group_concat(mm.user_id) FROM message_mentions mm WHERE mm.message_id = m.id)`. `message_from_row`
    parses that and sorts the ids.

- [ ] **Step 1: Failing tests.**
  - `find_mentions_case_table` (unit). With active users `jp` (1), `jp.silva` (2), `Bia` (3):

    | Body | `user_ids` | `everyone` |
    |---|---|---|
    | `@jp oi` | [1] | false |
    | `oi @JP,` | [1] | false |
    | `@jp.` and `@jp-` | [1] | false |
    | `oi @jp...` and `@jp._-` | [1] | false |
    | `@jp.silva` | [2] | false |
    | `@jpx` | [] | false |
    | `joao@jp.com` | [] | false |
    | `ação@jp` | [] | false |
    | `https://x.com/@jp` | [] | false |
    | `@@jp` | [] | false |
    | `(@jp)` and `"\n@bia"` | [1] and [3] | false |
    | `@jp @JP @bia` | [1, 3] | false |
    | `@todos` and `@Todos!` | [] | true |
    | `@todosx` | [] | false |
    | `@` and `@ jp` | [] | false |
  - `migration_0005_applies` (`tests/migrations.rs`): the new column defaults to 0, and the two tables exist.
  - `tests/mentions.rs`:
    - `send_stores_mentions`: a POST with `@member @todos` returns `mentions: [member_id]`, `mentions_everyone:
      true`; history carries the same; `message_created` carries the same.
    - `disabled_user_is_not_mentioned`: disable a user, then `@them` → `mentions: []`.
    - `edit_replaces_mentions`: the edit's response and `message_updated` carry the new set; `@todos` removed →
      `mentions_everyone: false`.
    - `idempotent_retry_keeps_mentions`: the same `client_id` again returns the stored mentions.
    - `deleting_a_message_or_channel_removes_mention_rows`: a count of `message_mentions` rows is 0 after each.
- [ ] **Step 2: Run** `cargo test` (with the session's `CARGO_TARGET_DIR`). Expected: it fails to compile on the
  missing items.
- [ ] **Step 3: Implement.**
  - On send, after the insert in the same transaction: `active_users`, `find_mentions`, `store`.
  - On edit: the same, after the update.
  - Regenerate `api-types/` with the existing export test, and commit it.
- [ ] **Step 4: Run** `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`. Expected:
  every suite ok.
- [ ] **Step 5: Commit** `feat(chat): store mentions on send and edit (migration 0005)`.

### Task 2: Mention counts, mute, `hello_ok`, per-user events

**Files:**
- Create: `backend/src/mutes.rs`
- Modify: `backend/src/mentions.rs`, `backend/src/messages.rs`, `backend/src/api.rs`, `backend/src/ws/mod.rs`,
  `backend/src/lib.rs`, `api-types/*`
- Test: `backend/tests/mentions.rs`, `backend/tests/ws.rs`, unit tests in `ws/mod.rs`

**Interfaces:**
- Consumes: `Found`, `store`, `active_users` (Task 1).
- Produces:
  - `pub async fn count(conn: &mut SqliteConnection, user_id: i64, channel_id: i64) -> Result<i64, ApiError>`.
    It counts messages in the channel with `id >` my read position and `author_id != user_id`, that have
    `mentions_everyone = 1` or a `message_mentions` row for me;
  - `pub async fn counts(pool: &SqlitePool, user_id: i64) -> Result<Vec<ChannelMentions>, ApiError>`: channels
    with a count above 0, one grouped query joined on `channel_reads`;
  - `pub fn affected(before: Option<&Found>, after: Option<&Found>, active: &[(i64, String)], author: i64) -> Vec<i64>`:
    pure. It is the union of both sets, or every active user when either has `everyone`, minus the author, sorted;
  - `ChannelMentions { channel_id, count }`; `HelloOk` gains `mentions: Vec<ChannelMentions>` and
    `muted: Vec<i64>` (`#[ts(type = "Array<number>")]`);
  - `ServerMessage::MentionCount { channel_id, count, #[serde(skip)] #[ts(skip)] user_id }`;
  - `ServerMessage::MuteUpdated { channel_id, muted: bool, #[serde(skip)] #[ts(skip)] user_id }`;
  - `SetMuteRequest { muted: bool }`; `PUT /api/channels/{id}/mute` (`mutes::set`), and
    `pub async fn muted(pool, user_id) -> Result<Vec<i64>, ApiError>`.

- [ ] **Step 1: Failing tests** (`tests/mentions.rs` with WS clients, unless noted).
  - `mention_raises_the_count`: B sends `@A`; A's connection gets `mention_count {count: 1}`; B's gets none.
  - `own_todos_counts_for_others_only` (Review Focus 2): A sends `@todos @A`. B and C each get `count: 1`. A gets no
    raise; A's count is 0 (a reconnect's `hello_ok.mentions` has no entry for that channel).
  - `edit_removing_a_mention_lowers_the_count` (Review Focus 1): B sends `@A`, then edits it to `oi`. A gets
    `count: 0`. Adding `@A` back gives `count: 1` and no new `message_created`, so it does not notify (D9).
  - `deleting_a_mention_lowers_the_count` (Review Focus 1): the same with a delete, and also by an admin.
  - `reading_clears_the_count`: A posts a read past the mention → A gets `count: 0`.
  - `sending_moves_my_count`: A has a mention in the channel and sends there. The read moves, and A gets
    `count: 0`.
  - `hello_ok_carries_mentions_and_muted`: after a mention and a mute, a fresh `hello_ok` has
    `mentions: [{channel_id, count: 1}]` and `muted: [channel_id]`. A channel with no saved position reports none:
    the positions are saved before the count.
  - `mute_round_trip`:
    - `PUT … {muted: true}` → 204, and both of A's connections get `mute_updated {muted: true}`, while B's gets
      none;
    - again → 204 and no event;
    - `{muted: false}` → event;
    - an unknown channel → `404 not_found`;
    - `{}` → `400 invalid_body`.
  - `muted_channel_still_counts` (Review Focus 4): mute, then a mention → `mention_count {count: 1}` still comes.
  - `deleting_a_channel_drops_mutes`: no `channel_mutes` row is left.
  - Unit (`ws/mod.rs`, next to the `ReadUpdated` filter test): `MentionCount` and `MuteUpdated` reach only their
    owner's connection.
  - Unit `affected_*`: union, `everyone` before or after → all active users, the author removed.
- [ ] **Step 2: Run** `cargo test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The counts are computed inside each transaction, after its writes, and the events are sent after the commit.
  - Delete reads the message's mentions before deleting it.
  - The ws filter becomes one arm for the three per-user variants.
  - In `hello_ok`, `counts` runs after `read_positions`, which saves the missing positions first.
  - Regenerate `api-types/`.
- [ ] **Step 4: Run** fmt, clippy, `cargo test`. Expected: every suite ok.
- [ ] **Step 5: Commit** `feat(chat): mention counts and mute on the server`.

### Task 3: App models: state, the finder, counts, notifications, the `@` list

**Files:**
- Create: `app/src/chat/mentions.ts`, `app/src/chat/mention-picker.ts`, `app/src/chat/notify.ts` and their tests
- Modify: `app/src/state/reducer.ts`, `app/src/chat/read-state.ts`, `app/src/ui/shell-model.ts`, `app/src/copy.ts`
- Test: `reducer.test.ts`, `read-state.test.ts`, `shell-model.test.ts`

**Interfaces:**
- Consumes: the new `api-types` (Tasks 1–2).
- Produces:
  - **State** (`ServerState`):
    - `mentions: Map<number, number>` (only counts above 0) and `muted: Set<number>`;
    - set by `hello_ok`; `mention_count` sets or deletes the entry; `mute_updated` adds or removes;
    - `channel_deleted` drops both;
    - an unknown channel id is ignored.
  - **The finder** (`chat/mentions.ts`):
    - `findMentions(text: string, active: { id: number; username: string }[]): { userIds: number[]; everyone: boolean }`:
      the D4 rule;
    - `type MentionPiece = { kind: "text"; text: string } | { kind: "mention"; text: string; me: boolean }`;
    - `splitMentions(text: string, stored: (name: string) => { me: boolean } | null): MentionPiece[]`: it finds the
      tokens with the D4 rule and styles only the names `stored` returns. The joined `text` equals the input;
    - `mentionsMe(m: Message, meId: number): boolean`: `m.author_id !== meId && (m.mentions_everyone ||
      m.mentions.includes(meId))`.
  - **Counts** (`chat/read-state.ts`):
    - `type CountState = ReadState & Pick<ServerState, "mentions" | "muted">`;
    - `mentionCount(s: CountState, channelId: number, shownAndRead: boolean): number`: 0 when muted or
      `shownAndRead`, else the count;
    - `countLabel(n: number): string`: `"99+"` above 99;
    - `callChatBadge(s: CountState, myRoomId: number | null, myRoomChatOpen: boolean): { count: number; dot: boolean }`:
      with a count, `dot: false`; otherwise `dot` is `callChatDot`.
  - **Sidebar models** (`shell-model.ts`):
    - `SidebarTextChannel` gains `mentions: number` and `muted: boolean`, and `SidebarChannel` (rooms) gains the
      same;
    - `sidebarTextChannels` and `sidebarChannels` fill them with the `ShownRead` rule of 4c.
  - **The `@` list model** (`chat/mention-picker.ts`):
    - `mentionQuery(text: string, caret: number): { start: number; query: string } | null`;
    - `type PickerItem = { kind: "user"; id: number; username: string; inCall: boolean } | { kind: "everyone" }`;
    - `pickerItems(query: string, users: User[], meId: number, inCall: (id: number) => boolean): PickerItem[]`, D8;
    - `insertMention(text: string, caret: number, start: number, name: string): { text: string; caret: number }`.
  - **Notifications** (`chat/notify.ts`):
    - `type NotifyContext = { meId: number; muted: Set<number>; known: (channelId: number) => boolean; windowFocused: boolean; visibleChatId: number | null }`;
    - `shouldNotify(m: Message, ctx: NotifyContext): boolean`, D9;
    - `toastText(m: Message, author: string, channel: Channel): { title: string; body: string }`, D10;
    - `createNotifier(show: (channelId: number, t: { title: string; body: string }) => void): { onMessage(m: Message, ctx: NotifyContext, author: string, channel: Channel): void }`.
      It remembers the last 200 ids.
  - **Copy:** every string from the provisional list, under `copy.chat.mentions`, `copy.shell.mute` and
    `copy.notify`.

- [ ] **Step 1: Failing tests.**
  - `find_mentions_case_table` (`mentions.test.ts`): the rows of Task 1's table, with the same users and the same
    expected values (Review Focus 3).
  - `split_mentions_styles_only_stored_names`: `"@jp e @bia"` with only `jp` stored gives a `mention` piece for
    `@jp` (`me` as given) and text for `@bia`; the pieces join back to the input.
  - `own_message_is_not_tinted` (Review Focus 2): `mentionsMe` is false for my own `@todos`, and true for
    someone else's `@todos` and for my id in `mentions`.
  - **Reducer:**
    - `hello_ok_sets_mentions_and_muted`;
    - `mention_count_zero_removes_the_entry`;
    - `mute_updated_toggles`;
    - `channel_deleted_drops_counts_and_mute`;
    - `unknown_channel_count_is_ignored`.
  - **`read-state.test.ts`:**
    - `mention_count_on_the_shown_channel_follows_counts_as_read`: the four cases of 4c's D4 test, for the count;
    - `muted_row_has_no_count` (Review Focus 4);
    - `count_label_caps_at_99`: 99 → "99", 100 → "99+";
    - `call_chat_badge_count_replaces_the_dot`: with a count, `{count: 2, dot: false}`; muted with unread,
      `{count: 0, dot: true}`; my room's chat open, `{count: 0, dot: false}`.
  - **`shell-model.test.ts`:** rows carry `mentions` and `muted`; a room row with a count has `mentions > 0`.
  - **`mention-picker.test.ts`:**
    - `query_after_at`:
      - `"oi @b|"` → `{start: 3, query: "b"}`;
      - `"oi @|"` → query `""`;
      - `"a@b|"` → null;
      - `"@b c|"` → null;
    - `the_at_list_filter` (spec, Test-driven):
      - me and disabled users left out;
      - prefix without case;
      - name order;
      - at most 8;
      - "todos" last when it matches the query (`"to"` yes, `"b"` no);
      - nothing → `[]`;
    - `in_call_is_marked`;
    - `insert_mention_adds_one_space`: `"oi @b"` → `"oi @bia "` with the caret after the space; with a space already
      after the caret, no second space.
  - **`notify.test.ts`:**
    - `notifies_when_unfocused` / `notifies_when_focused_but_another_chat_is_visible`;
    - `no_toast_when_focused_and_that_chat_visible`;
    - `own_message_never_notifies` (Review Focus 2);
    - `muted_channel_never_notifies` (Review Focus 4), for a direct mention and for `@todos`;
    - `unknown_channel_never_notifies`;
    - `same_message_notifies_once` (Review Focus 5): `onMessage` twice with one id → `show` once; 201 other ids
      later, the first id notifies again;
    - `toast_text`:
      - "bia em #geral" and "bia em Sala principal";
      - whitespace collapsed;
      - 141 characters cut to 140 plus "…" (counted as Unicode scalar values);
      - an image-only message → "Enviou uma imagem".
- [ ] **Step 2: Run** `npm --prefix app run check`. Expected: FAIL on the missing modules and members.
- [ ] **Step 3: Implement.** Pure code only; no component changes in this task.
- [ ] **Step 4: Run** `npm --prefix app run check`. Expected: pass.
- [ ] **Step 5: Commit** `feat(chat): mention, count, notify and @-list models`.

### Task 4: Mentions in the messages and the `@` list in the composer

**Files:**
- Modify: `app/src/ui/ChatMessage.tsx`, `app/src/ui/ChatComposer.tsx`, `app/src/ui/ChatView.tsx` (pass users,
  `meId`, `inCall`), `app/src/ui/Shell.tsx` (props only), `app/src/ui/icons.tsx` (`at`), `app/src/ui/shell.css`,
  `design/README.md` (`at`)
- Test: `ChatMessage.test.tsx`, `ChatComposer.test.tsx`, `icons.test.tsx`, `shell-css.test.ts`

**Interfaces:**
- Consumes: `splitMentions`, `mentionsMe`, `mentionQuery`, `pickerItems`, `insertMention` (Task 3).
- Produces:
  - `ChatMessage` gains `meId: number` and `nameOf(id: number): string | null` (active users only). The body runs
    `splitLinks` first, then `splitMentions` on each text piece.
  - `ChatComposerProps` gains:
    - `users: User[]`;
    - `meId: number`;
    - `inCall(id: number): boolean`.
  - `ChatComposer` exports `export function pickerKey(e: KeyLike & { key: string }): "up" | "down" | "pick" | "close" | null`.
    It returns null while an IME composes, and `"pick"` for Enter or Tab without Shift.
  - The list is a `MentionPicker({ items, active, onPick, id })` component inside `ChatComposer.tsx`, rendered only
    while open. While open, its Esc goes through `useEscapeLayer`, so the chat's Esc does not fire.

- [ ] **Step 1: Failing tests** (`renderToStaticMarkup` and the pure helpers).
  - `mention_row_is_tinted`: someone else's message with my id in `mentions` has the class `mention` and a
    `.at.me` span `@jp`. My own `@todos` has no `mention` class.
  - `other_mention_token`: `@bia` stored, not me → `.at` without `me`; an unstored `@zé` is plain text.
  - `mention_inside_a_link_is_not_styled`: `https://x.com/@jp` stays one link.
  - `picker_renders_the_sketch_list`: with items for `bia` (in a call), `lu` and everyone, the markup has:
    - "Pessoas" and "na chamada";
    - the separator;
    - "todos" and "avisa o grupo inteiro";
    - the footer;
    - `role="listbox"`, `role="option"` and one `aria-selected="true"`.
  - `picker_key_mapping`: ArrowUp/ArrowDown/Enter/Tab/Escape; Shift+Enter → null; composing → null.
  - `composer_aria_when_open`: the textarea carries `aria-expanded="true"`, `aria-controls` and
    `aria-activedescendant`.
  - `icons.test.tsx`: `at` renders.
  - `shell-css.test.ts`:
    - `.m.mention` uses `--chat-mention-row`, and `.m.mention::before` uses `--accent` as `background`;
    - `.at` has `color: var(--text)` and `.at.me` `--chat-mention-me`;
    - the new classes are in its lists.
- [ ] **Step 2: Run** `npm --prefix app run check`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - CSS from the sketch: `.m.mention`, `.m.mention::before` (2 px, `position: absolute`, so no border), `.at`,
    `.at.me`, `.m.mention time` in `--muted`, and the list `.mention-picker` with its items, separator and footer.
  - The list sits above the composer, over the last messages (sketch).
  - The `at` credit goes in `design/README.md` (D12).
- [ ] **Step 4: Run** `npm --prefix app run check`, `npm --prefix app run build`, the contrast gate. Expected: pass.
- [ ] **Step 5: Commit** `feat(chat): mention tokens, tinted rows and the @ list`.

### Task 5: Counts and mute in the sidebar and on the call's chat button

**Files:**
- Modify: `app/src/ui/Sidebar.tsx`, `app/src/ui/ChatBand.tsx` (`CallChatButton`), `app/src/ui/Shell.tsx`,
  `app/src/lib/api.ts`, `app/src/ui/icons.tsx` (`bell`, `bellOff`, `more`), `app/src/ui/shell.css`,
  `design/README.md`, `design/tools/contrast.mjs`
- Test: `Sidebar.test.tsx`, `ChatBand.test.tsx`, `api.test.ts`, `icons.test.tsx`, `shell-css.test.ts`

**Interfaces:**
- Consumes: `SidebarTextChannel` / `SidebarChannel` with `mentions` and `muted`, `countLabel`, `callChatBadge`
  (Task 3); `Menu` / `MenuButton` (`ui/Menu.tsx`).
- Produces:
  - `api.setMute(channelId: number, muted: boolean): Promise<void>` (`PUT`, body `{muted}`);
  - `SidebarProps` gains `onSetMute(channelId: number, muted: boolean): void`;
  - `CallChatButton` props: `dot: boolean` stays, and `count: number` is added (the pill when above 0);
  - `MentionPill({ count })`: `<span class="mention-count">`, with the label in an `sr-only` text;
  - the ⋯ button carries `data-row-menu={id}`.

- [ ] **Step 1: Failing tests.**
  - **Text row:**
    - `text_row_count_replaces_the_dot`: `mentions: 2` → `.mention-count` "2" and "2 menções", no `.dot`;
    - `muted_text_row`: class `muted`, the `bellOff` icon with "silenciado", no count, the dot when unread, and
      the name not bold (CSS test).
  - **Room row:** `room_chat_button_shows_the_count`: with `mentions: 3` the chat button has the class `has-count`
    and the pill. CSS: `.chan-chat.has-count` is visible with no hover.
  - **The row menu:** `row_menu_items`: the ⋯ button's label is "Opções de geral". The menu item is "Silenciar" when
    not muted and "Reativar" when muted, and choosing it calls `onSetMute(id, !muted)`. Call it the way
    `Sidebar.test.tsx` calls handlers.
  - **The call's chat button:** `call_button_count`: `count: 4` → the pill and no `.chat-dot`; `count: 0, dot: true`
    → the dot, as today.
  - **API:** `set_mute_puts_the_flag` (`api.test.ts`).
  - **Icons:** `icons.test.tsx`: `bell`, `bellOff` and `more` render.
  - **CSS:** `shell-css.test.ts`:
    - `.mention-count` has `background: var(--accent)` and `color: var(--accent-ink)`;
    - `.chan.muted` uses `--faint`;
    - the new classes are in its lists.
- [ ] **Step 2: Run** `npm --prefix app run check`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The text row becomes `.chan-row` with the row button and the ⋯ button. `data-text-channel` stays on the row
    button, so the focus return of 4c still works.
  - Shell wires:
    - `onSetMute` → `api.setMute`, logging a failure with `console.warn`;
    - `callChatBadge` → the band's and the corner's `CallChatButton`.
  - Add the contrast row `accent-ink` on `accent`.
  - Add the credits for `bell`, `bellOff` and `more` (D12).
- [ ] **Step 4: Run** `npm --prefix app run check`, `npm --prefix app run build`, the contrast gate. Expected: pass.
- [ ] **Step 5: Commit** `feat(chat): mention counts and mute in the list`.

### Task 6: Desktop notifications **[needs ok: dependency, D1]**

**Files:**
- Modify: `app/src-tauri/Cargo.toml`, `app/src-tauri/Cargo.lock`, `app/src-tauri/src/lib.rs`
- Create: `app/src-tauri/src/notify.rs`, `app/src/lib/notify.ts`
- Modify: `app/src/lib/window-visibility.ts` (`watchWindowFocus`), `app/src/ui/Shell.tsx`
- Test: unit tests in `notify.rs`, `app/src/lib/window-visibility.test.ts`, `app/src/lib/notify.test.ts`

**Interfaces:**
- Consumes: `createNotifier`, `shouldNotify`, `toastText` (Task 3); `tray::show_main` (`tray.rs`).
- Produces:
  - **Rust:**
    - `#[tauri::command] fn notify_mention(app: AppHandle, channel_id: i64, title: String, body: String) -> Result<(), String>`.
      It cuts the text with `truncate_chars(&str, usize) -> String` (200 / 300). It shows the toast with
      `.extra("channel_id", channel_id)` and no sound set. With `NIGHTJAR_NOTIFY_DRY_RUN=1` it only logs
      `notify (dry run): channel {id}`;
    - `fn channel_of(action: &ActionPerformed) -> Option<i64>`: the `tap` action's `extra.channel_id`; any other
      action is `None`;
    - in `setup`: `app.notification().on_action(…)`. On a channel, it calls `tray::show_main(app)` and
      `app.emit("notification-open", channel_id)`;
    - the plugin is registered after `single_instance`.
  - **Page:**
    - `notifyMention(channelId, t)`: an invoke, failures logged;
    - `onNotificationOpen(cb: (channelId: number) => void): () => void`;
    - `watchWindowFocus(cb: (focused: boolean) => void): () => void`: Tauri's `onFocusChanged` plus one
      `isFocused()` at start. Outside Tauri it uses window `focus` / `blur`.
  - **Shell:**
    - on `message_created`, `notifier.onMessage(...)` with `visibleChatId` (the shown chat when `!windowHidden`
      and not covered by a full-screen share, else null);
    - `notification-open` opens that chat through the same step as the row's chat button (`chatStep` row). A
      deleted channel is ignored.

- [ ] **Step 1: Failing tests.**
  - **Rust:**
    - `truncate_counts_scalar_values` (a multi-byte case at the cut);
    - `channel_of_reads_tap_only`: `ActionPerformed` parsed from JSON with `actionId: "tap"` and
      `extra.channel_id` → `Some`; another action, or no `extra` → `None`;
    - `dry_run_reads_the_env_var` (a pure `dry_run(value: Option<&str>) -> bool`: only `"1"`).
  - **TS:**
    - `watch_window_focus_outside_tauri_uses_focus_and_blur` (`window-visibility.test.ts`, the existing fake-window
      style);
    - `notify_mention_invokes_the_command` (`notify.test.ts`, with the invoke mocked as the other `lib/` tests do).
- [ ] **Step 2: Run** `cargo test` in `app/src-tauri` and `npm --prefix app run check`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Add `tauri-plugin-notification = "=2.8.1"`.
  - Record:
    - `git diff --stat Cargo.lock`;
    - the new crates (`cargo tree -i notify-rust`).
- [ ] **Step 4: Run** src-tauri `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`;
  `npm --prefix app run check`, `npm --prefix app run build`. Expected: pass. Then build the installer once
  (`npm run tauri build -- --bundles nsis`) and record its size against 1,976,236 bytes. Above +500 KB, stop for the
  user.
- [ ] **Step 5: Commit** `feat(app): desktop notifications for mentions`.
- [ ] **Step 6: [needs ok] Toast probe** (run by the session after the task review, not by the implementer).
  - One `tauri dev` run on the test stack, *without* the dry run. Client B (headless) sends `@e2e-admin` while A's
    window is minimized.
  - Record:
    - the toast shows (PowerShell's name in dev is expected);
    - the sound plays (the user says);
    - **the user clicks the toast**: the window comes up and that chat opens;
    - a toast left to go to the Action Center opens nothing when clicked (the documented limit);
    - (optional, user) B also sends `@e2e-admin <b>&"x"</b>`, and the toast shows that text literally, with no markup.
  - If the click does nothing in dev, record it. It is checked again on the installed build at M1.

### Task 7: Checks, live check, merge, deploy, installer, results (run by the session)

- [ ] **Step 1: Checks** at the branch tip:
  - backend fmt, clippy, `cargo test`;
  - src-tauri fmt, clippy, test;
  - `npm --prefix app run check` and `run build`;
  - the contrast gate.

  Record the outputs.
- [ ] **Step 2: [needs ok] Live check, headless** (`ui-shots.ps1 -Start -Clients 2`, test stack: the branch backend
  on `config.e2e.local.toml`; A = `e2e-admin`, B = `e2e-member`).
  - **Counts:**
    - B sends `@e2e-admin` in a text channel → A's row shows 1;
    - A opens it at the end → no count, not even a blink (sampled, as 4c's D4);
    - B sends `@todos` in a room → A's room chat button shows the count with no hover;
    - B edits the mention away → 0;
    - B deletes one → the count drops.
  - **Mute:**
    - A mutes the text channel from ⋯ → the row is dimmed, with the bell and no count;
    - a second client logged in as A follows at once;
    - "Reativar" shows the kept count.
  - **The `@` list:**
    - typing `@e2` shows `e2e-member` and not A;
    - Enter inserts `@e2e-member `, and does not send;
    - Esc closes the list and the chat stays;
    - a second Esc closes the chat.
  - **Reconnect:** stop and start the test backend; `hello_ok` restores the counts and the mutes.
  - **Screenshots:** a tinted mention row next to the sketch's "Menções" frame; the list next to the sketch.
- [ ] **Step 3: [needs ok] Windowed check** (`share-clients.ps1`: `tauri dev` A with `NIGHTJAR_NOTIFY_DRY_RUN=1`,
  Edge B with a temporary profile).
  - A focused with that chat on screen, B mentions A → no dry-run log line.
  - A minimized (through the app's window API, no OS input) → one `notify (dry run): channel {id}`.
  - A focused but another chat shown → one line.
  - Muted → none. B's own `@todos` on B's side → none.
  - In a call: my room's chat button shows the count in place of the dot.
- [ ] **Step 4: The final whole-branch review's findings are closed**, and Step 1 is rerun if code changed.
- [ ] **Step 5: [needs ok] Merge, push, deploy** (nobody in a call; the user confirms):
  1. Fast-forward `main`; push.
  2. Build `main`'s backend into `backend\target\debug`.
  3. Stop the stack, then copy `backend\data\main\app.db` (and `-wal`/`-shm`) to `app.db.<date>-before-0005`.
     Record the path and the sha256.
  4. Start the definitive stack. Check `/health` locally and on the tailnet, and `_sqlx_migrations` up to 5.
  5. Delete the branch with `git branch -d` only with the user's ok.
- [ ] **Step 6: [needs ok] Installer and M1.** `npm run tauri build -- --bundles nsis` from `main`, for the group
  test. In M1:
  - a real toast with the window in the tray, and its sound;
  - a click that opens the chat;
  - a muted channel stays quiet;
  - the counts across two PCs.
- [ ] **Step 7: Results and notes.**
  - Write `docs/plans/2026-11-12-plan-4d-results.md`:
    - raw outputs, including the RED lines;
    - the dependency diff and the installer size;
    - the toast probe;
    - the live and windowed findings;
    - the rulings and the provisional strings.
  - Update the `CLAUDE.md` "Plan 4 (chat)" notes (the D1 choice, the count events, the dry-run variable, the
    backup path) and roadmap row 4.
  - Record D2 in the spec's "Mentions, mute and notifications (4d)" section (user, 2026-11-12): the server computes
    the counts and sends `mention_count` only to that person's connections; the app never computes a count;
    `hello_ok.mentions` is the truth after a reconnection.
  - Commit `docs(plan-4d): results`.

## Not in this plan

- An in-app on/off switch for notifications, quiet hours, or a per-person mute. Windows' own settings and Focus
  Assist turn the app's toasts off.
- A count on the tray icon (spec: none).
- Coalescing several toasts into one.
- A click on a toast that is already in the Action Center (the plugin's documented limit).
- Mentions of roles or groups other than `@todos`; mention suggestions by display name (there are only usernames).
- Link previews (4e).

## Model per task (proposed)

- Opus 5.5 implementers for:
  - Task 2 (counts across transactions, per-user events);
  - Task 4 (composer keyboard and ARIA);
  - Task 5 (row restructure, menu, focus);
  - Task 6 (Rust plugin wiring, Shell).
- Sonnet 5.5 implementers for:
  - Task 1 (a pure finder against a fixed table, plus storage);
  - Task 3 (pure models with listed tests).
- Opus reviewers throughout.
- Final whole-branch review: Opus 5.5, effort high.
- Task 7 is run by the session.
