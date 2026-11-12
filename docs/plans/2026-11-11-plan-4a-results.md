# Plan 4a — Voice-room chat: results

Plan: `docs/plans/2026-11-11-plan-4a-voice-room-chat.md`. Branch `plan-4a/voice-room-chat`, from `272a7df` (plan on
`main`) to `c372f56`, plus the commit of this file. Run by subagents (Opus 5.5 implementers and reviewers, Tasks
1–11), final whole-branch review on Opus 5.5 with effort high, Task 12 run by the session. Ledger:
`.superpowers/sdd/2026-11-11-plan-4a-voice-room-chat/progress.md` (one brief, report and review per task, the final
review and its fix report).

**State at this writing.** Tasks 1–11 are done and reviewed; the final review's fixes are in and re-reviewed. Task 12
Steps 1–5 ran on 2026-11-11 (checks, live check, RAM, windowed check, merge and deploy). `main` was fast-forwarded to
`c372f56`, and the definitive server runs migration `0003` (backup below). **M1 (Step 7) with the group: done, all ok**
(user, 2026-11-12, with the installer built from `main` `6afc010`).

## Feito

- **Backend (Tasks 1–3).**
  - Migration `0003_messages.sql`: `messages` (`AUTOINCREMENT`, FK cascade from channels) and `channel_reads`.
  - `hello_ok` carries `reads` and `latest`.
  - Routes:
    - `POST /api/channels/{id}/messages`: idempotent by `client_id` (201 the first time, 200 with the stored message after);
    - `GET` history with `before` / `after` / `limit`;
    - `PATCH` / `DELETE /api/messages/{id}`: only the author edits; the author or an admin deletes;
    - `POST /api/channels/{id}/read`: moves forward only, clamped to the newest.
  - Events: `message_created`, `message_updated`, `message_deleted` (with `latest_message_id`, final review I1), and `read_updated`, which goes only to the
  reader's own connections. Errors `empty_message`, `message_too_long`, `invalid_client_id`, `invalid_query`. API
  types regenerated (`api-types/`).
- **Links (Task 4).** `splitLinks` shows only links that `open_url` (Rust, ShellExecuteW, http/https only) accepts;
  `NIGHTJAR_OPEN_URL_DRY_RUN=1` logs `open_url (dry run): {url}` instead of opening.
- **Tokens, icons, strings (Task 5).** Chat tokens; the contrast gate is extended; chat, edit and trash icons; and `copy.chat`.
- **Timeline, read state, session (Tasks 6–8).**
  - `chat/timeline.ts`: list, pendings, day rows and the unread line.
  - `chat/read-state.ts`: `readPosition`, `hasUnread`, `callChatDot` and a read poster (leading + trailing, 2 s).
  - `chat/session.ts` (`ChatSession`):
    - open at the first unread (25 before, 50 after) or at the end;
    - paging in both directions;
    - send, retry, discard, edit and delete;
    - drafts and pendings kept per channel across close;
    - a reload on every `hello_ok`.
- **UI (Tasks 9–11).**
  - `ChatView` (roving tabindex), `ChatMessage`, `ChatComposer`, `ChatDeleteDialog` and `ChatBand`.
  - The room-row chat button, which shows on hover and on keyboard focus.
  - Where the chat appears:
    - outside a call, the stage;
    - in a call, minimized with the corner button, or open with the band;
    - another room's chat sits under the band;
    - while watching a share, a 340 px side panel.
  - `settings.chatOpenInCall` (default off).
  - `chat/chat-reader.ts` re-posts reads the server lost across a reconnect.
- **After the final review (user, 2026-11-11).**
  - One Tab stop for the message list; arrows, Home and End move between messages; the focused message shows Editar/Apagar (`49c605d`).
  - Lucide (ISC) is credited for the edit icon's band line: `design/licenses/Lucide-LICENSE.txt` and an identical
  `app/public/licenses/Lucide-LICENSE.txt` (3208 bytes, sha256 `b495047b…0329c57`), plus a line in `design/README.md` (`c372f56`).

### Correction to the plan text (Task 7, final review I1)

