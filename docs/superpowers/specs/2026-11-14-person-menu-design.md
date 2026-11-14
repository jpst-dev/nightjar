# Person menu and voice moderation (design)

Status: draft for the user's review (2026-11-14), updated after the builder check. Decided in conversation with the user on 2026-11-14.

## Intent

Today the only way to change someone's volume is a click on their tile in the perch, during my own call. The names
under a voice room in the channel list do nothing, so from a text channel, another room's chat or outside a call I
can't turn anyone up or down. The user wants a person menu, opened from the person, with the local controls
(volume, mute for me) and, for whoever has the permission, voice moderation: mute and deafen on the server, move to
another room, disconnect from the call. Inspiration (not a copy): Discord's member context menu, its "Silenciar no
servidor" checkbox and the red server-mute icon.

Roles were discussed and come later, as their own design (user, 2026-11-14). Until then **the permission for every
moderation action is `is_admin`**; the code keeps that check in one place so roles can replace it.

## Goals

- One person menu, opened from a person wherever they are listed: under a voice room in the channel list, on a
  perch tile, and in the people column.
- For everyone: voice volume, share-audio volume (when they share with audio), "Silenciar para mim", "Perfil",
  "Mencionar".
- For an admin: "Silenciar no servidor" and "Desativar áudio no servidor" (checkboxes), "Mover para ›", "Desconectar
  da chamada"; and drag-and-drop of a person onto another voice room in the channel list.
- Server mute and server deafen are **enforced by LiveKit** and **persist** like Discord's: across leaving and
  rejoining, reconnects, other PCs and backend restarts, until someone with the permission unchecks them (user,
  2026-11-14).
- A server-muted or server-deafened person shows a distinct red icon to everyone, in a call or not.

## Non-goals

- Roles (later, own design). Per-channel permissions.
- A rejoin cooldown after "Desconectar da chamada": it only removes the person; they may join again at once (user,
  2026-11-14).
- Showing other people's own mute/deafen to people outside their call (today's in-call marks stay as they are).
- Sounds for being server-muted, moved or disconnected (the normal leave/join sounds of a move still play).
- "Editar perfil por servidor", "Apps", "Copiar ID", moderator view, and the other Discord items not listed here.
- Moderation from the admin page.

## Anti-goals

- A server-muted person able to talk by any route: unmuting in the app, push-to-talk, a modified app, rejoining,
  another PC, an old app version.
- An app that believes it is in a room it isn't in (why the move is done by the person's app, see Approaches).
- A moderation state that silently diverges between the database and LiveKit with no retry.

## Constraints (from the project)

- Backend errors `{"code": "..."}`; JSON bodies through `ApiJson<T>`; read-then-write transactions `BEGIN IMMEDIATE`.
- No new dependency. `livekit-api 0.10.1` already has `update_participant` (permissions) and `remove_participant`.
- Migration `0009` (LF only); a schema change, approved in substance by the user ("sim, deve continuar silenciada").
  Deploy follows the usual runbook (backup, user ok).
- `API_VERSION_MIN/MAX` stay `1`; new fields and messages must be harmless to the released 0.2.2 app (its reducer
  ignores unknown message types; extra JSON fields are ignored).
- UI text pt-BR; class-based CSS in `ui/shell.css` on the tokens; gold never text; motion ≤ 200 ms; fixed layers
  under the title strip. `"dragDropEnabled": false` stays (HTML5 drag and drop works because of it).
- Agent checks only on the test stack; any check that starts a focus-taking window needs the user's ok.

## Approaches

**Moving a person to another room** (the only part with real alternatives):

- **A — the server asks, the person's app moves (picked by the user, 2026-11-14).** The backend sends a WebSocket
  message to that person's connections; the app in the call does what it does when the person clicks another room
  (leave, join, switch the chat, sounds). If the person isn't in the target room within 10 s (old or modified app),
  the backend removes them from the old room.
- **B — LiveKit `MoveParticipant`.** Moves the participant server side, but the app keeps believing it is in the old
  room (chat, band, sounds, room button) and would need to learn to notice; as far as we know it is also a LiveKit
  Cloud feature, and we run the open-source server 1.13.11. Rejected.

**Server mute/deafen enforcement:** one sensible way — the token is issued without the permission, and
`update_participant` changes it during a call. App-only enforcement was rejected (a modified app could ignore it).

