# Plan 4a — Voice-room chat (text) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every voice room gets its own text chat, read and written in and out of the call, in all the places the
Chat structure approves, with history, edit and delete, sending states, read positions and the in-call dot.

**Architecture:** The backend adds migration `0003` (`messages`, `channel_reads`), five REST routes and four
WebSocket events, and `hello_ok` carries each user's read positions and each channel's newest message id. The
app keeps read positions and newest ids in the server state (reducer), holds only the open chat's messages in a
`ChatSession` (pure list model + REST transport), and renders the chat on the stage (out of a call, or open in a
call under the call's band) or in a 340 px side panel while watching a share. Links open in the system browser
through a new Tauri command that calls `ShellExecuteW`.

**Tech Stack:** Rust backend (axum 0.8.9 with its default `query` feature, sqlx 0.9.0, ts-rs), Tauri 2 (Rust,
`windows-sys` =0.61.2 gains the `Win32_UI_Shell` feature, approved in the spec), React 19 + TypeScript, vitest.
No new crate or npm package.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` — "Chat structure" (incl. the
2026-11-11 amendment), "Plan 4 (chat) — detailed design" (Stages 4a, Schema 0003, History, Messages, Look of the
messages, API (4a), Sending, Read state, Permissions, Mandatory checks, Test-driven). Approved sketch (reference,
never code): `Documents\www\nightjar-design\chat-mensagens.html`, frames 1, 1b, 2, 3, 4, 5, 6. Base: `main` at
`dc07516`. Branch: `plan-4a/voice-room-chat`.

## Global Constraints

- Code, identifiers, logs and commits in English; every UI string in pt-BR in `app/src/copy.ts`.
- Backend errors are always `{"code": "..."}`; every JSON body goes through `ApiJson<T>`; every read-then-write
  transaction uses `BEGIN IMMEDIATE`; hub events are sent after the commit.
- Migration `backend/migrations/0003_messages.sql` is exactly the spec's 4a SQL (approved with the spec), LF only.
- API version stays 1; the server is deployed before any app that uses the chat (the 3d app ignores the new
  events). Generated types in `api-types/` are regenerated and committed with the Rust change that causes them.
- The app's reducer must keep compiling after every task: a new `ServerMessage` variant gets a `case` in
  `app/src/state/reducer.ts` in the same task (returning `state` until Task 7 gives it meaning).
- Messages: trimmed on the server; 1–4000 Unicode scalar values (Rust `chars().count()`, TS `[...text].length`);
  `client_id` 1–64 chars of `[A-Za-z0-9-]`; page 50; `limit` 1–100; grouping window 300 s; send timeout 15 s; read
  posts at most one per 2 s plus one on close; link command limit 2048 characters.
- Message text is rendered only as React text nodes: no `dangerouslySetInnerHTML` anywhere under `app/src/chat/`
  or in the chat UI files.
- Styling: class-based CSS in `app/src/ui/shell.css` on the tokens; `shell-css.test.ts` rules hold (font sizes
  from `--t-*`/`--d-*`, no `color: var(--accent)`, motion ≤ 200 ms, no border on in-flow elements); the accent
  (gold) is never text. New tokens go through `node design/tools/contrast.mjs --css app/src/theme/tokens.css`.
- No new dependency of any kind beyond the `Win32_UI_Shell` feature. If `axum::extract::Query` does not compile
  without a `Cargo.toml` change, stop and report (that would be a new feature to ask for).
- No config key, no `.env`, no deploy-config change.
- Agents use test accounts and the test stack only; the definitive stack is running again at the end of each
  block; never touch `tailscale serve`. Steps that open a window, take focus, open the browser, switch stacks or
  restart the definitive stack are **[needs ok]**: ask in chat, check processes (no game, no anti-cheat) first.
- Commit only what each task lists; merge and push only with the user's ok.

## Review Focus

1. A connection drops after a send reached the server but before the app saw the confirmation; after the
   reconnection the message shows once, confirmed, never twice → Task 8, `reload_after_reconnect_keeps_one_copy_of_a_pending_send`.
2. I write from my other PC while this one has the chat open: the message appears once and does not count as
   unread or light the dot here → Task 7, `own_message_from_another_pc_moves_my_read_position`.
3. The room is deleted while its chat is open (or while a send is pending): the chat closes, nothing throws, later
   events for that id are ignored → Task 10, `deleting_the_open_room_closes_its_chat`.
4. Links with trailing punctuation, parentheses, uppercase schemes, `javascript:` or embedded quotes: the right
   text is linked and nothing but `http`/`https` reaches the Rust command → Task 4 tests.
5. A 4000-character message with no spaces, or 200 short lines, does not break the layout or the composer → Task 9,
   `message_text_wraps_anywhere` (CSS rule pinned) and the Task 12 RAM check with 200 messages.

---

## File structure

Backend: `backend/migrations/0003_messages.sql` (new), `backend/src/messages.rs` (new: handlers and queries),
`backend/src/extract.rs` (`ApiQuery`), `backend/src/api.rs` (types, events), `backend/src/channels.rs` (create
in a transaction), `backend/src/ws/mod.rs` (`hello_ok`, `read_updated` filter), `backend/src/lib.rs` (routes),
`backend/tests/messages.rs` (new), `backend/tests/migrations.rs`, `backend/tests/ws.rs`, `api-types/*`.

Tauri: `app/src-tauri/src/open_url.rs` (new), `app/src-tauri/src/lib.rs`, `app/src-tauri/Cargo.toml`.

App: `app/src/chat/` (new folder):
- `links.ts` — split text into text and links;
- `timeline.ts` — pure message-list model: merge, dedupe, pending, events, grouping, day separators, unread line;
- `read-state.ts` — read selectors, the in-call dot, the read poster;
- `session.ts` — `ChatSession`: load rules, paging, send/retry/edit/delete, reload, drafts;
- `open-url.ts` — the `invoke` wrapper.

UI: `app/src/ui/ChatView.tsx`, `ChatMessage.tsx`, `ChatComposer.tsx`, `ChatDeleteDialog.tsx`, `ChatBand.tsx` (new);
`Shell.tsx`, `Stage.tsx`, `Sidebar.tsx`, `AdminPage.tsx`, `icons.tsx`, `shell.css`, `copy.ts`,
`theme/tokens.css`, `settings/settings.ts`, `state/reducer.ts`, `App.tsx`.

---

### Task 1: Schema, types and read positions in `hello_ok`

**Files:**
- Create: `backend/migrations/0003_messages.sql`
- Modify: `backend/src/api.rs`, `backend/src/channels.rs`, `backend/src/ws/mod.rs`, `backend/tests/migrations.rs`,
  `backend/tests/ws.rs`, `backend/tests/channels.rs`, `api-types/*`, `app/src/state/reducer.ts`,
  `app/src/state/reducer.test.ts`

**Interfaces:**
- Produces (Rust, `api.rs`, all ids `#[ts(type = "number")]`, exported in `export_all`):
  - `Message { id, channel_id, author_id: i64, client_id: String, body: String, created_at: i64, edited_at: Option<i64> }`
    (`edited_at` with the existing optional-number pattern);
  - `ChannelRead { channel_id, last_read_message_id: i64 }`, `ChannelLatest { channel_id, message_id: i64 }`;
  - `ServerMessage::HelloOk` gains `reads: Vec<ChannelRead>` and `latest: Vec<ChannelLatest>` (only channels that
    have messages).
- Produces (TS): the regenerated types; `reducer.ts` compiles with the new `hello_ok` fields (ignored until Task 7).

- [ ] **Step 1: Failing tests.**
  - `tests/migrations.rs`: `migration_0003_creates_messages_and_reads` (both tables exist; `messages` has the
    unique `(author_id, client_id)`; `channel_reads` is `WITHOUT ROWID`) and
    `migration_0003_keeps_existing_channels` (run versions 1–2, insert a user and a channel, run all; the
    channel is there, no read rows).
  - `tests/channels.rs`: `creating_a_channel_saves_read_position_zero_for_active_users` (two active users and one
    disabled; after `POST /api/channels` the two active ones have a row with 0, the disabled one none);
    `deleting_a_channel_deletes_its_messages_and_reads` (insert rows with SQL, delete through the API, both tables
    empty for that channel).
  - `tests/ws.rs`: `hello_ok_saves_missing_read_positions_at_the_newest_message` (channel A with messages 1..3
    and no read row → `reads` has A at 3; channel B with no messages → 0; a channel with an existing row at 1 keeps
    1) and `hello_ok_lists_the_newest_message_per_channel` (`latest` has A → 3 and no entry for B).
- [ ] **Step 2: Run them** — `cargo test --manifest-path backend/Cargo.toml` (with `CARGO_TARGET_DIR` outside the
  repo; see Task 12). Expected: fail (no tables, no fields). Keep 2–3 RED lines.
- [ ] **Step 3: Implement.**
  - The migration file with the spec's SQL.
  - `channels::create` in a `BEGIN IMMEDIATE` transaction:
    the existing insert, then `INSERT INTO channel_reads (user_id, channel_id, last_read_message_id) SELECT id, ?, 0 FROM users WHERE disabled_at IS NULL`.
  - In the handshake, before building `HelloOk` (after subscribing, as today), one statement:
    `INSERT OR IGNORE INTO channel_reads (user_id, channel_id, last_read_message_id) SELECT ?, c.id, COALESCE((SELECT MAX(m.id) FROM messages m WHERE m.channel_id = c.id), 0) FROM channels c`,
    then read the user's rows and `SELECT channel_id, MAX(id) FROM messages GROUP BY channel_id`. A failure
    here is handled like the other snapshot queries.
  - Update the exhaustive `HelloOk` destructure in `tests/ws.rs`.
  - Regenerate `api-types` (`$env:UPDATE_API_TYPES = 1; cargo test --manifest-path backend/Cargo.toml --test api_types; Remove-Item Env:UPDATE_API_TYPES`).
  - Update the `hello()` builder in `reducer.test.ts`.
- [ ] **Step 4: Run** backend tests, `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings`,
  `npm --prefix app run check`. Expected: all pass.
- [ ] **Step 5: Commit**
```bash
git add backend/migrations/0003_messages.sql backend/src/api.rs backend/src/channels.rs backend/src/ws/mod.rs backend/tests/migrations.rs backend/tests/ws.rs backend/tests/channels.rs api-types app/src/state/reducer.ts app/src/state/reducer.test.ts
git commit -m "feat(chat): messages schema and read positions in hello_ok"
```

---

### Task 2: Messages API and events

**Files:**
- Create: `backend/src/messages.rs`, `backend/tests/messages.rs`
- Modify: `backend/src/extract.rs`, `backend/src/api.rs`, `backend/src/lib.rs`, `backend/README.md` (intro line
  gains "chat messages"), `api-types/*`, `app/src/state/reducer.ts`

**Interfaces:**
- Consumes: `Message` (Task 1), `AuthUser`, `ApiJson`, `ApiError`, `crate::now`, `channels::get`.
- Produces:
  - `ApiQuery<T>` in `extract.rs`, modelled on `ApiJson`: any rejection → `400 invalid_query`.
  - `api.rs`: `CreateMessageRequest { client_id: String, body: String }`, `UpdateMessageRequest { body: String }`,
    `MessagePage { messages: Vec<Message>, has_more: bool }`; `ServerMessage::MessageCreated { message: Message }`,
    `MessageUpdated { message: Message }`, `MessageDeleted { channel_id: i64, message_id: i64 }`.
  - Routes: `GET`/`POST /api/channels/{id}/messages`, `PATCH`/`DELETE /api/messages/{id}` (path ids parsed like
    `channels::parse_id`: non-numeric → 404).

Behaviour (spec "API (4a)" table is the contract):
- `GET`: query `before`, `after` (message ids), `limit` (default 50). Both `before` and `after` → `invalid_query`;
  `limit` outside 1–100 or any unparseable value → `invalid_query`; unknown channel → 404. No cursor: the newest
  `limit`. `before=X`: the `limit` newest with `id < X`. `after=X`: the `limit` oldest with `id > X`. Always
  ascending by `id`. `has_more`: more exist past the page in the direction asked (older for none/`before`, newer
  for `after`), computed by fetching `limit + 1`.
- `POST`: order of checks: `invalid_client_id` → trim → `empty_message` / `message_too_long` → in one
  `BEGIN IMMEDIATE` transaction: unknown channel → 404; an existing `(author_id, client_id)` → `200` with the stored
  message and no event; else insert (`created_at = now()`) → `201`. After the commit: `message_created`.
  (Task 3 adds the read-position move to this transaction.)
- `PATCH`: transaction; unknown → 404; not the author (admins included) → 403; trimmed body validated like `POST`;
  sets `body` and `edited_at = now()` → `200`; after commit `message_updated`.
- `DELETE`: transaction; unknown → 404; neither author nor admin → 403; delete → `204`; after commit
  `message_deleted {channel_id, message_id}`.

- [ ] **Step 1: Failing tests** in `tests/messages.rs` (model: `tests/users.rs`; copy its `register_member`):
  `post_returns_201_and_broadcasts_message_created`, `post_trims_and_counts_unicode_scalars` (4000 emoji pass,
  4001 → `message_too_long`), `whitespace_only_is_empty_message`, `bad_client_id_is_refused` (empty, 65 chars,
  `a_b`), `same_client_id_returns_the_stored_message_without_an_event` (200, same id, no WS event within 300 ms),
  `same_client_id_from_another_author_is_a_new_message`, `unknown_channel_is_404` (GET and POST),
  `history_pages_by_cursor` (120 messages: no cursor → ids 71–120, `has_more` true; `before=71` → 21–70;
  `before=21` → 1–20, `has_more` false; `after=100` → 101–120, `has_more` false; `after=0&limit=2` → 1–2,
  `has_more` true), `history_refuses_bad_queries` (`before&after`, `limit=0`, `limit=101`, `limit=x`, `before=x`
  → `invalid_query`), `edit_own_message_sets_edited_at_and_broadcasts`, `edit_by_another_user_or_admin_is_403`,
  `edit_to_empty_is_refused`, `delete_own_message_broadcasts_message_deleted`, `admin_deletes_anyones_message`,
  `member_cannot_delete_others_message`, `edit_and_delete_unknown_message_are_404`, `voice_room_messages_work_for_members_outside_the_call`.
- [ ] **Step 2: Run, see them fail.** Keep 2–3 RED lines.
- [ ] **Step 3: Implement** `messages.rs`, `ApiQuery`, the routes, the event variants (+ reducer `case`s returning
  `state`), regenerate `api-types`, add the README word.
- [ ] **Step 4: Run** backend suite + fmt + clippy + `npm --prefix app run check`.
- [ ] **Step 5: Commit**
```bash
git add backend/src/messages.rs backend/tests/messages.rs backend/src/extract.rs backend/src/api.rs backend/src/lib.rs backend/README.md api-types app/src/state/reducer.ts
git commit -m "feat(chat): message history, send, edit and delete"
```

---

### Task 3: Read positions over REST and `read_updated`

**Files:**
- Modify: `backend/src/messages.rs`, `backend/src/api.rs`, `backend/src/lib.rs`, `backend/src/ws/mod.rs`,
  `backend/tests/messages.rs`, `backend/tests/api_types.rs`, `api-types/*`, `app/src/state/reducer.ts`

**Interfaces:**
- Produces: `ReadRequest { message_id: i64 }`; route `POST /api/channels/{id}/read` → `204`;
  `ServerMessage::ReadUpdated { channel_id: i64, last_read_message_id: i64, #[serde(skip)] #[ts(skip)] user_id: i64 }`
  (the wire form is the spec's `{channel_id, last_read_message_id}`; `user_id` exists only for the filter).

Behaviour:
- One helper `advance_read(tx, user_id, channel_id, message_id) -> Option<i64>`: clamps `message_id` to the
  channel's newest id (0 when none, negative → 0), upserts forward only
  (`ON CONFLICT DO UPDATE SET last_read_message_id = MAX(last_read_message_id, excluded.last_read_message_id)`),
  returns the new value only if it moved.
- `POST …/read`: unknown channel → 404; `advance_read` in a transaction; after commit, if moved, `read_updated`.
- `POST …/messages` (Task 2) calls `advance_read` for the author in the same transaction and, after commit, sends
  `read_updated` after `message_created` when it moved (moves the read position on the author's other PCs).
- `client_loop`: `ReadUpdated { user_id: owner, .. }` is forwarded only when `owner == user_id`; skipped otherwise
  (same place as the `UserDisabled` match).

- [ ] **Step 1: Failing tests:** `read_moves_forward_only`, `read_past_the_newest_is_clamped`,
  `read_unknown_channel_is_404`, `sending_moves_the_authors_read_position`,
  `read_updated_reaches_only_my_connections` (me on two sockets + another user: both of mine get it, the other
  sees nothing within 300 ms), `read_that_does_not_move_sends_no_event`; a unit test in `ws/mod.rs`:
  `read_updated_for_another_user_is_not_forwarded`; `tests/api_types.rs`: `read_updated_wire_has_no_user_id`.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement**, regenerate `api-types`, reducer `case` returning `state`.
- [ ] **Step 4: Run** backend suite + fmt + clippy + app check.
- [ ] **Step 5: Commit**
```bash
git add backend/src/messages.rs backend/src/api.rs backend/src/lib.rs backend/src/ws/mod.rs backend/tests/messages.rs backend/tests/api_types.rs api-types app/src/state/reducer.ts
git commit -m "feat(chat): read positions and read_updated to one's own connections"
```

---

### Task 4: Links — detection in the app, opening through Rust

**Files:**
- Create: `app/src-tauri/src/open_url.rs`, `app/src/chat/links.ts`, `app/src/chat/links.test.ts`,
  `app/src/chat/open-url.ts`
- Modify: `app/src-tauri/src/lib.rs` (module + `generate_handler!`), `app/src-tauri/Cargo.toml`
  (`"Win32_UI_Shell"` added to the `windows-sys` features, nothing else)

**Interfaces:**
- Rust: `pub fn check_url(url: &str) -> Result<(), &'static str>` (pure) and
  `#[tauri::command] pub fn open_url(url: String) -> Result<(), String>` (thin: `check_url`, then `ShellExecuteW`
  with verb `open`, `SW_SHOWNORMAL`; a return value ≤ 32 is an error). No capability change (custom commands need none).
  Harness only: with `NIGHTJAR_OPEN_URL_DRY_RUN=1` in the environment the command validates, prints
  `open_url (dry run): <url>` to stderr and returns `Ok` without calling `ShellExecuteW` (used by Task 12 Step 4,
  so no real browser opens; like `NIGHTJAR_PTT_ALLOW_INJECTED`). The decision is a pure
  `fn dry_run(env_value: Option<&str>) -> bool` (true only for `"1"`), tested.
- TS: `type Piece = { kind: "text"; text: string } | { kind: "link"; text: string; href: string }`;
  `splitLinks(text: string): Piece[]`; `openUrl(href: string): Promise<void>` (`invoke("open_url", { url })`,
  guarded by `isTauri()`, errors logged, never thrown into the UI).

Rules:
- `check_url`: at most 2048 characters; scheme `http://` or `https://`, case-insensitive; at least one character
  after the scheme; refuses any whitespace, `"`, `'`, `` ` ``, `<`, `>`, `\` and every control character
  (`char::is_control`).
- `splitLinks`: matches `https?://` (case-insensitive) or `www.` followed by a host, up to whitespace or `<`,`>`,`"`;
  a trailing run of `.,;:!?'` is left out of the link; a trailing `)` is left out unless the link has more `(`
  than `)`. `www.` links get `href = "https://" + text`. Anything else (`javascript:`, `file:`, `ftp:`) stays text.
  The joined `text` of all pieces equals the input.

- [ ] **Step 1: Failing tests.** Rust (`open_url.rs` `mod tests`): `accepts_http_and_https`,
  `scheme_is_case_insensitive`, `refuses_other_schemes` (`javascript:alert(1)`, `file:///c:/`, `ftp://x`,
  `mailto:a@b`), `refuses_spaces_quotes_and_controls` (one case for each listed character, plus `\u{0007}`,
  `\u{0000}` and a tab), `refuses_only_a_scheme`, `dry_run_only_for_one`,
  `length_limit_is_2048` (2048 ok, 2049 refused). TS: `plain_text_has_no_links`, `finds_http_and_https`,
  `www_becomes_https`, `trailing_punctuation_is_not_part_of_the_link`, `balanced_parentheses_stay_in_the_link`
  (`https://pt.wikipedia.org/wiki/Teste_(software)`), `uppercase_scheme_is_a_link`,
  `javascript_and_file_stay_text`, `pieces_join_back_to_the_input`.
- [ ] **Step 2: Run** `cargo test` in `app/src-tauri` and vitest on `links.test.ts`; see them fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** in `app/src-tauri`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`,
  `cargo test`; `npm --prefix app run check`.
- [ ] **Step 5: Commit**
```bash
git add app/src-tauri/src/open_url.rs app/src-tauri/src/lib.rs app/src-tauri/Cargo.toml app/src-tauri/Cargo.lock app/src/chat/links.ts app/src/chat/links.test.ts app/src/chat/open-url.ts
git commit -m "feat(chat): detect links and open them in the system browser"
```

---

### Task 5: Tokens, icons and strings

**Files:**
- Modify: `app/src/theme/tokens.css`, `app/src/theme/tokens.test.ts`, `design/tools/contrast.mjs` (rows),
  `app/src/ui/icons.tsx`, `app/src/ui/icons.test.tsx`, `design/README.md`, `app/src/copy.ts`

- [ ] **Step 1: Tokens.** Add the six tokens with the sketch's values: `--chat-link: #7eb0ff`;
  `--chat-row-hover: color-mix(in srgb, var(--hover) 60%, transparent)`; `--chat-mention-row` (accent at 8 %),
  `--chat-mention-me` (accent at 24 %), `--chat-mention` (`--chat-link` at 20 %), `--chat-viewer-scrim`
  (`--screen` at 94 %), each as `color-mix(in srgb, … N%, transparent)`. Pin them in `tokens.test.ts`. Add contrast
  rows (4.5:1 text): `--chat-link` on `--bg`, `--panel`, `--raised`; `--text` and `--faint` on `--chat-row-hover`
  over `--bg`; `--danger` on `--bg`. If the gate cannot evaluate `color-mix`, add the rows with the resolved
  colours the sketch's table used and say so in the report. Run the gate: exit 0.
- [ ] **Step 2: Icons.** Add `chat` (the approved structure sketches' chat icon, `tools/page.src.html` in
  `nightjar-design`), `edit` and `trash` (paths from the sketch, `i-edit`, `i-trash`). Before adding each, check
  its origin: drawn for our sketches → record in `design/README.md` under a new "Drawn for Nightjar" list; derived
  from Feather → add it to "Third-party drawings" like the others. Add them to `redesignIcons` in
  `icons.test.tsx`.
- [ ] **Step 3: Strings** in `copy.ts` (`copy.chat`), verbatim from the sketch where it has them: "Mensagem em
  {sala}", "Novas mensagens", "Hoje", "Ontem", "conta desativada", "(editado)", "Editar", "Apagar", "enviando…",
  "Não foi enviada", "Tentar de novo", "Descartar", "Enter salva · Esc cancela" (with "salva" and "cancela" as
  the two actions), "Apagar mensagem?", "Ela some para todos na sala, e não dá para desfazer.", "Cancelar",
  "Chat da sala", "Entrar na chamada", "Entrar", "Sair", "{n} na chamada", "Conectado", time "{dia} às {hh:mm}".
  Provisional (the sketch has none; the user reviews them at M1): empty chat "Nenhuma mensagem ainda.", loading
  "Carregando mensagens…", load error "Não deu para carregar as mensagens." + "Tentar de novo", the chat
  buttons' labels "Abrir chat de {sala}", "Minimizar chat", "Fechar chat". Error codes in `errors.byCode`:
  `empty_message` "A mensagem está vazia.", `message_too_long` "A mensagem passa de 4.000 caracteres.",
  `invalid_client_id` and `invalid_query` "Algo deu errado ao enviar." Admin delete confirmation
  (`confirmDelete`) gains " O histórico do chat será apagado junto." (spec, History).
- [ ] **Step 4: Run** `npm --prefix app run check` and the contrast gate.
- [ ] **Step 5: Commit**
```bash
git add app/src/theme/tokens.css app/src/theme/tokens.test.ts design/tools/contrast.mjs app/src/ui/icons.tsx app/src/ui/icons.test.tsx design/README.md app/src/copy.ts
git commit -m "feat(chat): chat tokens, icons and strings"
```

---

### Task 6: The message-list model

**Files:**
- Create: `app/src/chat/timeline.ts`, `app/src/chat/timeline.test.ts`

**Interfaces (pure, no React, no I/O):**
```ts
type Pending = { clientId: string; body: string; state: "sending" | "failed"; error?: string; createdAt: number };
type ChatList = {
  channelId: number;
  messages: Message[];          // confirmed, ascending id, no duplicate id
  pending: Pending[];           // in send order, shown after the confirmed ones
  hasOlder: boolean; hasNewer: boolean;
  unreadFrom: number | null;    // id of the first message under "Novas mensagens", fixed while the chat stays open
};
emptyList(channelId: number): ChatList
withPage(list, page: MessagePage, dir: "initial" | "older" | "newer"): ChatList
replaceWith(list, page: MessagePage, hasNewer: boolean): ChatList   // reload: confirmed list replaced, pending kept
applyEvent(list, msg: ServerMessage, myId: number): ChatList
addPending(list, p: Pending): ChatList
confirm(list, message: Message): ChatList   // drops the pending with that client_id (if mine) and merges by id
failPending(list, clientId: string, error?: string): ChatList
retryPending(list, clientId: string): ChatList     // back to "sending"
discardPending(list, clientId: string): ChatList
type Row =
  | { kind: "day"; label: string; key: string }
  | { kind: "unread"; key: string }
  | { kind: "message"; message: Message; first: boolean; key: string }
  | { kind: "pending"; pending: Pending; first: boolean; key: string };
rows(list, myId: number, now: Date): Row[]
dayLabel(at: Date, now: Date): string   // "Hoje", "Ontem", "12 de novembro", "12 de novembro de 2025" (other year)
timeLabel(at: Date): string             // "21:05"
```
Rules: `applyEvent` ignores events for another channel; `message_created` merges by id (a `client_id` matching a
pending of mine confirms it); `message_updated` replaces only a loaded id; `message_deleted` drops only a loaded
id; while `hasNewer` is true, `message_created` is not appended (the user is not at the end; it arrives when
scrolling down). Grouping: same author, ≤ 300 s after the previous row, same day, and no unread line between;
pending rows group with my last message by the same rule. A day row starts each day (local time).

- [ ] **Step 1: Failing tests:** `duplicates_are_dropped_by_id`, `confirm_by_post_then_event_is_a_no_op`,
  `confirm_by_event_then_post_is_a_no_op`, `event_with_my_client_id_confirms_the_pending`,
  `failed_then_retry_keeps_the_same_client_id`, `discard_removes_only_that_pending`,
  `updated_and_deleted_ignore_unloaded_ids`, `events_for_another_channel_are_ignored`,
  `created_is_not_appended_while_newer_pages_are_missing`, `reload_replaces_confirmed_and_keeps_pending`,
  `older_page_prepends_and_newer_page_appends`, `groups_within_five_minutes_by_the_same_author`,
  `a_new_day_breaks_the_group_and_adds_a_day_row`, `the_unread_line_sits_before_unreadFrom_and_breaks_the_group`,
  `day_labels_today_yesterday_date_and_other_year`.
- [ ] **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run** `npm --prefix app run check`.
- [ ] **Step 5: Commit**
```bash
git add app/src/chat/timeline.ts app/src/chat/timeline.test.ts
git commit -m "feat(chat): message list model with grouping and day separators"
```

---

### Task 7: Read state in the app

**Files:**
- Create: `app/src/chat/read-state.ts`, `app/src/chat/read-state.test.ts`
- Modify: `app/src/state/reducer.ts`, `app/src/state/reducer.test.ts`

**Interfaces:**
- `ServerState` gains `reads: Map<number, number>` and `latest: Map<number, number>` (channel id → message id).
- Reducer: `hello_ok` fills both; `message_created` raises `latest` (max) and, when `author_id === me.id`, raises
  `reads` too; `message_deleted` leaves both alone; `read_updated` raises `reads` (forward only);
  `channel_created` sets `reads` to 0; `channel_deleted` drops both entries; unknown channel ids ignored.
- `read-state.ts`:
  - `readPosition(s, channelId): number` (missing → the channel's `latest`, or 0: "missing means read");
  - `hasUnread(s, channelId): boolean` (`latest > readPosition`);
  - `callChatDot(s, myRoomId: number | null, myRoomChatOpen: boolean): boolean` (true when in a call, my room's
    chat is not the visible chat, and `hasUnread(my room)`);
  - `createReadPoster({ post: (channelId, id) => Promise<void>, timers, intervalMs = 2000 })` →
    `{ seen(channelId, id): void; flush(): void; dispose(): void }`: posts at most once per `intervalMs` per
    channel with the highest id seen, never a lower id than already posted, `flush` posts what is pending now
    (used on close).
  - `countsAsRead({ chatVisible, windowHidden, atEnd }): boolean` (all three; spec "A chat counts as read").

- [ ] **Step 1: Failing tests:** reducer — `hello_ok_fills_reads_and_latest`,
  `own_message_from_another_pc_moves_my_read_position`, `others_message_raises_latest_only`,
  `read_updated_only_moves_forward`, `channel_created_starts_read`, `channel_deleted_drops_read_state`,
  `read_events_for_unknown_channels_are_ignored`; read-state — `missing_read_position_means_read`,
  `no_dot_from_history_before_any_saved_position`, `dot_lights_for_unread_in_my_room_when_its_chat_is_not_visible`,
  `dot_lights_on_join_for_messages_from_before_joining`, `no_dot_out_of_a_call`,
  `poster_posts_at_most_every_two_seconds`, `poster_never_goes_backwards`, `flush_posts_the_pending_id_now`,
  `counts_as_read_needs_visible_unhidden_and_at_end`.
- [ ] **Step 2–4:** fail, implement, `npm --prefix app run check`.
- [ ] **Step 5: Commit**
```bash
git add app/src/chat/read-state.ts app/src/chat/read-state.test.ts app/src/state/reducer.ts app/src/state/reducer.test.ts
git commit -m "feat(chat): read positions, unread and the in-call dot"
```

---

### Task 8: `ChatSession` — loading, sending, reloading, drafts

**Files:**
- Create: `app/src/chat/session.ts`, `app/src/chat/session.test.ts`

**Interfaces:**
```ts
type ChatTransport = Pick<Api, "get" | "post" | "patch" | "del">;
type ChatStatus = "idle" | "loading" | "ready" | "error";
type ChatSnapshot = { channelId: number | null; status: ChatStatus; list: ChatList | null; loadingOlder: boolean; loadingNewer: boolean };
class ChatSession {
  constructor(deps: { transport: ChatTransport; myId: number; timers: Timers; newClientId: () => string; sendTimeoutMs?: number /* 15000 */ });
  store: Store<ChatSnapshot>;                       // createStore from state/store.ts
  open(channelId: number, readPosition: number, latest: number): Promise<void>;
  close(): void;                                    // drops the list (drafts kept)
  loadOlder(): Promise<void>; loadNewer(): Promise<void>;
  send(text: string): void; retry(clientId: string): void; discard(clientId: string): void;
  edit(messageId: number, text: string): Promise<AppError | null>;
  remove(messageId: number): Promise<AppError | null>;
  onServerMessage(m: ServerMessage): void;          // events + reload on every hello_ok after the first
  draft(channelId: number): string; setDraft(channelId: number, text: string): void;
}
```
Rules:
- `open`: `latest <= readPosition` → `GET ?limit=50`, no unread line. Otherwise two requests:
  `GET ?before={readPosition + 1}&limit=25` and `GET ?after={readPosition}&limit=50`; `unreadFrom` = first id
  of the second page; `hasOlder`/`hasNewer` from each page. Opening another chat cancels the previous load's
  result (late responses for a closed chat are dropped).
- `send(text)`: `newClientId()` at the call; `addPending`; `POST` `{client_id, body: text}`. Confirm on the
  response (200 or 201) or the event, whichever first. A network error (`unreachable`), a 5xx or no answer in
  `sendTimeoutMs` → `failed` with "Não foi enviada"; a late success after the timeout still confirms. A 4xx →
  `failed` with `messageFor(error)` and no retry action. `retry` resends with the same `client_id`.
- `onServerMessage`: `hello_ok` after the first one seen by this session → if a chat is open, reload with the
  same rule as `open` but using `replaceWith` (pending kept), and the unread line kept as drawn. Other messages →
  `applyEvent`; `message_created` with my `client_id` confirms. `channel_deleted` for the open chat → `close()`.
- Drafts: a `Map<number, string>` in memory, kept across `open`/`close`; nothing persisted.

- [ ] **Step 1: Failing tests** (fake transport with controllable promises, fake timers):
  `opens_at_the_end_when_nothing_is_unread`, `no_saved_position_opens_at_the_end_without_the_line` (read
  position taken from `readPosition`, which treats a missing one as read),
  `opens_at_the_first_unread_with_25_before_and_50_after`,
  `late_response_for_a_closed_chat_is_dropped`, `send_shows_sending_then_the_confirmed_message`,
  `timeout_marks_failed_and_retry_reuses_the_client_id`, `late_success_after_timeout_still_confirms`,
  `a_4xx_fails_with_its_reason_and_no_retry`, `reload_after_reconnect_keeps_one_copy_of_a_pending_send`
  (POST reached the server, connection dropped, new `hello_ok`, reload page contains the message, then the POST
  rejects as unreachable: one confirmed message, no pending), `reload_keeps_failed_pending`,
  `deleted_channel_closes_the_chat`, `drafts_survive_switching_chats`, `edit_and_remove_return_api_errors`.
- [ ] **Step 2–4:** fail, implement, `npm --prefix app run check`.
- [ ] **Step 5: Commit**
```bash
git add app/src/chat/session.ts app/src/chat/session.test.ts
git commit -m "feat(chat): chat session with paging, sending states and reload"
```

---

### Task 9: Chat UI — list, message, composer, delete dialog

**Files:**
- Create: `app/src/ui/ChatView.tsx`, `ChatMessage.tsx`, `ChatComposer.tsx`, `ChatDeleteDialog.tsx`, and their
  `*.test.tsx` (static-markup tests like `Perch.test.tsx`)
- Modify: `app/src/ui/shell.css` (a `/* ---------- chat ---------- */` section), `app/src/ui/shell-css.test.ts`

**Interfaces:**
- `ChatView({ session: ChatSession, snapshot: ChatSnapshot, place: string /* room name */, users: Map<number, User>, me: User, onSeen: (id: number) => void, active: boolean, variant: "stage" | "panel" })`.
- `ChatMessage({ row, author: User | undefined, mine: boolean, canDelete: boolean, … callbacks })`,
  `ChatComposer({ place, draft, onDraft, onSend, disabled })`, `ChatDeleteDialog({ message, author, onCancel, onConfirm })`.

Look and behaviour (sketch frames 1–6 are the reference; values there are the source):
- Rows: avatar 32 px on a group's first row with name and `timeLabel`; later rows show their time in the gutter on
  hover; `--chat-row-hover` on hover (not on failed rows); `(editado)` after edited text; a disabled author's name
  dimmed with "conta desativada"; unknown author `#{id}`. Text `white-space: pre-line; overflow-wrap: anywhere`;
  links from `splitLinks` as `<a href>` styled `--chat-link`, always underlined, whose click calls `openUrl`
  (`preventDefault`, never navigation). Day row as the sketch's pill; the "Novas mensagens" line as the sketch's
  (accent line, label `--accent-ink` on `--accent`).