The plan says `message_deleted` "leaves both alone" (read position and latest). **It does not:** the event now carries
`latest_message_id`, the channel's newest id after the delete (0 when none), computed inside the DELETE transaction. The
reducer sets `latest` to it, or drops the entry at 0. Without it, deleting an unread newest message left the dot lit
for good. The 3d app ignores the extra field, and the API version stays 1. Do not "fix" the code back to the plan text.

## Rulings made during execution

Every ruling is a `Ruling:` line in the ledger, with its reason and its cost if wrong. The ones that change behaviour:

1. `Pending.createdAt` is unix seconds, like `Message.created_at`.
2. `read_updated` follows `message_created` after a send. Task 3 updated the Task 2 tests for it.
3. `parse_id` is shared from `channels.rs`, not copied.
4. `splitLinks` stops a link at a backtick, a backslash and control characters. A single quote is kept in the text
   and sent as `%27`. A link over 2048 characters stays plain text.
5. The read poster is leading + trailing per channel (2 s). A failed post is swallowed, and the next higher id posts.
6. `hello_ok` fills a missing read with the channel's latest (missing means read).
7. **A revised ruling.** The Task 6 ruling "confirm appends while `hasNewer`" was wrong: it left a permanent gap in
   the history. Since Task 8, a confirm while `hasNewer` does not append, and the session reloads the latest page so
   the sent message shows at the end.
8. A retryable failure shows "Não foi enviada · Tentar de novo · Descartar". A 4xx shows its reason · Descartar.
9. `ChatSession` reloads on every `hello_ok` while a chat is open. At the end of the list it loads the latest page
   and keeps the unread line (final M1).
10. After a delete, the focus goes to the next row, else the previous one, else the composer. After a failed edge
    load, that edge waits until the user scrolls out of the 200 px zone.
11. Joining applies the in-call rule and closes any other chat; a failed join keeps the out-of-call chat. Leaving
    closes the chat the call showed.
12. The 560 px rule is a window media query at 1216 px. The main slot is `grid-row: 1 / 2`. When the rail overflows,
    the grid scrolls.
13. Final review rulings:
    - I2: "Tentar de novo" on a failed load (`retryOpen`);
    - I3: pendings are kept per channel across close;
    - M2: memoized rows;
    - M3: a pointer open focuses the composer once the list is ready, and a keyboard open keeps the focus rules.

## Checks (Task 12, Step 1)

At `5bce3a9`:

| Check | Result |
|---|---|
| `backend`: `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` | exit 0 |
| `backend`: `cargo test` | every `test result: ok` (lib 67, api_types 7, auth 15, channels 11, health 4, invites 9, messages 24, migrations 5, rate_limit 7, users 21, voice_token 6, webhook 11, ws 10, ws_sessions 3); no `4551` |
| `app/src-tauri`: fmt, clippy | exit 0; `cargo test` 92 passed |
| `app`: `npm run check` | `Test Files 55 passed (55)`, `Tests 881 passed (881)` |
| `app`: `npm run build` | `✓ built in 198ms` |
| contrast gate | exit 0, 0 FAIL |

At `c372f56`, on `main` after the merge, the commits since `5bce3a9` touch neither `backend/` nor
`app/src-tauri/`:
- `npm run check`: `Test Files 55 passed (55)`, `Tests 885 passed (885)`;
- `npm run build`: `✓ built in 199ms`.

## TDD evidence (raw RED lines from the task reports)

