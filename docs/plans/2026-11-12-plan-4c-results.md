# Plan 4c — Text channels: results

Plan: `docs/plans/2026-11-12-plan-4c-text-channels.md`.
- **Branch and range:** `plan-4c/text-channels`, from `616fa7a` (plan on `main`) to `05c8011`, plus the commit of this
  file.
- **Who ran it:**
  - Tasks 1–5: subagents. Sonnet 5.5 implemented Tasks 1, 2 and 5; Opus 5.5 implemented Tasks 3 and 4. Every reviewer
    was Opus 5.5.
  - Final whole-branch review: Opus 5.5, effort high.
  - Task 6: run by the session.
- **Ledger:** `.superpowers/sdd/2026-11-12-plan-4c-text-channels/progress.md`.

**State at this writing (2026-11-12).**
- **Done:** Tasks 1–5 and the final review, all approved. Task 6 Steps 1–3 ran on 2026-11-12: the checks, the headless
  look and the live check (headless clients, plus a `tauri dev` run for the hidden window).
- **Step 4 (user's ok, 2026-11-12):** `main` fast-forwarded to `393e929`, then the docs commit `6afc010` (CLAUDE.md and
  roadmap), pushed; the branch deleted with `git branch -d`. No server deploy: the backend code is unchanged.
- **Step 5:** installer built from `main` `6afc010` (`Nightjar_0.1.0_x64-setup.exe`, 1,976,236 bytes). **M1 with the
  group: done, all ok** (user, 2026-11-12).

## Feito

- **Backend (Task 1): guard tests only** (`backend/tests/messages.rs`).
  - Messages, history and reads work in a text channel.
  - An image message works in a text channel.
  - Deleting a text channel sends `channel_deleted` and no voice event.
- **App models (Task 2).**
  - `textChannels(s)` (`reducer.ts`).
  - `textChannelDot(s, id, shownAndRead)` (`chat/read-state.ts`). It implements D4: the shown channel's dot follows
    `countsAsRead`.
  - `ShownRead`, `sidebarTextChannels(s, shown)` and `chatHeading(ch)` (`shell-model.ts`).
  - The copy strings.
- **Sidebar (Task 3).**
  - "Canais de texto" sits above "Canais de voz" and is hidden when there is none.
  - The `TextChannelRow` row: `#`, the name, and the dot plus "mensagens não lidas" when unread. The open row has
    `aria-current` and the `#` in the accent stroke.
  - The aside label is "Canais".
  - `ChatView` reports `onAtEnd` (`atEndOf`), and Shell builds `ShownRead` from it.
  - `applyChatFocus` focuses `[data-text-channel]` first.
  - The `hash` icon is credited in `design/README.md`.
- **Title rows and wording (Task 4).**
  - `ChatTitle` gains `icon`, `kindLabel` and `status`, plus `NetMark`, shared with the band.
  - Out of a call the title row is sketch frame 8: `#`, the name, "canal de texto", the connection mark and the X.
  - Under the band and in the panel, the title row is `ChatTitle` with `#`.
  - The placeholder is "Mensagem em #nome".
  - The message delete dialog says "no canal" in a text channel.
- **Admin (Task 5).**
  - Two cards: "Canais de texto" (`admin-channels-text`) above "Canais de voz" (`admin-channels-voice`).
  - `createChannel(kind, name)`.

## Rulings made during execution

- **Task 3's click test follows `TitleBar.test.tsx`**, not `ChatBand.test.tsx` as the plan said (ChatBand.test never
  calls a handler).
- **Two Minor findings went to a fix round.** Each was the plan's pin for a Review Focus item, and neither test could
  fail:
  - Task 2, `own_message_does_not_light_the_text_dot` (`2ab3ac3`): the fixture is now seeded, and the test has a
    counter-case with another author.
  - Task 3, `text_row_click_opens_the_chat` (`4cf8aed`): the test now goes through `Sidebar()` itself.

  Each was broken on purpose once and failed.
- **No final fix wave:** the final review found no Critical or Important issue. Two of its suggestions were added to
  the live check:
  - the dot right after a burst of messages and an X;
  - the admin card's channel delete confirm.

