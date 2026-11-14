# Room Unread Dot — Results

Plan: `docs/plans/2026-11-14-plan-room-unread.md`. Spec: `docs/superpowers/specs/2026-11-14-room-unread-design.md`.
Branch `feature/room-unread` (from `2d90e53`). Tasks 1–4 done (developer, 2026-11-14); Task 5 (visual check) is for QA,
Task 6 (review) for the orchestrator.

## What changed

- `copy.chat.openWithUnread(room)`: "Abrir chat de {room}, mensagens não lidas" (provisional).
- `SidebarChannel.unread` (`sidebarChannels`): `textChannelDot` with the `ShownRead` Shell already passes; one
  `shownAndRead` now feeds both `unread` and `mentions`. `textChannelDot`'s comment covers rooms; no rename.
- `Sidebar.tsx`, room row: the room button gets `unread` when unread and not muted; the chat button gets `has-count`
  (mentions) or `has-dot` (unread, no mentions), plus `muted` when muted; content is the icon, then the pill or
  `<i class="dot" aria-hidden="true">`; `aria-label` uses `openWithMentions` / `openWithUnread` / `open`; the title stays
  `copy.chat.open`.
- `shell.css`: selector lists only, no new values: `.chan-chat .dot` with `.chan .dot`; `.chan-chat.muted .dot` with
  `.chan.muted .dot`; `.chan-row .chan-chat.has-dot` with `has-count`; `.chan-row:has(.has-dot)` in the `padding-right`
  group. Tokens untouched (contrast gate not needed). Shell, reducer, backend unchanged.

## RED lines (verbatim)

- Task 1: `TypeError: copy.chat.openWithUnread is not a function`
- Task 2 (6 tests): `AssertionError: expected undefined to be true // Object.is equality` (and `to be false` for the
  others; muted: `expected [ undefined, +0 ] to deeply equal [ true, +0 ]`)
- Task 3 (3 of 4): `AssertionError: expected [ 'btn', 'icon-btn', 'chan-chat' ] to include 'has-dot'`;
  `AssertionError: expected [ 'chan' ] to include 'unread'`. `read_room_has_no_dot` passed before the change (a guard).
- Task 4: `AssertionError: expected [] to deep equally contain { prop: 'background', …(1) }`

## Checks (from `app/`, after Task 4)

- `npm run check` (`tsc --noEmit && vitest run`): `Test Files  110 passed (110)`, `Tests  1697 passed (1697)`.
- `npm run build`: `✓ built in 297ms` (only the existing >500 kB chunk warning).

## Review fixes

- Four model tests (with `reduce`): history before my first read position, `read_updated` at the latest, `hello_ok`
  after a reconnect, and my room with the chat minimized (`callChatBadge(...).dot` and the row dot). The `.has-dot` guard
  now also pins `padding: 0 4px 0 6px`. A comment on why the room dot is `aria-hidden`. All are guards: they passed on
  the first run. The history test asserts **no** dot, not the dot the review asked for. With no saved read position,
  `readPosition` falls back to the newest message, and the spec says that history from before my first position never
  counts. A first run that expected the dot failed: `AssertionError: expected false to be true // Object.is equality`.
- Checks: `npm run check`: `Test Files  110 passed (110)`, `Tests  1701 passed (1701)`; `npm run build`:
  `✓ built in 285ms`.

## Left for QA (Task 5)

All of Task 5 is open: the headless shots on the test stack (out of a call, in a call, mention, mute, delete, 960x600)
and the `aria-label` read over CDP. Nothing was run against a server or Edge here. The real Tauri window is not checked.

## QA visual (2026-11-14)

Headless (`ui-shots.ps1`), test stack, branch `qa/combined` (`85c8cee`); observer e2e-admin, messages posted by
e2e-member over the API. State read over CDP (`.chan` class, `.chan-chat` class, `aria-label`, `.dot`). Screenshots in
`C:\Users\JOOTEI~1\AppData\Local\Temp\claude\c52ebde6d5acac8f\ac476760-236b-4bab-b7aa-f986f4a80510\scratchpad` (`ru-*.png`).

- Out of a call: unread room → `chan unread` + `has-dot`, "Abrir chat de E2E voice, mensagens não lidas"; opening the
  chat clears it ("Abrir chat de E2E voice"): pass (`ru-2-out-of-call-dot.png`).
- Delete of the only unread message: dot and bold gone: pass.
- Mention: `has-count`, pill "1", "Abrir chat de E2E voice, 1 menção", no dot: pass.
- Muted room (`POST /api/channels/2/mute`): `chan` without `unread`, `has-dot muted`, dot `--faint` (#8a8eab);
  aria-label keeps "mensagens não lidas": pass (`ru-3-muted-mention.png`, `ru-4-muted-hover.png`).
- Faint dot contrast: 5.12:1 on `--raised`, 4.43:1 on the hovered row (`--hover`): visible, pass.
- In a call, chat minimized: mention pill on the row and the band; after a message while minimized, `chan here unread` +
  dot: pass (`ru-5-in-call.png`, `ru-7-in-call-minimized-dot.png`). Chat open: no dot, the row reads "Abrir chat de E2E
  voice" (`ru-6-in-call-open.png`).
- Blink: in-page sampler every 20 ms for 4–5 s while a message arrives and the chat is closed (out of call) or minimized
  (in call) within ~1 s: no dot ever appeared (one state for the whole run): pass.
- 960x600, out of and in a call: count "1", chat icon and dot fit the row; the dot on the current room's `--raised` row is
  clear: pass (`ru-8-960-out-of-call.png`, `ru-9-960-in-call.png`).
- No problems found.
