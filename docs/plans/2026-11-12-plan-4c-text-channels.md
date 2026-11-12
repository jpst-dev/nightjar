# Plan 4c — Text channels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Text channels show in the list above the voice rooms, open in the same three places as a room's chat
(stage, under the call's band, side panel) with their own title row and X, light a dot while unread, and the admin
page creates, renames and deletes them.

**Architecture:**
- **Backend: no production change.** The server deployed with 4b already does everything 4c needs:
  - creates (`kind: "text"`), renames and deletes text channels, with the history (`channels.rs`);
  - sends them in `hello_ok` with `reads` and `latest`;
  - accepts messages, reads and images in any channel;
  - refuses a voice token for them (`400 not_voice_channel`);
  - leaves them out of the LiveKit reconcile (`reconcile.rs` checks `kind == Voice`).

  Task 1 only adds guard tests that pin this.
- **App:**
  - the state already holds every channel (`reducer.ts` filters only in `voiceChannels`), and the chat machinery
    (`ChatSession`, `chat-place.ts`, `read-state.ts`) already works by channel id;
  - 4c adds a text-channel list to the sidebar, a title row per place, a kind-aware heading for the chat, and a
    second card on the admin page.

**Tech Stack:** React 19 + TypeScript, vitest with `renderToStaticMarkup` (no DOM environment), class-based CSS in
`app/src/ui/shell.css`; Rust tests only on the backend. **No new crate or npm package, and no new feature on an
existing crate.**

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`:
- "Chat structure" (text channels in the list; out of a call the open chat is the stage, with a title row and X;
  other chats during a call; watching a share; Esc);
- "Plan 4 (chat)":
  - the 4c row in Stages;
  - History ("A deleted channel or room takes its history with it… the admin page's delete dialog says so for both
    kinds");
  - Read state and indicators ("Text channel (4c): a dot when its newest message is newer than my read position");
  - Permissions;
  - "Text channels (4c)".

Approved sketch (reference, never code): `Documents\www\nightjar-design\chat-mensagens.html`, frame 8 "Canal de
texto aberto fora de chamada". It shows:
- the title row: `#`, the name, "canal de texto", the connection mark and the X;
- the list: "Canais de texto" above "Canais de voz", the open channel's `#` in the accent, and an unread channel in
  600 weight with a dot.

Base: `main` at `fdb7a9d`. Branch: `plan-4c/text-channels`.

**Approved** by the user on 2026-11-12 with one change to D4 (the dot on the channel on screen follows
`countsAsRead`). D1–D3 and D5–D9 accepted; the strings stay provisional, reviewed in use. Execution: subagent-driven,
with the models below.

## Items that wait for the user's ok (marked **[needs ok]** where they occur)

**Nothing in this plan touches:**
- the database: no migration;
- the config: `config.local.toml` and `config.e2e.local.toml` unchanged;
- the CSP or any other security setting: `tauri.conf.json`, capabilities and `on_navigation` unchanged;
- the server: no backend code change, so no server deploy and no `app.db` backup.

The friends get 4c only through a new installer. What waits for the ok:

1. **This plan's commit and the branch** `plan-4c/text-channels` (as in 4a and 4b).
2. **Steps that open a window, take focus or switch stacks** (Task 6 Step 3, the windowed check): the same rules as
   4a and 4b. The user's ok goes in chat for the run, with the open processes checked first, never with a game or
   anti-cheat running. Only the test stack is used, and the definitive stack is running again at the end.
3. **Merge into `main` and the push** (Task 6 Step 4).
4. **The installer and M1 with the group** (Task 6 Step 5).
5. **Creating the first real text channel on the definitive server** is the user's admin action, after the friends
   have the installer. Apps from 4b and older list only voice and ignore text channels (spec, Stages), so a channel
   created earlier is harmless but invisible to them.

## Decisions for the user's review at approval (Claude's calls)

- **D1. No backend change**, only guard tests (Task 1). Everything the spec asks of the server for 4c is already
  merged and running (see Architecture).
- **D2. The admin page gets two cards**, "Canais de texto" above "Canais de voz", the same order as the list. Each
  card has its own create field. The alternative was one card with a kind picker; two cards keep each card's
  wording right (voice: "Quem estiver nele sai da chamada"; text: no call).
- **D3. The text channel row is a single button.** A click opens its chat in the place "Chat structure" gives it
  (the stage out of a call, under my band in a call, the side panel while watching). A click on the channel already
  shown does nothing; it is not a toggle. The shown channel's row is marked like a room's open row, with the `#` in
  the accent stroke, as in the sketch.
- **D4. The unread dot** is `hasUnread` from `chat/read-state.ts`: the newest message is newer than my read
  position, and a missing position counts as read. It is a filled 8 px circle in `--text`, with the name in 600
  weight (sketch). Screen readers get the provisional "mensagens não lidas".
  **On the channel shown on screen** the dot shows only while its chat does not count as read (`countsAsRead`
  false: scrolled up from the end, the window hidden, or a full-screen share covering the panel). So the dot does
  not blink on each new message in the up to 2 s before the read is posted, as `callChatDot` already does for my
  room in 4a (user, 2026-11-12, at plan approval).
- **D5. Title rows.**
  - Out of a call: the sketch's frame 8 (`#`, the name, "canal de texto", the connection mark, the X).
  - Under my call's band, and in the side panel: the existing `ChatTitle` row, with `#` in place of the chat icon.
    The band above already shows the connection, so it is not repeated.
- **D6. The composer placeholder** is "Mensagem em #nome" (sketch). The message delete dialog says "Ela some para
  todos no canal, e não dá para desfazer." in a text channel; a room keeps "na sala".
- **D7. Esc and the X close a text channel's chat:** out of a call back to the out-of-call screen, in a call back to
  the perch. The focus returns to that channel's row button. `chat-place.ts` needs no change: its "row" input and
  "close" step are already kind-agnostic.
- **D8. The sidebar's `aria-label`** becomes "Canais" (provisional), since the list now holds both kinds. The visible
  labels are the sketch's "Canais de texto" and "Canais de voz"; "Canais de texto" is hidden when there is no text
  channel (spec).
- **D9. The `#` icon** is the sketch's drawing (`M5 9h14M5 15h14M10 4 8 20M16 4l-2 16`), built like Feather's `hash`.
  It is credited in `design/README.md`, "Third-party drawings", next to the other Feather-derived icons. Feather's MIT
  notice already ships in `app/public/licenses/`, so no new licence file is needed.
- **Provisional strings** (the user reviews them at use):
  - "Canais de texto" (list label, from the sketch) and "Canais" (the sidebar's `aria-label`);
  - "canal de texto" (title row, from the sketch);
  - "mensagens não lidas" (screen-reader text of the dot);
  - "Mensagem em #nome" (from the sketch);
  - "Ela some para todos no canal, e não dá para desfazer.";
  - admin:
    - "Canais de texto";
    - "Nenhum canal de texto ainda.";
    - "Novo canal de texto";
    - "Apagar #nome? O histórico do chat será apagado junto." (the second sentence is the spec's).

## Global Constraints

- Code, identifiers, logs and commits in English; every UI string in pt-BR in `app/src/copy.ts`.
- API version stays 1; no backend production code changes; `api-types/` unchanged.
- Channel names stay React text nodes; no `dangerouslySetInnerHTML`.
- Order: creation order, `position` then `id`, as `voiceChannels` does. No reordering (spec).
- The app never calls `/api/channels/{id}/voice-token` or `call.join` for a text channel. Only room rows join.
- Styling: class-based CSS in `app/src/ui/shell.css` on the tokens. The `shell-css.test.ts` rules hold:
  - the accent is never text (the open channel's `#` is an icon stroke, as `.chan.here .icon` already does);
  - font sizes come from tokens;
  - motion is ≤ 200 ms;
  - in-flow elements have no border.
- Icons: the set's stroke style, 24-unit viewBox; the new `hash` entry is credited in `design/README.md` (D9).
- Agents use test accounts and the test stack only, and never touch `tailscale serve`. The definitive stack is
  running again at the end of each block.

## Review Focus

1. **A text channel is renamed or deleted while its chat is open** (by another admin, or on this admin page).
   - Expected: on rename, the title row, the list and the placeholder show the new name at once. On delete, the
     chat closes: back to the out-of-call screen, or to the perch in a call.
   - Pinned by: Task 2, `chat_heading_follows_the_channel` (the heading is derived from the current `Channel`,
     never stored); `withoutDeletedChat` already covers the close, and Task 2 adds
     `deleted_text_channel_closes_its_chat`.
2. **Opening a text channel while watching a share in a call.**
   - Expected: it opens in the side panel, the call and the video are unchanged, and Esc closes it (it does not
     minimize).
   - Pinned by: Task 2, `text_channel_opens_in_the_panel_while_watching` and `esc_closes_a_text_channel_in_a_call`
     (both in `chat-place.test.ts`, with a channel id that is not my room).
3. **A text channel with no saved read position** (created while I was offline, or my first `hello_ok`).
   - Expected: no dot, and its history does not count as unread (spec).
   - Pinned by: Task 2, `text_channel_without_read_position_has_no_dot`.
4. **My own message in a text channel, sent from another PC.**
   - Expected: no dot on this PC. The reducer already raises `reads` for my own `message_created`.
   - Pinned by: Task 2, `own_message_does_not_light_the_text_dot`.
5. **A text channel clicked while the admin page is open.**
   - Expected: the page goes back to the stage and the chat opens, as a room's chat button does today
     (`onOpenChat` sets the page).
   - Pinned by: Task 3, `text_row_click_opens_the_chat` (the Sidebar calls `onOpenChat(id)`, never `onJoin`). The
     page switch is checked live in Task 6 Step 3.

---

## File structure

**Backend (tests only):**
- `backend/tests/messages.rs`, `backend/tests/channels.rs`.

**App:**
- `app/src/state/reducer.ts`: `textChannels`.
- `app/src/ui/shell-model.ts`: `sidebarTextChannels`, `chatHeading`.
- `app/src/ui/Sidebar.tsx`, `app/src/ui/Sidebar.test.tsx` (new).
- `app/src/ui/ChatBand.tsx`: `ChatTitle` gains the icon and the out-of-call text variant.
- `app/src/ui/Shell.tsx`: wiring, focus.
- `app/src/ui/ChatView.tsx`, `app/src/ui/ChatDeleteDialog.tsx`: the delete body by kind.
- `app/src/ui/AdminPage.tsx`, `app/src/ui/admin-model.ts`.
- `app/src/ui/icons.tsx`: `hash`.
- `app/src/ui/shell.css`, `app/src/copy.ts`, tests next to each.
- `design/README.md`: the `hash` credit.

---

### Task 1: Guard tests: the server already serves text channels

**Files:**
- Modify: `backend/tests/messages.rs`, `backend/tests/channels.rs`

**Interfaces:**
- Consumes: `common::{TestApp, create_channel, register_admin, PW}`.
- Produces: nothing new. These are characterization tests: they pass at once, so there is no RED step. Each one must
  fail when the behaviour it names is broken on purpose: check that once by hand, then revert, and say so in the
  report.

- [ ] **Step 1: Tests.**
  - `messages_work_in_a_text_channel`: on a `"text"` channel, POST a message (201), GET the history (it is there),
    POST a read (204), and a second user's `hello_ok` carries the channel in `latest`.
  - `image_message_in_a_text_channel`: an upload, then a message with `image` in a text channel (201, with
    `image.url`).
  - `deleting_a_text_channel_sends_channel_deleted_and_no_voice_events`: a WS client gets `channel_deleted` and no
    `voice_left` / `screen_share_stopped`.
- [ ] **Step 2: Run** `cargo test --manifest-path backend\Cargo.toml` (with the session's `CARGO_TARGET_DIR`);
  every suite ok. `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` exit 0.
- [ ] **Step 3: Commit** `test(channels): text channels carry messages, images and deletes`.

### Task 2: Models: text channels, the heading, unread and place

**Files:**
- Modify: `app/src/state/reducer.ts`, `app/src/chat/read-state.ts`, `app/src/ui/shell-model.ts`, `app/src/copy.ts`
- Test: `app/src/state/reducer.test.ts`, `app/src/chat/read-state.test.ts`, `app/src/ui/shell-model.test.ts`,
  `app/src/ui/chat-place.test.ts`

**Interfaces:**
- Produces:
  - `textChannels(s: ServerState): Channel[]` (kind `"text"`, sorted by `position` then `id`);
  - `type SidebarTextChannel = { id: number; name: string; open: boolean; unread: boolean }`;
  - in `chat/read-state.ts`: `textChannelDot(s: ReadState, channelId: number, shownAndRead: boolean): boolean`,
    which is `!shownAndRead && hasUnread(s, channelId)` (D4);
  - `type ShownRead = { id: number; countsAsRead: boolean } | null` (the channel on screen, and whether its chat
    counts as read);
  - `sidebarTextChannels(s: ServerState, shown: ShownRead): SidebarTextChannel[]`, where `open` is
    `id === shown?.id` and `unread` is `textChannelDot(s, id, id === shown?.id && shown.countsAsRead)`;
  - `type ChatHeading = { kind: "text" | "voice"; title: string; place: string; deleteBody: string }`;
  - `chatHeading(ch: Channel): ChatHeading`, where `place` is what the composer's `place` prop gets (the composer
    already builds "Mensagem em ${place}"):
    - text: title `ch.name`, place `"#" + ch.name`, `deleteBody` `copy.chat.confirmDelete.bodyText`;
    - voice: title `ch.name`, place `ch.name`, `deleteBody` `copy.chat.confirmDelete.body`.
  - New copy:
    - `copy.shell.textChannels` "Canais de texto";
    - `copy.shell.channels` "Canais";
    - `copy.shell.unread` "mensagens não lidas";
    - `copy.chat.textChannel` "canal de texto";
    - `copy.chat.confirmDelete.bodyText` "Ela some para todos no canal, e não dá para desfazer.";
    - `copy.admin.textChannels`:
      - `title` "Canais de texto";
      - `empty` "Nenhum canal de texto ainda.";
      - `newLabel` "Novo canal de texto";
      - `confirmDelete(name)` "Apagar #{name}? O histórico do chat será apagado junto."

- [ ] **Step 1: Failing tests.**
  - `text_channels_in_creation_order_without_rooms` (reducer): `voiceChannels` is unchanged.
  - `sidebar_text_channels_mark_open_and_unread`: `open` only for `shown.id`; `unread` when `latest > reads`.
  - `text_dot_on_the_shown_channel_follows_counts_as_read` (D4, `read-state.test.ts` and `shell-model.test.ts`):
    with `latest > reads` on channel 7,
    - `shown = {id: 7, countsAsRead: true}` → no dot (at the end of the open channel, before the read is posted);
    - `shown = {id: 7, countsAsRead: false}` → dot (scrolled up or the window hidden);
    - `shown = {id: 8, countsAsRead: true}` → channel 7 still has its dot;
    - `shown = null` → dot.
  - `text_channel_without_read_position_has_no_dot` (Review Focus 3): `latest` set, `reads` missing → `unread`
    false.
  - `own_message_does_not_light_the_text_dot` (Review Focus 4): `reduce` a `message_created` by me in a text
    channel → `sidebarTextChannels(…)[i].unread` false.
  - `chat_heading_follows_the_channel` (Review Focus 1): for a text channel `place` is "#geral" and `deleteBody`
    says "no canal"; after a `channel_updated` rename the heading built from the new state has the new name; for a
    room `place` has no `#` and `deleteBody` says "na sala".
  - `chat-place.test.ts`, with a text channel id that is not `myRoomId`:
    - `text_channel_opens_in_the_panel_while_watching` (Review Focus 2): `chatStep(…, {kind: "row", channelId:
      7})` in a call → `open: 7`, `chatLayout(… watching: true)` is `"panel"`, `call` unchanged;
    - `esc_closes_a_text_channel_in_a_call`: with `open: 7` in a call, `escAction` is `"close"` and
      `chatStep(…, {kind: "dismiss"}, …)` gives `open: null`, `save: null` and the focus `{kind: "room", channelId: 7}`;
    - `deleted_text_channel_closes_its_chat`: `withoutDeletedChat` with `open: 7` and 7 gone → `open: null`.
- [ ] **Step 2: Run** `npm --prefix app run check`; expected FAIL on the missing functions and strings.
- [ ] **Step 3: Implement** in the files above. No change to `chat-place.ts`. If one of its tests fails, stop and
  report: the plan assumes it is kind-agnostic.
- [ ] **Step 4: Run** `npm --prefix app run check`; expected pass.
- [ ] **Step 5: Commit** `feat(chat): text channel models, heading and unread`.

### Task 3: The sidebar's text channels

**Files:**
- Modify: `app/src/ui/Sidebar.tsx`, `app/src/ui/Shell.tsx` (pass `textChannels`; `applyChatFocus`; the shown
  chat's read state), `app/src/ui/ChatView.tsx` (`onAtEnd`), `app/src/ui/icons.tsx` (`hash`),
  `app/src/ui/shell.css`, `design/README.md`
- Create: `app/src/ui/Sidebar.test.tsx`
- Test: `app/src/ui/icons.test.tsx`, `app/src/ui/shell-css.test.ts`, `app/src/ui/ChatView.test.tsx`

**Interfaces:**
- Consumes: `SidebarTextChannel`, `ShownRead`, `sidebarTextChannels` (Task 2); `countsAsRead` (`chat/read-state.ts`).
- Produces:
  - `ChatViewProps` gains `onAtEnd?(atEnd: boolean): void`. `settle` calls it when the value changes, with
    `atEndOf(bottom, list)`. Shell has no view of the scroll today, so this is the one new signal.
  - Shell keeps the shown chat's `atEnd` (reset to `false` when `shownId` changes, so a newly opened chat shows
    its dot until ChatView reports the end), and passes
    `{id: shownId, countsAsRead: countsAsRead({chatVisible: !fullscreen, windowHidden, atEnd})}` (or `null` with no
    chat shown) to `sidebarTextChannels`.
  - `SidebarProps` gains `textChannels: SidebarTextChannel[]`; a text row calls the existing `onOpenChat(id)`;
  - each text row button carries `data-text-channel={id}`;
  - `applyChatFocus({kind: "room", channelId})` focuses `[data-text-channel="<id>"]` when that element exists;
    otherwise it keeps today's room logic.

- [ ] **Step 1: Failing tests** (`renderToStaticMarkup`).
  - `no_text_label_without_text_channels`: no "Canais de texto" in the markup.
  - `text_channels_above_rooms`: "Canais de texto" comes before "Canais de voz", and the rows are in the given
    order.
  - `text_row_marks_open_and_unread`:
    - an open row has `aria-current="true"` and the class `here`;
    - an unread row has the class `unread`, a `.dot`, and the hidden text "mensagens não lidas";
    - a read row has neither.
  - `text_row_click_opens_the_chat` (Review Focus 5): the button's click handler is `onOpenChat(id)`. Test it by
    rendering with spies and calling the element's `props.onClick` through a small test render helper, as
    `ChatBand.test.tsx` does. `onJoin` is never called.
  - `sidebar_is_labelled_channels`: the `aside` has `aria-label="Canais"`.
  - `at_end_needs_the_bottom_and_no_newer_page` (`ChatView.test.tsx`): the pure helper
    `atEndOf(bottom: boolean, list: ChatList): boolean` (exported next to `seenId`) is true only for
    `bottom && !list.hasNewer`. The static render cannot run `settle`, so the callback's wiring is checked in the
    windowed check (Task 6 Step 3).
  - `icons.test.tsx`: `hash` renders.
  - `shell-css.test.ts`:
    - the `.chan.unread .name` weight is 600;
    - `.chan .dot` uses `--text`;
    - the new classes are in its lists.
- [ ] **Step 2: Run** `npm --prefix app run check`; expected FAIL.
- [ ] **Step 3: Implement.**
  - The text section is `<h3 class="side-label">` plus one `<button class="chan tx…">` per channel: the `hash` icon,
    the name, then the dot when unread.
  - It goes inside the same `nav.side-list`, before the rooms' label.
  - CSS from the sketch:
    - `.chan.tx > .icon` in `--faint`;
    - `.chan.tx.here > .icon` with the accent stroke;
    - `.chan.unread` in `--text`, with `.name` at 600;
    - `.chan .dot` 8 px round in `--text`, `flex: none`.
  - Add the `design/README.md` credit line for `hash` (D9).
- [ ] **Step 4: Run** `npm --prefix app run check`, `npm --prefix app run build`, the contrast gate; expected pass.
- [ ] **Step 5: Commit** `feat(chat): text channels in the sidebar`.

### Task 4: The text channel's chat on the stage, under the band and in the panel

**Files:**
- Modify: `app/src/ui/ChatBand.tsx` (`ChatTitle`), `app/src/ui/Shell.tsx`, `app/src/ui/ChatView.tsx`,
  `app/src/ui/ChatDeleteDialog.tsx`, `app/src/ui/shell.css`
- Test: `app/src/ui/ChatBand.test.tsx`, `app/src/ui/ChatDeleteDialog.test.tsx`, `app/src/ui/ChatView.test.tsx`,
  `app/src/ui/shell-css.test.ts`

**Interfaces:**
- Consumes: `chatHeading` (Task 2).
- Produces:
  - `ChatTitle` props become
    `{ title: string; variant: "stage" | "panel"; icon?: "chat" | "hash"; kindLabel?: string; status?: { text: string; tone: Tone }; xLabel: string; onX(): void }`.
    `icon` defaults to `"chat"`. `kindLabel` and `status` render only when given; out of a call, a text channel
    passes both.
  - `ChatView` gains `deleteBody: string`, passed to `ChatDeleteDialog` (which gains the same prop in place of the
    fixed `copy.chat.confirmDelete.body`).
  - `ChatView`'s existing `place` prop is unchanged; `Shell` passes `chatHeading(shown).place` and
    `chatHeading(shown).deleteBody` for every chat, room or text channel.

- [ ] **Step 1: Failing tests.**
  - `text_title_out_of_call` (`ChatBand.test.tsx`):
    - the hash icon, the name in the `h2`, "canal de texto", the connection text with its tone class, and the X
      with "Fechar";
    - no "Entrar na chamada" and no people.
  - `text_title_under_band_and_in_panel`: `icon="hash"` without `kindLabel` or `status` shows only the `#`, the name
    and the X, in both variants.
  - `room_title_unchanged`: no `icon` → the chat icon, as today.
  - `delete_dialog_body_follows_the_chat` (`ChatDeleteDialog.test.tsx`): the given `deleteBody` is shown.
  - `placeholder_has_the_hash_in_a_text_channel` (`ChatView.test.tsx`): with `place="#geral"`, the composer reads
    "Mensagem em #geral".
  - `shell-css.test.ts`: `.chat-title .kind` uses `--t-xs`, and the new classes are in its lists.
- [ ] **Step 2: Run** `npm --prefix app run check`; expected FAIL.
- [ ] **Step 3: Implement.**
  - In `Shell.tsx`, when the shown channel's `chatHeading(…).kind` is `"text"`:
    - `layout === "stage"`: the stage chat's `band` is
      `<ChatTitle variant="stage" icon="hash" kindLabel={copy.chat.textChannel} status={callStatus} xLabel={copy.chat.close} onX={dismissChat} />`,
      not `ChatBand`;
    - `"stage-under-band"`: my call's band, then `ChatTitle` with `icon="hash"`. A text channel is never
      `mineShown`;
    - `"panel"`: `ChatTitle variant="panel" icon="hash"`, titled with the channel name.
  - Rooms keep today's branches exactly.
  - The out-of-call title row follows sketch frame 8: `.kind` at `--t-xs` in `--faint`, the connection mark after
    it, and the X at the right end where the band's X sits.
- [ ] **Step 4: Run** `npm --prefix app run check`, `npm --prefix app run build`, the contrast gate; expected pass.
- [ ] **Step 5: Commit** `feat(chat): text channel title rows and wording`.

### Task 5: The admin page's text channels

**Files:**
- Modify: `app/src/ui/AdminPage.tsx`, `app/src/ui/admin-model.ts`, `app/src/ui/Shell.tsx` (pass `textChannels` and
  `voiceChannels`)
- Test: `app/src/ui/admin-model.test.ts`, `app/src/ui/AdminPage.test.tsx` (new)

**Interfaces:**
- Produces:
  - `AdminApi.createChannel(kind: "voice" | "text", name: string): Promise<Channel>` (body `{kind, name: name.trim()}`);
  - `AdminPage` props: `textChannels: Channel[]` and `voiceChannels: Channel[]` (in place of `channels`);
  - `ChannelsCard({ admin, kind, channels })`, which uses `copy.admin.textChannels` for `"text"` and
    `copy.admin.channels` for `"voice"`. The shared keys (`rename`, `save`, `nameOf`, `delete`, `placeholder`,
    `create`, `missingName`, `tooLong`) stay in `copy.admin.channels`.

- [ ] **Step 1: Failing tests.**
  - `create_channel_sends_the_kind` (`admin-model.test.ts`): `createChannel("text", "  geral ")` posts
    `{kind: "text", name: "geral"}`; `"voice"` posts `"voice"`.
  - `AdminPage.test.tsx`:
    - `text_card_above_voice_card` (`renderToStaticMarkup`): "Canais de texto" comes before "Canais de voz";
    - `text_card_empty_text` ("Nenhum canal de texto ainda.");
    - each card lists only its kind, a text row with the `hash` icon and a room row with `speaker`;
    - `text_delete_confirm_text`: the text card's confirm string for "geral" is "Apagar #geral? O histórico do
      chat será apagado junto.". Test the `copy` function directly, as the existing admin tests do.
- [ ] **Step 2: Run** `npm --prefix app run check`; expected FAIL.
- [ ] **Step 3: Implement.** Keep `ChannelsCard`'s logic, with `kind` choosing the copy, the icon and the create
  call. The section ids become `admin-channels-text` / `admin-channels-voice`.
- [ ] **Step 4: Run** `npm --prefix app run check`, `npm --prefix app run build`; expected pass.
- [ ] **Step 5: Commit** `feat(admin): create, rename and delete text channels`.

### Task 6: Checks, windowed check, merge, installer, results (run by the session)

- [ ] **Step 1: Checks** at the branch tip:
  - backend `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`;
  - `app/src-tauri` fmt, clippy, test (unchanged code, as a guard);
  - `npm --prefix app run check`, `npm --prefix app run build`;
  - the contrast gate.

  Every one passes.
- [ ] **Step 2: Headless look** (`app/scripts/ui-shots.ps1 -Start`, test stack, temporary profile). Screenshots of:
  - the list with two text channels (one unread) and the rooms;
  - a text channel open out of a call, next to sketch frame 8;
  - the admin page's two cards.

  This step needs no window and no focus.
- [ ] **Step 3: [needs ok] Windowed check** (`share-clients.ps1 -Start`: `tauri dev` client A, Edge client B with a
  temporary profile; the test stack). Check:
  - **Creating channels:** the admin creates "geral" on the admin page, and it appears in A's and B's lists
    without a reload.
  - **Unread dot:**
    - B sends in "geral" → A's dot lights;
    - A opens "geral" → the dot goes out;
    - A at the end of the open "geral" and B sends → no dot, not even a blink (D4);
    - A scrolled up in "geral" and B sends → the dot shows; A scrolls back to the end → it goes out.
  - **Places:**
    - out of a call: stage, title row, X;
    - in a call: under the band, then Esc → perch;
    - watching B's share: the side panel, with the video unchanged;
    - the focus after the X is on the row.
  - **Rename and delete while open** (Review Focus 1), done by B as admin.
  - **Admin page open + a click on a text row** → the stage with that chat (Review Focus 5).
  - **The composer placeholder and the delete dialog's wording.**
  - **No voice token** is requested for a text channel (network log).
- [ ] **Step 4: [needs ok] Merge and push.**
  - Fast-forward `main` to the branch, as in 4a/4b.
  - There is no server deploy: the backend code is unchanged.
  - The branch is deleted only with the user's ok.
- [ ] **Step 5: [needs ok] Installer and M1.** `npm run tauri build -- --bundles nsis` from `main`, for the user's
  test with the group. The user creates the first real text channel after the friends update.
- [ ] **Step 6: Results and notes.**
  - Write `docs/plans/2026-11-12-plan-4c-results.md`: raw outputs including the RED lines, the windowed findings,
    the rulings and the provisional strings.
  - Update the `CLAUDE.md` "Plan 4 (chat)" notes and roadmap row 4.
  - Commit `docs(plan-4c): results`.

## Not in this plan

- Mention counts, mute, the `@` list, desktop notifications (4d). The row keeps room for the count, but none is
  drawn.
- Link previews (4e).
- Reordering channels; changing a channel's kind; per-channel permissions (spec: none in v1).
- Any backend change.

## Model per task (proposed)

- Sonnet 5.5 implementers for Tasks 1, 2 and 5 (tests, pure models, one self-contained card).
- Opus 5.5 implementers for Tasks 3 and 4 (Shell wiring and focus).
- Opus reviewers throughout.
- Final whole-branch review on Opus 5.5, effort high.
- Task 6 is run by the session.