## Checks (Task 6, Step 1, at `05c8011`)

- **Backend:**
  - `cargo fmt --check` and `cargo clippy --all-targets -D warnings`: exit 0.
  - `cargo test`: every suite ok, `messages` 34 and `ws` 21 among them.
  - The lib unit tests first hit `os error 4551` (Windows Application Control blocked that build of the test
    binary). Updating `backend/src/lib.rs`'s timestamp forced a rebuild, with no change to the code; then 89 passed.
- **`app/src-tauri`:** fmt and clippy exit 0, `cargo test` 98 passed (code unchanged).
- **App:**
  - `npm run check`: Test Files 66 passed (66), Tests 1045 passed (1045).
  - `npm run build`: built (only the usual chunk-size warning).
- **Contrast gate:** exit 0.
- **Unchanged areas:** `git diff --stat 616fa7a..05c8011 -- api-types backend/src backend/migrations app/src-tauri`
  is empty (final review).

## TDD evidence (raw RED lines from the reports)

- **Task 2:** tsc failed with:
  - "has no exported member 'textChannelDot'/'textChannels'/'chatHeading'/'sidebarTextChannels'";
  - "Property 'bodyText' does not exist".
- **Task 3:**
  - tsc failed: no `atEndOf`, no `hash` IconName, no `TextChannelRow`.
  - Then: `× hash_renders_an_svg_with_at_least_one_child`, `× text_channels_above_rooms`,
    `× text_row_marks_open_and_unread`, …
- **Task 4:**
  - `error TS2305: Module '"./ChatBand"' has no exported member 'ChatTitleProps'`;
  - `Property 'deleteBody' does not exist` on the `ChatDeleteDialog` and `ChatView` props;
  - then: `× delete_dialog_body_follows_the_chat`, `× text_title_out_of_call`, `× text_title_under_band_and_in_panel`,
    `× text_title_row_kind_and_mark`.
- **Task 5:**
  - 4 failed: `create_channel_sends_the_kind`, `text_card_above_voice_card`, `text_card_empty_text`, and "each card
    lists only its kind".
  - tsc also failed on the new signatures.
  - `text_delete_confirm_text` passed at RED: the string came from Task 2, and the test pins it.
- **Task 1:** characterization tests, so no RED. Each was broken on purpose, failed, and was reverted:
  - text channels refused by the post handler;
  - `latest` emptied;
  - `channel_deleted` sent only for voice;
  - an extra `voice_left` sent.

## Live check (Steps 2 and 3, test stack, 2026-11-12)

The user's ok came on 2026-11-12, after the processes were checked: no game and no anti-cheat; Steam and Discord were
open, IdleDeck was paused, and the installed Nightjar was closed.

The definitive backend was stopped, and the test backend (`config.e2e.local.toml`) ran from the session's
`CARGO_TARGET_DIR`. Test accounts were `e2e-admin` (A) and `e2e-member` (B).

Most of the run used headless clients (`ui-shots.ps1`, Edge `--headless=new` with temporary profiles, CDP only at page
level), so nothing took the focus. Only the hidden-window case used `share-clients.ps1 -App tauri` (`tauri dev` as A,
Edge with a temporary profile as B), with the window minimized through the app's own window API (no OS input).

Scripts: scratchpad `seed-4c.mjs` and `live-check-4c.mjs`.

**Look (Step 2).**
- **The list:** "Canais de texto" sits above "Canais de voz". `avisos` was unread, shown in 600 weight with the dot.
  The aside label is "Canais".
- **Out of a call:** the title row matches frame 8 (`#`, the name, "canal de texto", "Conectado" and the X), the
  placeholder is "Mensagem em #avisos", and there is no "Entrar na chamada".
- **The admin page:** both cards. The text card's delete confirm reads "Apagar #geral? O histórico do chat será
  apagado junto." (cancelled).