- Actions: on my messages "Editar" and "Apagar"; on others' messages "Apagar" only for an admin. They show on
  hover **and on keyboard focus inside the message** (the message row is focusable; Tab reaches the actions;
  user, 2026-11-11). Edit is in
  place: the text becomes a field (Enter saves, Esc cancels through `useEscapeLayer`, empty → Enter does nothing),
  with the hint "Enter salva · Esc cancela". Delete opens `ChatDeleteDialog` (sketch frame 5; Esc cancels;
  `trapTab`).
- Pending rows: "enviando…" after the text, text in `--muted`; failed: "Não foi enviada · Tentar de novo ·
  Descartar" (or the 4xx reason · Descartar), the alert icon, `--danger`.
- Composer: placeholder "Mensagem em {place}"; Enter sends (ignored while `isComposing`), Shift+Enter a new line;
  grows to 5 lines, then scrolls; counter "3.962 / 4.000" (pt-BR digits) from 3900 characters; above 4000 the
  counter uses `--danger` and Enter does nothing; whitespace-only does nothing. The draft goes through
  `onDraft` on every change.
- Scrolling: opens at the "Novas mensagens" line when there is one, else at the end; reaching the top loads older
  (keeping the first visible row in place), reaching the end loads newer while `hasNewer`; at the end, new
  messages keep it at the end. `onSeen(newest loaded id)` is called while `active` and at the end (the parent
  applies `countsAsRead` and the poster).