Task 1:
```
error[E0026]: variant `HelloOk` does not have fields named `reads`, `latest`
called `Result::unwrap()` on an `Err` value: Database(SqliteError { code: 1, message: "no such table: messages" })
test migration_0003_creates_messages_and_reads ... FAILED
```
Task 2:
```
error[E0599]: no variant named `MessageCreated` found for enum `ServerMessage`
thread 'post_returns_201_and_broadcasts_message_created' (17732) panicked at tests\messages.rs:120:5:
```
Task 3:
```
error[E0599]: no variant named `ReadUpdated` found for enum `ServerMessage`
thread 'ws::tests::read_updated_for_another_user_is_not_forwarded' ... panicked at src\ws\mod.rs:713:13:
```
Task 4:
```
thread 'open_url::tests::accepts_http_and_https' (33088) panicked at src\open_url.rs:5:5:
test result: FAILED. 0 passed; 7 failed; 0 ignored; 0 measured; 85 filtered out; finished in 0.00s
 FAIL  src/chat/links.test.ts > splitLinks > plain_text_has_no_links
```
Task 5: `Test Files 3 failed (3)` / `Tests 13 failed | 67 passed (80)`.
Task 6:
```
     × duplicates_are_dropped_by_id 2ms
     × confirm_by_post_then_event_is_a_no_op 0ms
```
Task 7:
```
     × hello_ok_fills_reads_and_latest 2ms
     × read_updated_only_moves_forward 0ms
```
Task 8:
```
     × opens_at_the_first_unread_with_25_before_and_50_after 0ms
```
Task 9:
```
     × message_text_wraps_anywhere 3ms
     × no_dangerously_set_inner_html_in_chat_files 1ms
```
Task 10: ` FAIL  src/ui/ChatBand.test.tsx > Sidebar room rows > room_row_has_a_chat_button_after_the_room_button`.
Task 11:
```
 FAIL  src/settings/settings.test.ts > settings > defaults_when_missing_or_corrupt
AssertionError: expected { serverUrl: null, …(13) } to deeply equal { serverUrl: null, …(14) }
```
Final-review fix:
```
error[E0026]: variant `MessageDeleted` does not have a field named `latest_message_id`
 FAIL  src/chat/read-state.test.ts > in-call dot > no_dot_after_the_newest_unread_message_is_deleted
AssertionError: expected true to be false // Object.is equality
```
Roving tabindex:
```
     × one tab stop in the list: the newest row; the others and their links and buttons are out of the tab order 5ms
     × arrows move between rows and Home/End to the loaded ends; nothing past an end or for other keys 0ms
```

## Final review

Opus 5.5, effort high, range `272a7df..060858a`: **with fixes**, 0 Critical, 3 Important, 5 Minor.
- I1: a deleted unread message left the dot lit (the plan defect above).
- I2: there was no "Tentar de novo" after a failed load.
- I3: closing a chat dropped its pendings.
- M1–M3 were fixed in the same round (`257872e`, `5853dcc`, `fc7ea2b`, `5bce3a9`).
- M4: Tab stops. The user decided on one stop for the list (above).
- M5: this correction section.

The re-review approved all of it, with one parked minor (N1, under "Known items").

## Live check on the test stack (Task 12, Step 2)

Run 2026-11-11 from 20:07 to 20:10. The definitive backend (started at 14:03) was stopped, and LiveKit kept running.
The branch backend (HEAD source) was built in the session's own `CARGO_TARGET_DIR` and ran hidden with
`backend\config.e2e.local.toml`. `backend\scripts\e2e.ps1` exited 0. The check script (session scratchpad,
`live-check-4a.mjs`) prints no token or password:

```
ok   hello_ok carries reads and latest
ok   send → 201, trimmed body (201)
ok   same client_id → 200, same message (200, id 1 vs 1)
ok   message_created once per connection (none for the repeat)
ok   read_updated reaches both of the sender's connections (1, 1)
ok   read_updated never reaches another user (0)
ok   author edits → 200, edited_at set (200)
ok   another user (even admin) cannot edit → 403 {"code":"forbidden"}
ok   whitespace-only → 400 empty_message
ok   4001 chars → 400 message_too_long
ok   bad limit → 400 invalid_query
ok   admin deletes another's message → 204
ok   message_deleted.latest_message_id = previous newest (1 vs 1)
ok   latest page: 50, has_more (50, true)
ok   older pages: 50 + 30, no more, 130 ids ascending, no gap or repeat (50, 30, false, 130, true)
ok   after= pages forward from a position
ok   read POSTs → 204, 204
ok   read position clamped to newest and never moved back (131 vs 131)
ok   deleted room's history → 404 {"code":"not_found"}
seed: 200 messages into channel 1 in 0.3 s; newest id 331
ALL CHECKS PASSED
```