**Server deafen's scope:** LiveKit's subscribe permission is all or nothing, so a server-deafened person also stops
receiving screen-share video. Accepted (user, 2026-11-14): the alternative, app-only deafen, can't be trusted to keep
someone out of a private conversation.

## Design

### Who can do what

- `can_moderate(user) = user.is_admin` — one function in the backend, one in the app.
- An admin may moderate anyone, including another admin and themselves (Discord lets a member with the permission
  remove their own server mute). Each action is idempotent.
- Moderation items show for a person who is in a voice room, **or** who carries a server mute/deafen (so a muted
  person who left can still be unmuted from the people column). "Mover para" and "Desconectar da chamada" only for a
  person in a voice room.

### Server mute and server deafen

- **Storage:** two columns on `users`: `server_muted INTEGER NOT NULL DEFAULT 0`, `server_deafened INTEGER NOT NULL
  DEFAULT 0` (migration `0009`). They are independent flags.
- **Effect:**
  - mic blocked = `server_muted || server_deafened`; receiving blocked = `server_deafened`.
  - So "Desativar áudio no servidor" also silences; unchecking it leaves the mic as `server_muted` says (user,
    2026-11-14). In the menu, "Silenciar no servidor" shows checked and disabled while the person is server-deafened.
- **API type:** `User` gains `server_muted: bool` and `server_deafened: bool` (generated with `ts-rs`). Changes go out
  as the existing `user_updated`, so everyone, in a call or not, sees them; `hello_ok.users` carries them after a
  reconnect.
- **Route:** `POST /api/users/{id}/voice-moderation` with body `{ "server_muted"?: bool, "server_deafened"?: bool }`
  (at least one field, else `400 invalid_body`); admin only (`403` otherwise, the existing admin extractor);
  `404 not_found` for an unknown or disabled user.
- **LiveKit:**
  - Token (`voice_token`): `can_publish_sources` drops `microphone` **and `screen_share_audio`** when the mic is
    blocked; `can_subscribe` is `false` when receiving is blocked. Screen share video stays allowed in both cases.
    Share audio goes too because LiveKit only checks a track's source label: a modified app could send the mic as
    share audio, and even the normal app can carry a voice through a shared window playing the mic (user,
    2026-11-14: block it).
  - During a call: after the database write, `update_participant` with the new permission in every room where
    voice presence has that person. A failure is logged and does not fail the request.
  - On LiveKit's `participant_joined` webhook the backend applies the database's permission again (closes the gap
    between a token issued before a change and the join). (My call, from the builder check.)
  - The periodic reconcile also compares each participant's permission with the database and corrects it (the same
    "the next reconcile retries" rule as disabling a user).
  - Verify in the plan, against the real `livekit-server` 1.13.11 on the test stack: that removing `microphone` from
    `can_publish_sources` mid-call stops the mic from reaching others (unpublished or muted), and that
    `can_subscribe: false` mid-call cuts existing subscriptions. If either doesn't, the plan adds the server call that
    does it (`mute_published_track` / unsubscribe) and says so.
- **App (the moderated person):**
  - Reads its own permission from LiveKit (`ParticipantPermissionsChanged` and at connect) and its `User` flags.
  - While the mic is blocked: the mic button in the dock and the call row is locked with the tooltip "Silenciado no
    servidor"; push-to-talk does nothing; the tray shows the muted state. "Testar microfone" keeps working (local).
  - The new app joins a call without publishing the mic when the mic is blocked (listen only).
  - Share audio while the mic is blocked: a running share loses its audio and keeps its video; the share dialog's
    audio option is off and disabled with the tooltip "Silenciado no servidor". When the permission returns, a
    running share does not get its audio back (a new share does).
  - When the permission returns, the app publishes the mic again if LiveKit dropped it, and restores the person's
    own mute choice (if they had muted themselves, they stay muted).
  - While server-deafened: the audio button is locked with "Áudio desativado no servidor"; the app stops watching
    every share (it sends an empty `watching`, so the sharer's eye and viewer sounds don't count the person), and
    "Assistir" is disabled with that same tooltip. (My call, from the builder check.)
- **Old app (0.2.2):** a server-muted or server-deafened person on 0.2.2 can't join a call at all (its join always
  publishes the mic; the refusal ends in a join error). A person already in a call is blocked by LiveKit without an
  explanation. Accepted (user, 2026-11-14): the release goes to everyone; noted as a release item.

