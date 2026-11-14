# Unread dot for voice-room chats — design

Status: Approved (orquestrador, provisional, 2026-11-14). The two decisions marked "user" below are the user's; every
other decision is the orchestrator's, provisional, and waits for the user's review.

Audit item D7 ("ponto de não lidas no chat das salas"), `docs/plans/2026-11-14-ux-audit.md`, section 7 decision 6.

## Problem

A room's chat lights nothing in the channel list for an ordinary message: the row's chat button shows only on hover,
on keyboard focus, or with a mention count (spec "Chat structure", "Read state and indicators"). In a call the corner
and band chat buttons carry a dot, but only for **my** room. A link posted to any other room's chat, or to my room's
chat while I am out of the call, is easy to miss.

## User decisions (user, 2026-11-14)

1. The unread dot goes on the voice room's row, the same dot that text channels use.
2. The tray keeps its three states: no new tray state, no taskbar mark (audit D8 stays out).

These supersede, for the list only, the "Chat structure" lines "an ordinary message in a room lights no indicator"
and "Out of a call nothing changes: the room row's chat button still shows only the mention count", and the "Read
state and indicators" line "Voice room: in the list, only the mention count".

## What exists today (evidence)

- **Read state is per channel, rooms included.** `ServerState.reads` and `ServerState.latest`
  (`app/src/state/reducer.ts`) hold every known channel, text or voice:
  - `hello_ok` fills them from `msg.reads` / `msg.latest` (reducer lines ~109–114; a channel with no saved position
    counts as read up to its newest message);
  - `message_created` raises `latest` (and `reads` for my own message);
  - `read_updated` raises `reads` (my other PC);
  - `message_deleted` sets `latest` to the server's `latest_message_id` (0 drops it);
  - `channel_created` saves read position 0; `channel_deleted` drops all four maps.
- **The backend does not filter by kind.** `channels::read_positions` inserts a missing position for every row of
  `channels` and returns all of them; `channels::latest_messages` groups all `messages` by channel
  (`backend/src/channels.rs`). `messages::create` broadcasts `message_created` to every connection with
  `state.hub.send` (`backend/src/messages.rs`), so people outside the call get a room's messages (4a: anyone reads and
  writes a room's chat). The app already posts read positions for room chats (`createReadPoster`, Shell
  `onChatSeen`), and the in-call dot (`callChatDot`) is computed from exactly these maps.
- **The text-channel dot.** `textChannelDot(s, id, shownAndRead)` (`app/src/chat/read-state.ts`) = unread, unless
  this is the chat on screen and it counts as read. Shell builds one `ShownRead` (`{ id: shownId, countsAsRead }`, with
  `countsAsRead({ chatVisible: !fullscreen, windowHidden, atEnd })` and `atEnd` from `ChatView`'s `onAtEnd`) and passes
  it to both `sidebarTextChannels` and `sidebarChannels`. `sidebarChannels` already uses it for the room's
  `mentions`; it has no `unread` field yet.
- **The room row** (`app/src/ui/Sidebar.tsx`): the room button (joins the call; speaker, name, crossed bell when
  muted, people count), then the chat button (`.chan-chat`, hidden until hover or focus, always shown with the class
  `has-count` and the `MentionPill`), then the ⋯ menu.

**No backend change is needed.** `hello_ok`, `message_created`, `read_updated` and `message_deleted` already carry
everything the dot needs for rooms, and the app already keeps it in state. No migration, no server deploy.

## Design

### Rule (orquestrador, provisional, 2026-11-14)

A room row shows the unread dot when `textChannelDot(s, room.id, shownAndRead)` is true — the same function and the
same `ShownRead` as text channels:

- unread = the room's newest message is newer than my read position (my own messages never count; history from
  before my first position never counts);
- except on the chat on screen while it counts as read (visible, window not hidden, no full-screen share over it,
  list at its end), so the dot does not blink before the read is posted.

`SidebarChannel` gets `unread: boolean`. `textChannelDot` keeps its name; only its doc comment changes to "a
channel's row (text channel or room)".

### Where the dot sits (orquestrador, provisional, 2026-11-14)

The dot goes **in the room's chat button**, which then always shows, the way it already always shows with a mention
count:

- `[chat icon] •` — the chat button with class `has-dot`, its icon, then the same `<i class="dot">` (8 px, `--text`
  fill) as the text-channel row;