The only warning in the backend log is the expected one for the check's room, which never had a LiveKit room
(`livekit delete_room: ... not_found`). Note: `e2e.ps1`'s ws-watch hint line prints a test session token (test
database only). It is worth filtering in a later plan.

## RAM (Task 12, Step 3)

Setup:
- release `patio.exe` built at 20:11 from `c372f56`;
- started with `share-clients.ps1 -Start -App exe` (own WebView2 profile), as `e2e-admin` on the test stack, not in a call;
- measured with `measure-idle-ram.ps1 -AttachPid`.

| State | Private MB (min / median / max) |
|---|---|
| Idle (3a's check) | 107.1 / **109.5** / 109.7 (samples 23), PASS (< 150) |
| Chat open, 27 rows | 118.0 / 118.3 / 127.6 |
| Chat with 200 rows loaded | 132.7 / **133.5** / 133.6 (limit 150) |

## Windowed check (Task 12, Step 4)

Run 2026-11-11 from 20:14 to 20:26:
- `share-clients.ps1 -Start -App tauri` with `NIGHTJAR_OPEN_URL_DRY_RUN=1`;
- client A is the Tauri dev app (`e2e-admin`);
- client B is Edge with a temporary profile (`e2e-member`);
- screenshots are in the session scratchpad (`shots-4a\01…10`).

What was checked:
- **Link.** The test message "link de teste https://example.com" shows its link underlined. A click logs
  `open_url (dry run): https://example.com` in `tauri.err.log`, and no browser process started.
- **Room row.**
  - The chat button shows on hover and on keyboard focus. After a mouse click it hides again once the pointer leaves.
  - It opens the stage chat with the band (room, "Conectado", "Entrar na chamada") and the X.
  - The composer is focused after a pointer open.
- **Roving.**
  - One Tab stop.
  - ArrowUp, Home and End move between rows.
  - The focused row shows its actions (only Apagar on another person's message, as admin).
  - Esc closes the chat, and the focus goes back to the room's chat button.
- **In a call.**
  - "Entrar na chamada" joins with the chat minimized (`chatOpenInCall` false): there is a corner button "Chat da sala", and the dock shows.
  - A new message from B lights the corner dot.
  - Opening the chat: the band has the controls, the dock is hidden, the dot clears, the composer has the focus, and
    `chatOpenInCall` becomes true.
- **Another room's chat during a call.** TESTE opens under the band with its own title row and X, and the band's
  button is not lit. A new message in my room puts the dot on the band's button. Esc goes back to the perch.
- **Watching a share.**
  - B joins and shares ("Patio share target", auto-selected, no picker).
  - A watches. The chat opens in the 340 px panel titled "Chat da sala", beside a 624 px video (viewport 1280 CSS px).
  - Esc closes the panel, and the focus returns to the corner button.
- **CPU (final M2), dev build, in the call, watching B's share:**

  | State | Median | Max |
  |---|---|---|
  | panel open with 203 rows loaded | 0.6 % | 2.9 % |
  | panel closed | 0.6 % | 1.7 % |

  Values are % of the whole CPU, 16 threads, 30 s each.
- **Send with the server gone.**
  - The test backend was stopped. A message was sent and the panel minimized at once.
  - Reopening shows "Não deu para carregar as mensagens. Tentar de novo".
  - With the backend back, the chat reloaded by itself on the reconnect. The failed row was kept, showing "Não foi
    enviada · Tentar de novo · Descartar".
  - "Tentar de novo" stored it once (id 335).
- **M3.** An Enter open (keyboard) keeps the focus on the chat button. A click open puts the cursor in the composer.

Findings (none blocking):
- While the server is down, a reopened chat shows only the load error. The kept pending reappears once the list loads
  again. Expected by design, but worth a look at M1.
- The corner chat button has no `aria-label`. Its accessible name comes from the visually hidden "Chat da sala" plus
  the dot's "Novas mensagens", which reads well.
- On a hovered last row, the "Novas mensagens" divider label sits just under the row's Apagar button (screenshot
  `08`). Cosmetic.

## Deploy (Task 12, Step 5)

Done 2026-11-11 from 20:26 to 20:28, with nobody in a call and no game or anti-cheat open (user, 2026-11-11):
1. `main` fast-forwarded `272a7df → c372f56`.
2. `cargo build` into `backend\target\debug` (exit 0).
3. Test backend stopped, then `deploy\stop-local.ps1`.
4. **Backup:** `backend\data\main\app.db.2026-11-11-before-0003`, a copy of `backend\data\main\app.db` (45056 bytes;
   sha256 `EDE08D74…0C185CF8`, the same as the source). The `-wal` (0 bytes) and `-shm` were copied next to it as
   `…-before-0003-wal` / `-shm`. The definitive `data_dir` is `./data/main`, relative to `backend\config.local.toml`.
5. `deploy\start-local.ps1` started the definitive database (`backend\config.local.toml`). `/health` ok at 20:27.
   `_sqlx_migrations` lists 1–3 with success, and `messages` has 0 rows.

The friends' current app (3d) keeps working against the new server: it ignores the new fields and events. The chat
needs the new installer.

## Provisional strings (for the user's review at M1)

The sketch has none of these:
- empty chat: "Nenhuma mensagem ainda.";
- loading: "Carregando mensagens…";
- load error: "Não deu para carregar as mensagens." + "Tentar de novo";
- chat button labels: "Abrir chat de {sala}", "Minimizar chat", "Fechar chat";
- errors:
  - `empty_message`: "A mensagem está vazia.";
  - `message_too_long`: "A mensagem passa de 4.000 caracteres.";
  - `invalid_client_id`: "Algo deu errado ao enviar.";
  - `invalid_query`: "Algo deu errado ao carregar as mensagens." (Task 5 ruling: a load, not a send).

## Known items (no change in 4a)

- N1: after a pointer open, during a slow load (or an error that a reconnect recovers), the composer can take the focus
  from a control clicked meanwhile.
- When the rail overflows, the whole share grid scrolls. With 8 rail slots at 1216 px, the video narrows to about
  550 px.
- Switching between the panel and the stage remounts the chat view: scroll position and an open edit are lost, drafts are kept.
- Day labels ("Hoje"/"Ontem") refresh only when the list changes, so they are stale after midnight until the next message.
- The band's live-share pill is the labelled "Compartilhando" menu. An icon-only pill needs a `Menu.tsx` option (later polish).
- The push-to-talk hint (the dock mic's label) is hidden while a chat is open in a call. The mic stays in the own-user bar.
- Shift+Tab from the composer reaches the stop row's links, then the row, not its Editar/Apagar (those show once the row has focus).
- `check_url` accepts `https:///x`. Bidi and format characters (U+202E) pass both sides. IPv6 literals stay text.
- Deferred test and wording minors are in the ledger, as `minor (deferred)` lines.
- The stray `C:\JOOTEI~1\placeholder-not-used.txt` (a new folder at the drive root) was created by the Task 9
  implementer, which could not remove it. It is left for the user.

## Carry into 4b

- The chat's link rendering (`splitLinks` / `open_url`) and its dry run are the base for images and previews.
- `--chat-mention*` and `--chat-viewer-scrim` exist but are unused until 4b/4d.
- The windowed check needs `NIGHTJAR_OPEN_URL_DRY_RUN=1` whenever a link is clicked in client A.

## Pending, for the user

1. **M1 (Step 7) with the group:**
   - build the installer (`npm run tauri build -- --bundles nsis`) with the user's ok;
   - the friends install it and use the room chats in a real call;
   - check the provisional strings and the real link opening;
   - findings go here.

   **Done** (user, 2026-11-12): group test with the installer built from `main` `6afc010`, all ok.
2. 4.0 Step 3 (volumes after two starts of the installed build) can ride on the same installer. **Done** in the same
   test (user, 2026-11-12): ok.
3. Delete `C:\JOOTEI~1`.
4. Push and branch deletion only on the user's word.