### Icons

- Under a room in the channel list, on perch tiles and in the people column: server mute → `micOff` in `--danger`,
  label "Silenciado no servidor"; server deafen → the headphones-off icon in `--danger`, label "Áudio desativado no
  servidor". A server mark replaces the matching own (grey) mark; the own marks keep working as today.

### Move ("Mover para ›" and drag and drop)

- **Route:** `POST /api/users/{id}/voice-move` with body `{ "channel_id": number }`; admin only. Errors:
  `404 not_found` (person or channel), `400 not_voice_channel`, `409 not_in_voice` (the person is in no room),
  `409 already_there`.
- **Message:** `ServerMessage::VoiceMove { channel_id }` sent only to that person's connections (like
  `mention_count`). The connection whose app is in a call switches rooms through the existing join path; other
  connections ignore it. A move ends the person's screen share, as a manual switch does.
- **Fallback:** if voice presence doesn't show the person in the target room 10 s after the request, the backend
  removes them from the old room (`remove_participant`). The request itself returns `202` right away.
- **Menu:** "Mover para ›" opens the list of voice rooms, the current one left out.
- **Drag and drop:** only for an admin, only people listed under a voice room in the channel list. Dropping on
  another voice room's row moves them; on their own room, or anywhere else, nothing. The target room highlights
  while hovered. The menu is the keyboard path.

### Disconnect ("Desconectar da chamada")

- **Route:** `POST /api/users/{id}/voice-disconnect`; admin only; `409 not_in_voice` when in no room. Calls
  `remove_participant` for every room the person is in.
- The person's app shows the existing drop text for `removed` ("Você foi removido da chamada."), and doesn't
  reconnect on its own. No cooldown.

### The menu (app)

- One component (for example `PersonMenu`), opened by a click or a right-click (and the context-menu key /
  Shift+F10) on a person in the channel list, on a perch tile and in the people column. It replaces the perch's
  `VolumePopover`. Person rows in the channel list become focusable buttons.
- Because it holds sliders and checkboxes, it is a popover with its own controls, not a `role="menu"` item list;
  Escape and a click outside close it, like `VolumePopover` today. Placement and keyboard details are the builder's.
- Content, top to bottom (each group only when it has items):
  1. The person's name; "Perfil"; "Mencionar".
  2. (others only) "Volume da voz" slider 0–200 %; "Volume da transmissão" (only while they share with audio);
     "Silenciar para mim" checkbox.
  3. (`can_moderate`, per the visibility rule above) "Mover para ›"; "Silenciar no servidor" ☐; "Desativar áudio no
     servidor" ☐; "Desconectar da chamada". The last three in `--danger` styling (never the gold).
- Opening my own menu shows only group 1 and, for an admin, the two server checkboxes.
- **"Silenciar para mim":** local, per server (`srv:<origin>:voice-mutes.v1`, a list of user ids). It silences the
  person's voice for me and keeps the volume I set; it doesn't touch their share audio. A locally muted person
  shows a mark in my own lists (builder picks it, from the existing icons). Their speaking ring keeps lighting for me: the ring's detector
  sits before volume and deafen (decided 2026-11-10) and this follows it. (My call, from the builder check.)
- **"Perfil":** a small card: the photo large, the shown name, `@login`, the online status. Read only.
- **"Mencionar":** inserts `@login ` into the composer of the chat on screen and focuses it; hidden when no chat is
  on screen.

### Copy (pt-BR)

"Perfil", "Mencionar", "Volume da voz", "Volume da transmissão", "Silenciar para mim", "Mover para",
"Silenciar no servidor", "Desativar áudio no servidor", "Desconectar da chamada", "Silenciado no servidor",
"Áudio desativado no servidor". Error toasts for a failed action are the builder's, in the style of the existing
ones.

### Logs

`voice moderation: user {id} server_muted={bool} server_deafened={bool} by {admin_id}`, `voice move: user {id} to
channel {channel_id} by {admin_id}`, `voice move fallback: removed user {id} from {room}`, `voice disconnect: user {id}
by {admin_id}`.

## Left to the builder

- Component names and file layout; the menu's exact placement and keyboard handling (following the existing
  popover and roving-tabindex patterns).
- The local-mute mark and the profile card's look, within the tokens.
- How the reconcile reads participant permissions (from `ListParticipants`).
- The 10 s move timeout's mechanism (a task per request is fine).
