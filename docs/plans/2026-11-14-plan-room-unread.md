# Room Unread Dot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: Approved (orquestrador, provisional, 2026-11-14).

**Goal:** A voice room's row in the channel list shows the text channels' unread dot when its chat has a message I have not read, in the room's chat button (always shown then), replaced by the mention count, dimmed when muted.

**Architecture:** `sidebarChannels` (`app/src/ui/shell-model.ts`) adds `unread` from the existing `textChannelDot` with the `ShownRead` Shell already passes. `Sidebar.tsx` renders the dot in the room's chat button (class `has-dot`, `muted` when muted) and marks the room button `unread`. `shell.css` extends the existing dot and `has-count` rules. Shell, the reducer and the backend do not change: `hello_ok`, `message_created`, `read_updated` and `message_deleted` already keep `reads` / `latest` for rooms.

**Tech Stack:** React + TypeScript (vitest). No Rust, no backend, no migration.

**Spec:** `docs/superpowers/specs/2026-11-14-room-unread-design.md`. Read it before any task; the pt-BR text there is exact.

**Branch / worktree:** `feature/room-unread` in `.claude/worktrees/room-unread` (from `main` `55ba84c`).

## Global Constraints

- UI text in pt-BR, exactly as in the spec, in `app/src/copy.ts` (marked `// provisional`); code, identifiers, logs and commits in English. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (PowerShell: `git commit -F <tempfile>`).
- No new dependency, no backend change, no Shell change unless a task says so. Class-based CSS in `app/src/ui/shell.css` only, on existing tokens; the accent is never text; font sizes only from `--t-*` / `--d-*`; no motion; no border on in-flow elements.
- The tray, the call band, the compact band, the call row and the home screen do not change.
- Agent checks only on the test stack (`backend/config.e2e.local.toml`, `data/e2e`), never real accounts; headless only (`app/scripts/ui-shots.ps1`, which sets the sound dry-run variables); no input injection on the PC; leave the definitive stack running at the end (`deploy/start-local.ps1` default config); never touch `tailscale serve`.
- Commit on the branch freely; merge needs the user's (or the manager's) ok.

## Review Focus

1. **No blink on the chat on screen**: the row of the room whose chat is shown and counts as read has no dot, also for my own room in a call. → Task 2: `room_row_dot_is_off_on_the_chat_on_screen_that_counts_as_read`.
2. **Count replaces dot; muted keeps a dim dot and no count.** → Task 3: `room_chat_count_replaces_the_dot`, `muted_room_keeps_a_dim_dot`.
3. **The dot shows with no hover** and never as accent text. → Task 4: `room_chat_dot_shows_without_hover`.

---

### Task 1: Copy — the chat button's name with the dot

**Files:**
- Modify: `app/src/copy.ts` (`copy.chat`, after `openWithMentions`)
- Test: `app/src/copy.test.ts`

- [ ] **Step 1: Write the failing test** — in `copy.test.ts`, beside the `openWithMentions` expectations, add `it("chat_open_with_unread", ...)`:
  `expect(copy.chat.openWithUnread("Jogatina")).toBe("Abrir chat de Jogatina, mensagens não lidas");`