**Live (Step 3), all ok.**
- **Create from the admin page:** "novidades" appears in A's and B's lists without a reload.
- **Admin page open + a click on a text row:** back to the stage with `#geral` open (Review Focus 5).
- **D4 (the user's adjustment):**
  - A at the end of the open channel, B sends: no dot in 3 rounds. Samples every 25 ms over 3 s were lit in 0 of 97.
  - A scrolled up, B sends: the dot shows and stays.
  - Back at the end: the dot goes out.
- **D4 with the window hidden (`tauri dev`):**
  - At the end and visible, B sends: no dot (0 of 97).
  - Minimized (`is_minimized` true), B sends: the dot shows and stays.
  - Restored at the end: the dot goes out.
- **Burst + X (final review Minor 1):** B sent twice in about 0.3 s and A pressed X at once. No blink: 0 of 97
  samples lit.
- **Esc and X:**
  - Out of a call, X and Esc close the chat, and the focus goes back to the `#geral` row.
  - In a call, Esc closes it back to the perch, the call stays, and the focus is on the row.
  - In the panel, Esc closes it (not a minimize), the video keeps playing, and the focus is on the row.
- **The three places:**
  - Out of a call: the stage title row.
  - In a call: under my call's band, as a title row with no kind label and no mark.
  - While watching B's share: the side panel, with the video still playing (Review Focus 2).
- **A room's chat under the band:** its title row looks as before (chat icon, the X at the right end, 8 px from the
  edge).
- **Message delete dialog in a text channel:** "Ela some para todos no canal, e não dá para desfazer." (cancelled).
- **Rename while open:** B's title, placeholder and row show "geral2" at once (Review Focus 1). It was renamed back.
- **Delete while open:** B's chat closes and the row goes (Review Focus 1).
- **No voice token for a text channel:** the only `voice-token` requests in the call phase were
  `/api/channels/1/voice-token`.

**Script mistakes found and fixed during the run (not app bugs).**
- A channel opened with 40 unread starts at "Novas mensagens", not at the end. The first "at the end" check had not
  scrolled.
- `x ?? null === false` parses as `x ?? (null === false)`. Every check that used that form was re-run with
  parentheses.
- The join button's name is in `title`.

**After the run.**
- The clients were closed, and the test backend and LiveKit were stopped. The definitive stack was started again
  (`deploy/start-local.ps1`, `config.local.toml`): health ok locally and on the tailnet.
- The test database keeps the channels `geral`, `avisos` and `novidades` and the test messages.

## For the user's review (at use)

- **Accepted (user, 2026-11-12):** the connection mark on the text title row is `--muted`, while the sketch has
  `--faint`.
- **Left for use (user, 2026-11-12):** a shown text channel's row has `aria-current="true"` ("open"), while a room's
  `aria-current` means "in this call". During a call both can be in the same list.
- **The out-of-call title row is a `<div>`:** `ChatBand` and the stage head are `<header>`. The stage and panel
  `aria-label` is "geral", not "#geral".
- **Provisional strings:**
  - "Canais de texto";
  - "Canais" (aside label);
  - "canal de texto";
  - "mensagens não lidas";
  - "Mensagem em #nome";
  - "Ela some para todos no canal, e não dá para desfazer.";
  - "Nenhum canal de texto ainda.";
  - "Novo canal de texto";
  - "Apagar #nome? O histórico do chat será apagado junto."

## Known items and deferred minors

- **The dot after a burst and a close:** the final review saw a possible blink when a message arrives within the read
  poster's 2 s window and the chat is closed. The live check did not reproduce it (0 lit). If it ever shows, fix it in
  Shell with an optimistic read position for the dot.
- **`atEnd` while the list is not ready:** it keeps the last value. This is harmless: a reload lands at the end.
- **Shell's placement wiring:** which title row, `place` and `deleteBody` there has no static test (there is no Shell
  harness). The live check covered all three places.
- **Deferred minors, all triaged "leave" by the final review** (see the ledger):
  - Task 1's guard limits;
  - import order;
  - `dot` in `IN_THE_FLOW`;
  - near-duplicate text and room branches in Shell;
  - the `kindLabel` / `status` guard style;
  - the icon-path regex in `AdminPage.test`;
  - one non-snake test name;
  - the hand-written `"voice" | "text"` union.