- the mention count **replaces** the dot, in the same place (`[chat icon] 3`, today's `has-count`), as on a text
  channel;
- the room button also gets the class `unread` (name at 600, `--text`), so the row reads like an unread text channel.

Why not inside the room button, after the name, as on a text channel: a click on a room **joins the call**. A dot
inside that button would invite a click that joins instead of opening the chat. The chat button is the control that
clears the dot, and it sits at the row's end, where a text channel's dot sits. (The alternative — the dot inside the
room button — stays open for the user's review.)

### My own room in a call (orquestrador, provisional, 2026-11-14)

The same rule, with no exception for my room:

- my room's chat **open** (band layout, or the side panel while watching) and counting as read: no dot on the row
  and none on the band (the band's button is lit);
- my room's chat open but scrolled up, window hidden or a full-screen share over it: the row shows the dot (as a text
  channel on screen does, 4c ruling);
- my room's chat **minimized**, or another chat on screen: the row shows the dot **and** the corner / band chat
  button keeps its 4a dot (or 4d count). Two places for the same fact is accepted: the list must read the same in
  and out of a call.

### Muted rooms (orquestrador, provisional, 2026-11-14)

As a muted text channel: no mention count (`mentionCount` already returns 0), the dot **stays**, in `--faint`, and
the name is not bold.

- The chat button gets the class `muted` while the room is muted; `.chan-chat.muted .dot` is `--faint`.
- The room button gets `unread` only when the room is not muted (rooms carry no `.muted` class, so the row is not
  dimmed: a muted room keeps its 4d look, the crossed bell after the name).

### After a reconnect (orquestrador, provisional, 2026-11-14)

Nothing special: `hello_ok` replaces `reads` and `latest`, so the dot is recomputed from the server's truth. Messages
posted while the app was offline light the dot; reads made on another PC clear it. `ShownRead` resets with the chat
(a re-opened chat keeps its dot until its end is seen, as today).

### Call band and compact band (orquestrador, provisional, 2026-11-14)

No change. The call band and the compact band keep `callChatBadge` on my room's chat button (4a dot / 4d count). They
show no dot for other rooms: other rooms' unread state lives only in the list. The own-user bar's call row, the
out-of-call home screen (`home-model.ts`) and the stage heads get no dot either.

### Accessibility (orquestrador, provisional, 2026-11-14)

- The chat button's `aria-label` (which hides its content) says it: with a count, today's
  `copy.chat.openWithMentions`; with the dot, a new `copy.chat.openWithUnread(room)` = "Abrir chat de {room},
  mensagens não lidas" (provisional text, built on `copy.shell.unread`); with neither, `copy.chat.open(room)`.
- The dot inside the chat button is `aria-hidden="true"` (the label already says it). The room button's name does not
  change: it stays about the call ("Entrar em …" title, name, people count), and Tab reaches the chat button right
  after it.
- `title` of the chat button stays `copy.chat.open(room)`.

### Style (orquestrador, provisional, 2026-11-14)

Class-based rules in `app/src/ui/shell.css` only, on existing tokens:

- `.chan .dot` becomes `.chan .dot, .chan-chat .dot` (one rule for the dot);
- `.chan-row .chan-chat.has-dot` shows the button with no hover, like `.has-count` (width auto, `padding: 0 4px 0 6px`,
  `gap: 4px`, opacity 1; best as one rule with `.has-count`), after the hover rules;
- `.chan-row:has(.has-dot)` joins the `padding-right: 6px` group;
- `.chan-chat.muted .dot { background: var(--faint) }`.

The dot is a fill in `--text` / `--faint`, never the accent; no new font size, no motion, no border.

## Acceptance criteria

1. Out of a call, B posts in room R's chat: A's row for R shows `[chat icon] •` with no hover, R's name bold; A opens
   R's chat and scrolls to the end: the dot goes away and does not come back on the next message while A stays at the
   end.
2. A's own message in R lights nothing. History from before A's first read position lights nothing.
3. A mention of A in R shows the count in place of the dot; once read, neither shows.
4. R muted: no count, dot in `--faint`, name not bold, crossed bell; unmuted, the count comes back if any.
5. In a call in R, chat minimized: the row and the corner button both show the dot. Chat open at the end: neither.
   Chat open and scrolled up, window hidden or full screen: the row shows the dot.
6. B deletes the only unread message in R: the dot goes away (`message_deleted.latest_message_id`).
7. A reads R on another PC (`read_updated`), or reconnects after messages were posted while offline: the dot follows
   the server's state.
8. Screen reader: the chat button reads "Abrir chat de R, mensagens não lidas"; the room button's name is unchanged.
9. The tray and the taskbar do not change. `npm run check`, `npm run build` and the contrast gate pass; the CSS
   guards in `shell-css.test.ts` pass.

## Out of scope

- Any tray or taskbar mark (D8; user: three states stay).
- A dot on the call band or compact band for rooms other than mine; any dot on the home screen or the stage heads.
- Toasts or sounds for ordinary room messages (only mentions notify, 4d).
- Any backend change, migration or server deploy.
- A "mark all read" action.

## Risks

- **First start after the update lights old dots.** Rooms have had read positions since 4a, and ordinary messages
  never lit anything in the list, so rooms whose chats a person never opened since 4a show a dot on the first start.
  It is the truth (unread), it clears by opening each chat once, and it happens once. Accepted (orquestrador,
  provisional); the user may prefer a one-time "read up to now" on the first start of the new version.
- **Noise.** Busy room chats keep dots lit for people who never read them; mute is the answer, as for text channels.
- **Dot vs join.** The dot is on the chat button on purpose; if the user prefers it inside the room button (as on a
  text channel), the click on it joins the call: the review must weigh that.
- **Two dots for my room** (row and corner/band) while my room's chat is minimized: accepted as the same fact in two
  places.