- [ ] **Step 2: Run it, expect FAIL** — from `app/`: `npx vitest run src/copy.test.ts` (fails: `openWithUnread` is not a function / type error).
- [ ] **Step 3: Implement** — in `copy.chat`:
  ```ts
  /** The room chat button's name while it carries the unread dot (its aria-label hides the dot). */
  openWithUnread: (room: string) => `Abrir chat de ${room}, mensagens não lidas`, // provisional
  ```
  The words match `copy.shell.unread` (the text-channel dot's screen-reader text); keep both literal, as the file does.
- [ ] **Step 4: Run, expect PASS** — `npx vitest run src/copy.test.ts`.
- [ ] **Step 5: Commit** — `feat(app): copy for a room chat button with unread messages`.

### Task 2: Model — `unread` on a room row

**Files:**
- Modify: `app/src/ui/shell-model.ts` (`SidebarChannel`, `sidebarChannels`)
- Modify: `app/src/chat/read-state.ts` (doc comment of `textChannelDot` only)
- Modify (fixtures, add `unread: false`): `app/src/ui/Sidebar.test.tsx` (`room`), `app/src/ui/ChatBand.test.tsx` (`channel`), `app/src/ui/home-model.test.ts` (`room`)
- Test: `app/src/ui/shell-model.test.ts`, `describe("sidebarChannels", ...)`

- [ ] **Step 1: Write the failing tests** — in `shell-model.test.ts`, reusing the file's `state(...)` / `idle` helpers and the seeding the `sidebarTextChannels` tests use for `latest` / `reads` (lines ~130–205), for a voice room 10:
  - `room_row_dot_follows_the_read_position` — `latest` 10→5, `reads` 10→3: `unread` true; `reads` 10→5: false; no `latest` for 10: false.
  - `room_row_dot_is_off_on_the_chat_on_screen_that_counts_as_read` — unread room 10: `sidebarChannels(s, idle, null, { id: 10, countsAsRead: true })` → false; `{ id: 10, countsAsRead: false }` → true; `{ id: 11, countsAsRead: true }` → room 10 true.
  - `my_room_row_dot_in_a_call` — a connected call in room 10 (the call fixture the file uses for `here`), unread: with `shown` null (chat minimized) → true; with `{ id: 10, countsAsRead: true }` → false.
  - `muted_room_keeps_unread_and_drops_the_count` — room 10 in `muted`, unread, `mentions` 10→2: `unread` true, `mentions` 0.
  - `my_own_message_lights_no_room_dot` — reduce a `message_created` by `me` in room 10 onto a read state: `unread` false (reducer raises `reads`).
  - `deleting_the_unread_message_clears_the_room_dot` — reduce `message_deleted { channel_id: 10, latest_message_id: <my read position> }`: `unread` false.
- [ ] **Step 2: Run, expect FAIL** — from `app/`: `npx vitest run src/ui/shell-model.test.ts` (no `unread` on `SidebarChannel`).
- [ ] **Step 3: Implement** — `SidebarChannel` gets
  ```ts
  /** The unread dot: unread, unless this is the chat on screen and it counts as read (as a text channel). */
  unread: boolean;
  ```
  In `sidebarChannels`, compute `const shownAndRead = ch.id === shown?.id && shown.countsAsRead;` once and use it for both `unread: textChannelDot(s, ch.id, shownAndRead)` and the existing `mentions`. Import `textChannelDot` from `../chat/read-state`. Change `textChannelDot`'s doc comment to "The dot on a channel's row (text channel or room): …"; no rename. Add `unread: false` to the three test fixtures.
- [ ] **Step 4: Run, expect PASS** — `npm run check` (tsc + all vitest).
- [ ] **Step 5: Commit** — `feat(app): unread state on voice room rows`.

### Task 3: Sidebar — the dot in the room's chat button

**Files:**
- Modify: `app/src/ui/Sidebar.tsx` (the room row: the `.chan` room button and the `.chan-chat` button; update the row comment)
- Test: `app/src/ui/Sidebar.test.tsx`

- [ ] **Step 1: Write the failing tests** — beside `room_chat_button_shows_the_count`, with the file's `html(...)` helper and the `chat(id)` regex from that test:
  - `room_chat_button_shows_the_dot` — `channels: [{ ...room, unread: true }]`: the chat button's classes contain `has-dot`; it contains `<i class="dot" aria-hidden="true"></i>`; `aria-label="Abrir chat de Geral, mensagens não lidas"`; `title="Abrir chat de Geral"`; the room button (`data-room="1"`) classes contain `unread` and its markup has no `dot`.
  - `room_chat_count_replaces_the_dot` — `{ ...room, unread: true, mentions: 3 }`: `has-count`, no `has-dot`, no `class="dot"`, `aria-label="Abrir chat de Geral, 3 menções"`; the room button still has `unread`.
  - `muted_room_keeps_a_dim_dot` — `{ ...room, unread: true, muted: true }`: chat button classes contain `has-dot` and `muted`; the room button has no `unread`; the crossed bell is still in the room button.
  - `read_room_has_no_dot` — default `room`: no `has-dot`, no `class="dot"`, no `unread`, `aria-label="Abrir chat de Geral"`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/ui/Sidebar.test.tsx`.
- [ ] **Step 3: Implement** — in the room row:
  - room button `className`: add `" unread"` when `ch.unread && !ch.muted`;
  - chat button: `const dot = ch.unread && ch.mentions === 0;` class list `btn icon-btn chan-chat` + `has-count` (mentions) | `has-dot` (dot) + `muted` (`ch.muted`); `aria-label`: mentions → `openWithMentions`, dot → `copy.chat.openWithUnread(ch.name)`, else `copy.chat.open`; content: icon, then `MentionPill` or `{dot && <i className="dot" aria-hidden="true" />}`.
  - Update the row comment: the chat button also always shows while it carries the dot.
- [ ] **Step 4: Run, expect PASS** — `npm run check`.
- [ ] **Step 5: Commit** — `feat(app): unread dot in a voice room's chat button`.

### Task 4: Style — show the dot without hover

**Files:**
- Modify: `app/src/ui/shell.css` (the `.chan .dot` rule, the `has-count` rules around `.chan-row .chan-chat.has-count`, and the muted dot)
- Test: `app/src/ui/shell-css.test.ts`, `describe("shell.css", ...)`

- [ ] **Step 1: Write the failing test** — `it("room_chat_dot_shows_without_hover", ...)` with the file's `parse(shellCss)`, `decls` and `at` helpers (as in `mention_counts_and_muted_rows`):
  - `decls(".chan-chat .dot")` contains `background: var(--text)`, `width: 8px`, `height: 8px`, `flex: none`;
  - `decls(".chan-row .chan-chat.has-dot")` contains `opacity: 1`, `width: auto`, `gap: 4px`; `at(".chan-row .chan-chat.has-dot") > at(".chan-row:hover .chan-chat")`;
  - `decls(".chan-row:has(.has-dot)")` contains `padding-right: 6px`;
  - `decls(".chan-chat.muted .dot")` contains `background: var(--faint)`, and it comes after `.chan-chat .dot`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/ui/shell-css.test.ts`.
- [ ] **Step 3: Implement** — selector lists, no new values:
  - `.chan .dot,` + `.chan-chat .dot {` (keep `position: relative`);
  - `.chan-row .chan-chat.has-count,` + `.chan-row .chan-chat.has-dot {`;
  - add `.chan-row:has(.has-dot)` to the `padding-right: 6px` group;
  - `.chan.muted .dot,` + `.chan-chat.muted .dot { background: var(--faint); }`;
  - extend the comment above `.chan-row` ("a room's chat button with a mention count or the unread dot always shows").
- [ ] **Step 4: Run, expect PASS** — from `app/`: `npm run check`; `npm run build`; from the repo root: `node design/tools/contrast.mjs --css app/src/theme/tokens.css` (exit 0; tokens unchanged).
- [ ] **Step 5: Commit** — `feat(app): room chat dot shows with no hover`.

### Task 5: Visual check (test stack, headless), results

**Files:**
- Create: `docs/plans/2026-11-14-plan-room-unread-results.md`

- [ ] **Step 1: Test stack** — `deploy/stop-local.ps1`; `deploy/start-local.ps1 -Config backend\config.e2e.local.toml`.
- [ ] **Step 2: Two headless clients** — `pwsh app/scripts/ui-shots.ps1 -Start -Clients 2`. Log A (9231) and B (9232) in with two test accounts (tokens via `backend/scripts/e2e.ps1`; the admin password from `backend/e2e-password.local.txt`). Make sure the test server has at least two rooms (create one as admin if needed).
- [ ] **Step 3: Out of a call** — B posts in room R's chat (its composer over `node app/scripts/cdp.mjs 9232 ...`, or `POST /api/channels/{id}/messages` with B's test token). Shoot A (`node app/scripts/cdp.mjs 9231 screenshot <scratch>\a-dot.png`): R's row shows `[chat icon] •`, bold name, no hover. Then B mentions A: the count replaces the dot. A mutes R from the row's ⋯: dim dot, no count, not bold. A unmutes; A opens R's chat at the end: no dot; B posts again while A stays at the end: no dot appears.
- [ ] **Step 4: In a call** — A joins R; chat minimized: row dot and corner dot both after B posts. A opens the chat (band): no dot on the row. A scrolls up and B posts: the row dot shows. Shoot each.
- [ ] **Step 5: Delete and narrow** — B deletes its only unread message: A's dot goes. Repeat one shot with `-Size 960x600` (stop and start `ui-shots.ps1`) to see the row with the people column open.
- [ ] **Step 6: Accessibility read** — `node app/scripts/cdp.mjs 9231 eval "document.querySelector('[data-room-chat=\"<R>\"]').getAttribute('aria-label')"` → "Abrir chat de R, mensagens não lidas".
- [ ] **Step 7: Put the definitive stack back** — `pwsh app/scripts/ui-shots.ps1 -Stop`; `deploy/stop-local.ps1`; `deploy/start-local.ps1`.
- [ ] **Step 8: Results** — write the results file: what was checked, the shots (paths in the scratch dir, not committed), anything not checked (the real Tauri window, the tray unchanged by construction), and the provisional decisions waiting for the user (spec, "Design"). Commit — `docs: room unread results`.

### Task 6: Final review

- [ ] **Step 1: Full checks** — from `app/`: `npm run check` and `npm run build`; show both outputs. No backend change, so no `cargo test` (if one slipped in, run `cargo test` in `backend/` with `$env:CARGO_TARGET_DIR = 'C:\Users\João Teixeira\Documents\www\discord-clone\backend\target\agent'` and say why it changed).
- [ ] **Step 2: Diff guard** — `git diff --stat main...HEAD`: only `app/src/copy.ts`, `copy.test.ts`, `ui/shell-model.ts`, `ui/shell-model.test.ts`, `chat/read-state.ts` (comment), `ui/Sidebar.tsx`, `ui/Sidebar.test.tsx`, `ui/ChatBand.test.tsx`, `ui/home-model.test.ts`, `ui/shell.css`, `ui/shell-css.test.ts` and docs. Nothing under `backend/`, `app/src-tauri/`, `Shell.tsx`, `tray_icon.rs`.
- [ ] **Step 3: Code review** — superpowers:requesting-code-review against the spec and the Review Focus above; fix and re-run Step 1.
- [ ] **Step 4: Spec and notes** — in the main spec, replace the provisional pointer under "Read state and indicators" with the final text once the user rules, and amend "Chat structure" (the room lines superseded, see the design's "User decisions"). Suggest a `CLAUDE.md` line under "Plan 4 (chat)": a room row's dot = `textChannelDot` with `ShownRead`, shown in the room's chat button (`has-dot`), count replaces it, muted dims it; the tray keeps three states.
- [ ] **Step 5: Stop for the merge ok** — summary for review; merge waits for the user's (or the manager's) ok.
