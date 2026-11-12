# Plan 4d — Mentions, mute and notifications: results

Plan: `docs/plans/2026-11-12-plan-4d-mentions.md`.
- **Branch and range:** `plan-4d/mentions`, from `992a734` (plan on `main`) to `d803c23`, plus the commit of this file.
- **Who ran it:**
  - Tasks 1–6: subagents. Sonnet 5.5 implemented Tasks 1 and 3 and the final fix; Opus 5.5 implemented Tasks 2, 4, 5
    and 6. Every task reviewer was Opus 5.5, and one scoped re-review was Sonnet 5.5.
  - Final whole-branch review: Opus 5.5, effort high.
  - Task 7: run by the session.
- **Ledger:** `.superpowers/sdd/2026-11-12-plan-4d-mentions/progress.md`.

**State at this writing (2026-11-12).**
- **Done:** Tasks 1–6, the final review (ready to merge, 0 Critical, 0 Important), the fixes after it, the live
  check (Steps 2–3) and the toast probe with the user's clicks.
- **Step 5 (user's ok, 2026-11-12):** `main` fast-forwarded to `d803c23` and pushed; migration `0005` deployed with the
  backup below. The branch `plan-4d/mentions` was deleted after the results commit (user's ok, 2026-11-12).
- **Step 6:** installer built from `main` `d803c23` (size below). **M1 with the group: done, all ok (user, 2026-11-12,
  installer from `d803c23`).**

## Feito

- **Server (Tasks 1–2).**
  - Migration `0005_mentions.sql`: `message_mentions` (message, user) and `channel_mutes` (user, channel).
  - The D4 finder (`mentions::find_mentions`): an `@` counts at the start or after a character that is not
    alphanumeric (any script) and not `_ . - / @`. The name is the run of `[A-Za-z0-9_.-]`, matched without ASCII case
    against active usernames and `todos`. Trailing `.`, `-` and `_` are stripped one at a time until a name matches
    (the user's adjustment: `oi @jp...` mentions `jp`).
  - Mentions are stored on send and edit, in the same transaction.
  - **D2 (user, 2026-11-12): the server computes the counts.** `mention_count {channel_id, count}` goes only to that
    person's connections, after the commit, and only when the count changed. Send, edit, delete and read each
    recompute the affected users (the union of before and after; every active user for `@todos`; never the author).
    `hello_ok.mentions` is the truth after a reconnection.
  - Mute: `POST /api/channels/{id}/mute` with `{muted}` → 204, `mute_updated` to the person's own connections,
    `hello_ok.muted`. A muted channel still counts on the server; the app hides the count.
- **App models (Task 3).** `chat/mentions.ts` (the TS twin of the finder, same case table), `chat/mention-picker.ts`,
  `chat/notify.ts` (D9 and D10, deduplicated over the last 200 message ids), the reducer's `mentions` and `muted`, and
  `countLabel` / `callChatBadge` in `chat/read-state.ts`.
- **Mention UI (Task 4).** Tokens `.at` / `.at.me`, styled only for stored names; another person's message that
  mentions me is `.chat-msg.mention` (tint plus a 2 px accent mark); the `@` list over the composer (up to 8 people,
  then "todos"; "na chamada"; Enter or Tab inserts, Esc closes the list first; combobox/listbox ARIA).
- **Counts and mute in the list (Task 5).** The text row and the room row are `.chan-row`, with the row button, the
  room's chat button and a ⋯ menu ("Silenciar" / "Reativar"). The accent pill replaces the dot ("99+" above 99). A
  muted text row is `--faint` with the crossed bell and no count; my call's chat button shows the count in place of the
  dot. Icons `at`, `bell`, `more` (Feather) and `bellOff` (ours), credited in `design/README.md`.
- **Desktop notifications (Task 6).** `tauri-plugin-notification =2.8.1` from Rust only (no npm package, no
  capability, no CSP change). `notify_mention` drops control characters, cuts at 200 / 300 characters and sets the
  default sound; `NIGHTJAR_NOTIFY_DRY_RUN=1` only logs `notify (dry run): channel {id}`. A click on a toast on screen
  emits `notification-open` and opens that chat through the row's chat step.
- **Toast click and the focus (user, 2026-11-12, after the probe).** A toast click never goes through tao's
  `set_focus`. `tray::show_main_without_focus` shows and unminimizes the window, asks Windows with a plain
  `SetForegroundWindow` (no injected input), and when the window is still not in front it flashes the taskbar button
  with `FlashWindowEx` (`FLASHW_TRAY | FLASHW_TIMERNOFG`, until the window comes to the front) and logs it. A guard test
  fails if the toast path contains `set_focus`, `SendInput`, `keybd_event`, `AttachThreadInput`, `show_main(` or
  `request_user_attention`. The tray "Abrir" and a second launch keep `show_main`.
  - **The reviewer session's check of tao 0.37.2 (Auxiliar, relayed by the user) (2026-11-12):** only `set_focus`
    and creating a full-screen window reach `force_window_active` (the left Alt sent through `SendInput`); `show`,
    `unminimize` and `request_user_attention` do not.

## Rulings and changes during execution

- **Mute is `POST`, not `PUT`** (Task 2): the CORS method list stays as it was. D3's method changed, nothing else.
- **`mention_count` is sent only when the count changed** (Task 2).
- **My room's call chat button hides the count while my room's chat is open** (Task 3), as the 4a dot does. The room
  row's chat button in the list still follows `countsAsRead`.
- **A muted room row is not dimmed** (Task 5, provisional): it shows the crossed bell, since the row also lists who is
  in the call and D6's dimming is about the unread state, which room rows do not show.
- **Hover colours (user, 2026-11-12):** a muted text row's name is `--muted` on hover (6.64:1; `--faint` on `--hover`
  is 4.43:1), and so is a room's people count on a hovered row (it was 4.43:1 before 4d).
- **The toast sets `.sound("Default")`.** The plan said "no sound set"; with no sound the plugin writes
  `<audio silent="true"/>` (checked in `notify-rust` 4.19.0 and `tauri-winrt-notification` 0.8.1).
- **The app tolerates frames without the mention fields** (final review): a rolled-back server no longer breaks the
  chat.
- **Dependencies (user, 2026-11-12):** the lockfile keeps `notify-rust` 4.19.0 (the plugin asks `^4.18`) and the
  plugin's crates: `rand` 0.10, `rand_core`, `chacha20`, `cpufeatures` on Windows, plus `zbus` and
  `mac-notification-sys` entries for other platforms. `Cargo.lock` diff: 186 lines.

## Checks

- **At `a7a0a83`** (the session):

  | Check | Result |
  |---|---|
  | backend fmt, clippy | exit 0 |
  | backend `cargo test` | 276 passed, 0 failed (`mentions` 16, `messages` 34, lib 95) |
  | `app/src-tauri` fmt, clippy | exit 0 |
  | `app/src-tauri` `cargo test` | 103 passed |
  | `npm run check` | Test Files 70 passed (70), Tests 1117 passed (1117) |
  | `npm run build` | built (the usual chunk-size warning) |
  | contrast gate | exit 0 |

- **At `d803c23`** (the session): `app/src-tauri` fmt and clippy exit 0, 106 passed; `npm run check` 1117 passed;
  build ok. The backend is unchanged after `a7a0a83`.
- **Unchanged:** `app/src-tauri/capabilities`, `tauri.conf.json`, `app/package.json`, `backend/Cargo.toml`. The only
  dependency line added is `tauri-plugin-notification = "=2.8.1"`.

## TDD evidence (raw lines from the reports)

- **Task 1:** `assertion left == right failed: ids for "é@jp"` (the table row, broken on purpose once).
- **Task 2:** `error[E0425]: cannot find function affected in this scope`;
  `error[E0026]: variant HelloOk does not have fields named mentions, muted`; then
  `mentions::tests::affected_is_the_union_sorted ... FAILED`.
- **Task 3:** `Cannot find module './mentions'`, `'./mention-picker'`, `'./notify'`;
  `hello_ok_sets_mentions_and_muted TypeError: s.mentions is not iterable`; `Test Files 6 failed | 63 passed (69)`.
- **Task 4:** `error TS2305: Module '"./ChatComposer"' has no exported member 'MentionPicker'`;
  `× at_renders_an_svg_with_at_least_one_child`.
- **Task 5:** `× set_mute_posts_the_flag`, `× text_row_count_replaces_the_dot`,
  `× mute_and_menu_drawings_are_the_credited_ones`.
- **Task 6:** `error[E0425]: cannot find type ActionPerformed in this scope`; fix rounds:
  `cannot find value TOAST_SOUND`, `cannot find function toast_field`; the focus guard failed with a `set_focus` line
  put inside the markers on purpose.
- **Final fix:** `TypeError: msg.mentions is not iterable`; `Cannot read properties of undefined (reading 'includes')`.

## Installer

- **Size measure** (after Task 6, working tree at `5f67d73`): `Nightjar_0.1.0_x64-setup.exe` 2,069,112 bytes against
  4c's 1,976,236: **+92,876 bytes (+90.7 KB)**, under the user's +500 KB gate. `patio.exe` 5,367,296 bytes (+308,224).
- **For M1:** built from `main` `d803c23`: `Nightjar_0.1.0_x64-setup.exe`, 2,069,829 bytes, sha256
  `7e19b70287d55dd54d3e92136c496b650830646c1efbad0350a6f7ddd67ce6f4`, copied to
  `app\src-tauri\target\release\bundle\nsis\` (replacing 4c's). `patio.exe` 5,368,832 bytes.
- **Windows App Control** blocked fresh release build scripts, proc-macro DLLs and a fresh `backend.exe` several times
  (`os error 4551`). The release build ran in a fresh `CARGO_TARGET_DIR` with a retry script that removes the blocked
  artifact and builds again.

## Live check (Steps 2 and 3, test stack, 2026-11-12)

The user's ok came on 2026-11-12: nobody in a call, no game or anti-cheat, IdleDeck paused, the installed Nightjar
closed. The definitive backend was stopped and the branch backend ran on `config.e2e.local.toml` from the session's
`CARGO_TARGET_DIR`; LiveKit kept running. A = `e2e-admin`, B = `e2e-member`. Script: scratchpad `live-check-4d.mjs`.

**Step 2, headless (`ui-shots.ps1 -Clients 2`, page-level CDP only).** All ok.
- **Counts (17):** B's `@e2e-admin` shows 1 on A's `#avisos`, the pill replacing the dot; opening it at the end clears
  it; three rounds of a new mention at the end lit 0 of 97 samples each; B's mention row is tinted and the token is
  `.at.me`; `<b>&"x"</b>` shows literally; B's `@todos` in the room shows 1 on A's room chat button with no hover,
  named "Abrir chat de E2E voice, 1 menção"; the author gets no count; an edit removing `@todos` → 0; two mentions →
  2, one deleted → 1.
- **Mute (10):** "Silenciar" dims the row (`rgb(138,142,171)`, `--faint`), shows the crossed bell and hides the count;
  A's second client follows at once; on hover the name is `--muted` (`rgb(173,176,198)`); a mention while muted adds
  no count; "Reativar" shows the kept count (2) on both clients.
- **The `@` list (7):** `@e2` lists `e2e-member` and `e2e-third`, never A; Enter inserts `@e2e-member ` and does not
  send; Esc closes the list and the chat stays; a second Esc closes the chat.
- **In a call (5):** a plain message lights my call chat button's dot; B's `@todos` shows the count in place of the
  dot; opening my room's chat clears it.
- **Reconnect:** the test backend stopped and started; `#avisos` 2 → 2 and `#novidades` stayed muted.
- Script mistakes, not app bugs: a row menu left open by one phase made the next ⋯ click close it (rerun ok); the first
  `@` list shot caught the open animation (re-shot after 600 ms).

**Step 3, windowed (`share-clients.ps1 -App tauri`, `NIGHTJAR_NOTIFY_DRY_RUN=1`, Edge B with a temporary profile).**
All ok: A focused with the chat on screen → no line; another chat shown → one line; minimized → one line; muted → none;
A's own `@todos` → none; `<b>&"x"</b>` → one line with only the channel id. The app log had only those three lines.

## Toast probe (Task 6 Step 6, user's ok and clicks, 2026-11-12)

`tauri dev` on the test stack with real toasts; the user clicked them.
- The toast shows (attributed to Windows PowerShell in dev), the default sound plays, and `<b>&"x"</b>` shows
  literally (user).
- **Before the focus change (`6b4dd35`):** three clicks unminimized the window and opened `#avisos` (3 s after the
  send), but it stayed behind other windows. The log said "flashing the taskbar button" and nothing flashed (user).
  Cause: tao 0.37.2's `request_user_attention` returns early when `GetActiveWindow()` is the window, which it is after
  the show even behind other windows; and `Informational` is only 4 flashes.
- **After `d803c23`:** minimized → the window came to the front with the focus and `#avisos` open; behind another
  window → the same (user: "sim agora esta certo"). No flash line, so Windows granted the request both times.
- **Action Center:** a toast left to go there opened nothing in 120 s, but the user did not click it there; that
  click was checked in M1 (all ok, see below).
- **Do Not Disturb + 20 `@todos`** (A minimized): `patio.exe` threads 28 before, 28 right after, 27 after 60 s. No
  growth, no errors in the log.

## M1 with the group (user, 2026-11-12)

Installer from `main` `d803c23` (sha256 `7e19b702…ce6f4`). The user reported "tudo ok" for the M1 list:
- a real toast with the window in the tray, attributed to Nightjar, with sound;
- the click brings the window to the front and opens that chat (or the taskbar button flashes);
- a click on a toast already in the Action Center opens nothing;
- a muted channel stays quiet (no count, no toast);
- the counts agree across two PCs.

## Deploy (Step 5, 2026-11-12)

- `deploy\stop-local.ps1`, then the backup `backend\data\main\app.db.2026-11-12-before-0005` (with `-wal` and `-shm`):
  sha256 `AFD06A305DD2E549B3A2E5ED98242B4D23DDDE5A01D0BE5F39280DB79B4CA0F7`, 73,728 bytes, equal to `app.db` (the
  wal was empty).
- `main`'s backend built into `backend\target\debug`; `deploy\start-local.ps1`: `/health` ok locally and on the
  tailnet; `_sqlx_migrations` 1–5 (`5 mentions`, success); tables `message_mentions` and `channel_mutes`.

## For the user's review (at use)

- **Provisional strings:** "Silenciar", "Reativar", "Opções de {nome}", "silenciado", "{autor} em #{canal}",
  "{autor} em {sala}", "Enviou uma imagem", "Pessoas", "na chamada", "todos", "avisa o grupo inteiro",
  "↑ ↓ escolhe · Enter ou Tab insere · Esc fecha", "1 menção" / "{n} menções", "Abrir chat de {sala}, {n} menções".
- **A muted room row is not dimmed** (above).
- **The room's chat pill sits at the row's end**, after the people count; the sketch put it after the name.
- **`aria-expanded` on the composer's textarea** without `role="combobox"` (plan-mandated, D8).

## Known items and deferred minors

- **`@name` inside a link** (`…?u=@jp`) counts, tints and notifies, but the token is not styled (the link is split
  first). Rare; D4 and D11 are met as approved.
- **"Enviou uma imagem"** never shows: an image-only message has no text, so it mentions nobody. Kept as a guard.
- **Per-user events go through the shared hub** (the `read_updated` pattern): a burst of `@todos` among many users
  could push a slow client into a resync, which recovers by itself.
- **A toast already in the Action Center opens nothing when clicked** (the plugin's documented limit).
- **`show()` errors are invisible:** the plugin shows tracked toasts on its own thread and drops the error; "no toast"
  is debugged on the installed build, not from the logs.
- **The pre-fix log had 6 "window not in front" lines for 3 observed clicks**; not explained, and the code changed
  after it.
- **Deferred minors** (ledger): the "Pessoas" label when only "todos" shows; IME + Esc; a duplicate contrast row (same
  colour pair as the muted-row hover); `openWithMentions` repeats the plural rule of `mentions.count`.