- Empty, loading and error states use the Task 5 strings.

- [ ] **Step 1: Failing tests:** `message_text_is_rendered_as_text` (`<b>x</b>` appears escaped),
  `links_render_as_underlined_anchors`, `grouped_rows_hide_name_and_avatar`, `edited_marker_and_disabled_author`,
  `actions_mine_edit_and_delete_admin_delete_only`, `actions_show_on_keyboard_focus` (the CSS shows the actions for
  `:focus-within` as for `:hover`; the row has `tabIndex`), `pending_and_failed_rows`, `four_xx_failure_shows_reason_without_retry`,
  `counter_appears_at_3900_and_turns_danger_above_4000`, `empty_loading_and_error_states`;
  `shell-css.test.ts`: `message_text_wraps_anywhere` (the chat text rule has `overflow-wrap: anywhere`) and
  `no_dangerously_set_inner_html_in_chat_files` (reads the chat files' source).
- [ ] **Step 2–4:** fail, implement, `npm --prefix app run check`.
- [ ] **Step 5: Commit**
```bash
git add app/src/ui/ChatView.tsx app/src/ui/ChatView.test.tsx app/src/ui/ChatMessage.tsx app/src/ui/ChatMessage.test.tsx app/src/ui/ChatComposer.tsx app/src/ui/ChatComposer.test.tsx app/src/ui/ChatDeleteDialog.tsx app/src/ui/ChatDeleteDialog.test.tsx app/src/ui/shell.css app/src/ui/shell-css.test.ts
git commit -m "feat(chat): message list, composer and delete dialog"
```

---

### Task 10: The chat out of a call

**Files:**
- Create: `app/src/ui/ChatBand.tsx`, `ChatBand.test.tsx`, `app/src/ui/chat-place.ts`, `chat-place.test.ts`
- Modify: `app/src/App.tsx`, `app/src/ui/Shell.tsx`, `Stage.tsx`, `Sidebar.tsx`, `shell.css`, `AdminPage.tsx` (only
  if the copy change needs markup)

**Interfaces:**
- `App.tsx` passes every server message to `Shell` (e.g. an `onServerMessage` subscriber set next to
  `serverStore`) so `Shell` can feed `ChatSession.onServerMessage`.
- `chat-place.ts` (pure): `type ChatPlace = { open: number | null; inCallOpen: boolean }` plus
  `chatLayout({ inCall, myRoomId, openChatId, inCallOpen, watching }): "none" | "stage" | "stage-under-band" | "panel"`
  and the Esc action `escAction(...)`: `"close" | "minimize" | null`.
- `ChatBand` out of a call: room name, "{n} na chamada" with the people's avatars (speaking ring as in the call),
  "Conectado" (connection status, as `stage-head` shows it today), "Entrar na chamada" ("Entrar" at the minimum
  width), a separator, the X.

Behaviour:
- Sidebar room rows get a chat button after the room button (`button.chan-chat`, `chat` icon, label "Abrir chat de
  {sala}"): visible on row hover, on keyboard focus inside the row (Tab reaches the room button first), and never
  kept lit while that chat is open (the row is marked instead). The room button still joins the call.
- Out of a call, opening a room's chat shows it on the stage: `ChatBand` on top, `ChatView` below; the X or Esc
  (`useEscapeLayer`, only while the chat is open, so dialogs and menus take Esc first) closes it and goes back to
  the out-of-call screen. The app starts on the out-of-call screen.
- Reading: `ChatView.onSeen` → `countsAsRead({ chatVisible: true, windowHidden, atEnd: true })` → the read
  poster (`POST /api/channels/{id}/read`); `flush` on close. `windowHidden` from `watchWindowHidden`.
- "Entrar na chamada" joins the call exactly like the room button; the chat then follows Task 11's in-call rule.
- Deleting the open room (event) closes the chat (Task 8) and the stage goes back to the out-of-call screen.

- [ ] **Step 1: Failing tests:** `chat-place` — `out_of_call_open_chat_is_the_stage`, `esc_closes_out_of_a_call`,
  `esc_does_nothing_with_no_chat`; `ChatBand` — `band_shows_room_people_and_join`; Shell-level behaviour that
  `renderToStaticMarkup` can reach: `room_row_has_a_chat_button_after_the_room_button`;
  `deleting_the_open_room_closes_its_chat` (session + place model).
- [ ] **Step 2–4:** fail, implement, `npm --prefix app run check`.
- [ ] **Step 5: Commit**
```bash
git add app/src/App.tsx app/src/ui/Shell.tsx app/src/ui/Stage.tsx app/src/ui/Sidebar.tsx app/src/ui/shell.css app/src/ui/ChatBand.tsx app/src/ui/ChatBand.test.tsx app/src/ui/chat-place.ts app/src/ui/chat-place.test.ts
git commit -m "feat(chat): room chat out of a call"
```

---

### Task 11: The chat in a call and while watching

**Files:**
- Modify: `app/src/ui/Shell.tsx`, `Stage.tsx`, `ChatBand.tsx`, `chat-place.ts` (+ tests), `shell.css`,
  `app/src/settings/settings.ts`, `settings.test.ts`

**Interfaces:**
- `Settings.chatOpenInCall: boolean`, default `false` (first call: minimized); saved on every open/minimize in a
  call; one value for all rooms, on this PC (`settings.v1`).
- `ChatBand` in a call: room name, "{n} na chamada", avatars with the speaking ring, mic, audio, share, "Sair"
  (label dropped at the minimum width), a separator, the chat button (lit while my room's chat is open).

Behaviour (Chat structure "In a call", "Other chats during a call", "Watching a share", Esc):
- Minimized: the perch screen, the dock as today, a chat button in the stage's top-right corner (after
  `.grow` in the header) with the dot from `callChatDot` (8 px, `--text`, ring of `--raised`, no number).
- Open: my room's chat takes the stage; the call shrinks to `ChatBand` at the top; the dock is hidden (mic and
  audio stay in the own-user bar); the band's chat button minimizes. Esc minimizes.
- Another room's chat (its row button) during a call: on the stage under my call's band, with its own title row
  (chat icon, room name, X); the band's chat button leads to my room's chat and is lit only while that one is
  open, and it shows the dot (from `callChatDot`) while another chat is open; X or Esc goes back to the perch.
- Watching a share: any chat opens in a 340 px side panel (title "Chat da sala" for my room, the room name for
  another), the video keeps the stage; the panel sits beside the video while the video keeps ≥ 560 px, else over
  the video's right side. Esc closes the panel.
- Reading follows Task 10's rule with `chatVisible` true only for the chat actually shown (stage or panel).
- Joining a call opens or minimizes by `chatOpenInCall`; leaving the call closes the in-call chat.

- [ ] **Step 1: Failing tests** in `chat-place.test.ts`: `first_call_starts_minimized`,
  `last_choice_holds_across_rooms`, `in_call_open_chat_shrinks_the_call_to_the_band`,
  `another_rooms_chat_sits_under_my_band`, `watching_puts_any_chat_in_the_panel`, `esc_minimizes_in_a_call`,
  `leaving_the_call_closes_the_in_call_chat`; `settings.test.ts`: `chatOpenInCall_defaults_to_false_and_round_trips`;
  `ChatBand.test.tsx`: `in_call_band_has_controls_and_a_lit_chat_button`, `corner_button_shows_the_dot`,
  `band_chat_button_shows_the_dot_while_another_chat_is_open`.
- [ ] **Step 2–4:** fail, implement, `npm --prefix app run check`.
- [ ] **Step 5: Commit**
```bash
git add app/src/ui/Shell.tsx app/src/ui/Stage.tsx app/src/ui/ChatBand.tsx app/src/ui/ChatBand.test.tsx app/src/ui/chat-place.ts app/src/ui/chat-place.test.ts app/src/ui/shell.css app/src/settings/settings.ts app/src/settings/settings.test.ts
git commit -m "feat(chat): room chat in a call and beside a watched share"
```

---

### Task 12: Checks, measurements, results and notes

**Files:**
- Create: `docs/plans/2026-11-11-plan-4a-results.md`
- Modify: `CLAUDE.md` (Plan 4 section: 4a merged + carry-overs), `docs/plans/2026-11-07-roadmap.md` (row 4 status)

- [ ] **Step 1: Suites and lint.** Backend: `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings`,
  `cargo test` (always with `CARGO_TARGET_DIR` outside the repo: the running `backend.exe` locks
  `backend\target`; a Windows App Control block, `os error 4551`, on a fresh test binary is rerun in a fresh
  target dir and noted). `app/src-tauri`: fmt, clippy, test. App: `npm --prefix app run check`,
  `npm --prefix app run build`. Contrast gate. Record summary lines.
- [ ] **Step 2: [needs ok] Live check on the test stack**, in one no-call window with Step 5 (as 4.0): branch
  backend built in a separate `CARGO_TARGET_DIR`; stop only the definitive backend; run it with
  `backend\config.e2e.local.toml`; `backend\scripts\e2e.ps1`; a script in the scratch area with two test users:
  send, edit, delete, the duplicate `client_id`, history paging over 120 messages, `read_updated` reaching only
  the sender's two connections; then seed one room with 200 messages for Step 3. Record raw output.
- [ ] **Step 3: [needs ok] Mandatory RAM check** (spec, 4a): release build (`npm run tauri build -- --bundles
  nsis` or the release exe), logged into the **test** stack with a test account (session from the test DB),
  `app/scripts/measure-idle-ram.ps1` idle (< 150 MB, median), then again after opening the seeded room's chat
  with 200 messages. The installed Nightjar is quit from the tray first. Record min / median / max.
- [ ] **Step 4: [needs ok] Windowed check** on `share-clients.ps1` (test stack, two clients): the room row's
  button, the stage chat with the band and X, Esc, in-call minimize/open with the dot, another room's chat under
  the band, the side panel while watching, and a link click reaching `open_url` with the right URL. **The link is
  never really opened in this check** (client A is the Tauri app: `open_url` would open the user's default
  browser with the user's real profile, against the temporary-profile rule; user, 2026-11-11): confirm the URL
  the command received through its dry-run log line (`NIGHTJAR_OPEN_URL_DRY_RUN=1`, Task 4) or CDP only; opening for real is the user's, at M1. Screenshots in
  the scratch area; anything off goes to the results file.
- [ ] **Step 5: [needs ok] Merge and deploy** (only after the user's ok and the user's confirmation that nobody is
  in a call): merge into `main`, build `main`'s backend into `backend\target\debug`; **with the stack stopped and
  before the first start with migration `0003`, copy `backend\data\main\app.db` to a dated file next to it**
  (e.g. `app.db.2026-11-11-before-0003`; check first where the definitive `data_dir` really is and copy the
  database file found there; user, 2026-11-11) and record the path in the results; then restart the definitive
  stack with the start script. The installer for the group test follows with the user's ok (M1).
- [ ] **Step 6: Results and notes**: raw outputs incl. RED lines from Tasks 1–11, the live-check output, the RAM
  numbers, the windowed-check findings, the provisional strings for the user's M1 review, the rulings; `CLAUDE.md`
  plan 4 notes (4a merged, carry-overs into 4b); roadmap row 4. Commit:
```bash
git add docs/plans/2026-11-11-plan-4a-results.md CLAUDE.md docs/plans/2026-11-07-roadmap.md
git commit -m "docs(plan-4a): results"
```
- [ ] **Step 7 (M1, the group):** the friends install the new app after the server is updated and use the room
  chats in a real call; findings go to the results file.

## Not in this plan

Images (4b), text channels and the "Canais de texto" label (4c), mentions, mute and notifications (4d), link
previews (4e). The out-of-call screen's room list (`Home`) gets no chat button in 4a (the spec puts it on the
room's row in the channel list); the `--chat-mention*` and `--chat-viewer-scrim` tokens are added but unused
until 4b/4d.

## Decisions inside the spec (accepted by the user, 2026-11-11)

`read_updated` also after a send; `user_id` in `ReadUpdated` only internal (`serde(skip)`); `invalid_query` also
for a bad `limit` or a non-number; `latest` only for channels with messages; Enter sends, Shift+Enter breaks the
line; the counter from 3,900; date labels "12 de novembro" (+ year when another year); `message_created` not
appended while newer pages are missing; a 4xx shows its reason and only "Descartar"; the chat button only on the
channel list's room rows (not on `Home`); the dock hidden while the chat is open in a call; `chatOpenInCall` in
`settings.v1`, minimized at first; the provisional strings of Task 5 (reviewed at M1).

## Model per task (approved by the user, 2026-11-11)

Opus 5.5 for implementers and reviewers of Tasks 1–11 (Tasks 9–11 are UI judgment on a large `Shell`); Task 12
run by the session; final whole-branch review on Opus 5.5, effort high.
