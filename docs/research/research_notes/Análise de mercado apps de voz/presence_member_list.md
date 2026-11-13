# Presence and the member list in voice/chat community apps (Discord/TeamSpeak genre)

Research date: 2026-11-13. Scope: Discord, TeamSpeak (3 and the new client/6), Mumble, Stoat (ex-Revolt), Element/Matrix,
Steam Chat, Slack (design reference), Guilded, Fluxer, plus newer alternatives (Root). Windows desktop is the focus.

Reading notes for the report writer:

- "Primary" below means the vendor's own docs, spec or source code, fetched in this session. Where a vendor page could
  not be opened (Discord's help center and the ACM paper returned HTTP 403; Steam's FAQ body did not load; Fluxer's
  gateway page returned 404 after a redirect), the finding comes from the search engine's summary of that page and is
  marked "(search summary)".
- Third-party guides disagree on several numbers (Discord's idle time above all). Conflicts are stated, not resolved.
- Each "Gaps" block ends with an "Unverified background" list: things the researcher believes from prior knowledge but
  did not confirm with a source in this session. Treat them as leads to check in the real apps, not as findings.

## 1. Which presence states does each app have, and which are automatic vs set by the user?

### Takeaway
The genre splits in two. Discord and its clones (Stoat, Fluxer), Steam and Slack have an account-level status
(online / idle-away / do not disturb / invisible, with offline derived). TeamSpeak and Mumble have no account-level
"online" at all: presence is "connected to this server, sitting in this channel", plus mic/speaker mute flags, an
optional away flag (TeamSpeak) and an idle timer. In every app only two things are automatic: online/offline (from the
connection) and idle/away (from inactivity); do not disturb and invisible are always manual.

### Cited Findings

**Discord**
- The gateway defines five status values: online, dnd (Do Not Disturb), idle (described as AFK), invisible (appears
  offline to others while connected) and offline. Other users only ever receive four: idle, dnd, online, offline —
  invisible is never broadcast. (Primary) — [Discord developer docs, Gateway Events](https://docs.discord.com/developers/events/gateway-events.md)
- Per-platform status exists: the Client Status object carries one status per active session type — desktop (Windows,
  Linux or Mac app), mobile (iOS/Android), web (browser or bot) and vr. A key is absent when the user is offline or
  invisible on that platform. This is what drives the "mobile" indicator. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- Activities are part of presence, with six types: Playing, Streaming (only Twitch and YouTube URLs work), Listening,
  Watching, Custom (emoji + text = the custom status) and Competing. So "streaming" is an activity type, not a status
  value. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- There is no "in voice" status value in the gateway presence model; presence carries status, activities and
  client_status only. Voice membership is separate state. (Primary, by absence) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- Invisible: you appear offline but keep full use of the app, including messaging friends. (Search summary of the
  official article) — [Discord support, Changing Online Status](https://support.discord.com/hc/da/articles/227779547-Changing-Online-Status)
- Idle is both automatic and manual. A manually set Idle stays until changed; an automatic Idle returns to Online when
  the user is active again; users on Do Not Disturb or Invisible are not switched to Idle automatically; idle users still
  get notifications. (Third-party guide, 2021, fetched) — [How-To Geek](https://www.howtogeek.com/770109/what-does-idle-mean-in-discord/)
- Do Not Disturb: third-party guides disagree on scope — one says it disables all desktop and push notifications
  including mentions, another says it mutes server and DM notifications while showing you as busy. (Search summary;
  not confirmed on an official page) — [unilink guide, 2026](https://www.unilink.us/blog/discord-status-meanings); [How-To Geek](https://www.howtogeek.com/770109/what-does-idle-mean-in-discord/)

**Stoat (formerly Revolt)**
- The server model has five presence options: Online; Idle (not currently available); Focus (will only receive
  mentions); Busy (will not receive any notifications); Invisible (appears offline). The status object is
  `{ text (custom status, max 128 chars), presence }`, and the user object has a separate boolean `online`. (Primary,
  source code on `main`, fetched 2026-11-13) — [stoatchat/stoatchat `users.rs`](https://raw.githubusercontent.com/stoatchat/stoatchat/main/crates/core/models/src/v0/users.rs)
- Stoat is therefore the one app in the set that ties two distinct notification levels to status (Focus = mentions
  only; Busy = nothing). (Primary) — [stoatchat/stoatchat `users.rs`](https://raw.githubusercontent.com/stoatchat/stoatchat/main/crates/core/models/src/v0/users.rs)

**Fluxer**
- Fluxer copies Discord's model: a session's status is online, idle, dnd or invisible; `since` is the time the client
  went idle (null when active); a custom status field exists and presence is sent with gateway opcode 3. (SDK docs,
  search summary) — [fluxer.js presence guide](https://fluxer.js.org/guides/presence/); [fluxer.js `GatewayPresenceUpdateData`](https://fluxer.js.org/docs/interface/GatewayPresenceUpdateData/)
- Identify accepts offline as an initial status; a Presence Update normalises offline to invisible; a session whose
  resolved status is offline or invisible is published to others as offline with a null custom status. (Official docs,
  search summary) — [Fluxer docs, gateway client commands](https://docs.fluxer.app/gateway/commands/)
- The account-level status setting accepts online, dnd, idle, invisible, plus an optional reset time and reset target
  (a status that reverts by itself). (Official docs, search summary) — [Fluxer docs, update current user settings](https://docs.fluxer.app/api-reference/users/update-current-user-settings)

**Matrix / Element**
- Three states: online (default while connected to an event stream), unavailable (not reachable right now, e.g.
  idle) and offline (not connected, or chose to hide). A free-text status message accompanies presence. There is no
  do-not-disturb or invisible state in the spec. (Primary) — [Matrix spec source, presence module](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md)
- An early spec tag (r0.0.0) also listed a "free_for_chat" state; it is not in the current module. (Old draft, search
  summary) — [matrix-doc mirror, r0.0.0 presence](https://git.sudo.is/matrix/matrix-doc/src/tag/r0.0.0/specification/modules/presence.rst)
- Element shows a green dot for online and a grey one for offline on avatars in the member list. (Search summary of an
  old client issue; age unknown) — [GNOME Fractal issue 706](https://gitlab.gnome.org/GNOME/fractal/-/issues/706)

**Slack (design reference)**
- Presence is binary: active or away, shown as a dot next to the display name. Active = Slack open on desktop or
  mobile; away = automatic after inactivity or set by hand at any time. (Primary) — [Slack help, Set your Slack status and availability](https://slack.com/help/articles/201864558)
- Status (emoji + text) is a separate thing from presence, with a "remove status after" time, scheduling of up to five
  statuses, and an optional "pause notifications" tied to the status. The dot also shows when notifications are
  paused. (Primary) — [Slack help](https://slack.com/help/articles/201864558)
- Slack can add automatic "may be slow to respond" statuses when you are in a huddle, in focus mode or outside working
  hours; this is a preference ("Automatic statuses"). This is the closest thing in the set to an automatic "in a
  call" status. (Primary) — [Slack help](https://slack.com/help/articles/201864558)
- A user cannot be forced to "active": setting yourself active by hand just returns you to automatic presence.
  (Primary) — [Slack developer docs, user presence and status](https://docs.slack.dev/apis/web-api/user-presence-and-status.md)

**Steam Chat**
- Away is set manually; after a long period of inactivity the status switches to Snooze automatically. Invisible shows
  you as offline while you still see the friends list and send/receive messages. Offline signs you out of the Steam
  community entirely. (Search summary of the official FAQ; the page body did not load on fetch) — [Steam Support, Steam Friends & Chat](https://help.steampowered.com/faqs/view/595C-42F4-3B66-E02F)
- Do Not Disturb is a separate toggle that can be combined with Online or Away, suppresses chat notifications and
  shows an icon next to your name unless you are Invisible. (Forum posts, not the official FAQ) — [Steam discussions](https://steamcommunity.com/discussions/forum/0/2798377186387912990)
- When Valve launched the new Steam chat in 2018 it first dropped the true Offline mode and restored it after
  complaints. (News, 2018) — [GamingOnLinux](https://www.gamingonlinux.com/2018/07/valve-have-restored-the-fully-offline-mode-for-the-new-steam-chat-system-and-more/)

**Mumble**
- The protocol has no away or presence-status field at all. Per-user state is: mute/deaf (by admin), suppress,
  self_mute, self_deaf, recording, priority_speaker and a free-text comment. Per-user stats include onlinesecs
  (connection duration) and idlesecs (time since last activity). (Primary) — [Mumble.proto](https://raw.githubusercontent.com/mumble-voip/mumble/master/src/Mumble.proto)
- In practice "self-deafened" is Mumble's away signal: a server add-on (MuMo "DeafToAFK") moves anyone who deafens
  themselves to an AFK channel and moves them back when they undeafen. (Third-party wiki, old) — [natenom wiki archive](https://wikiarchiv.natenom.de/en/mumble/tools/mumo/module/deaftoafk.html)

**TeamSpeak**
- TeamSpeak 3 has a per-client away status (with third-party bots reacting to "away", "mic muted", "speaker muted" and
  "idle" as four separate conditions), and the server exposes each client's idle time (`client_idle_time`). (Third-party
  bot docs and scripts; no official page found) — [SinusBot AFK mover](https://forum.sinusbot.com/resources/afk-mover-away-mute-deaf-idle.179); [IdleTime script](https://github.com/jack-cole/IdleTime)
- For the new client (TS5/TS6) a user asked in 2024 whether setting the status to away could move them to the AFK room,
  which confirms an away status still exists there. (Community forum, Sep 2024) — [TeamSpeak community forum](https://community.teamspeak.com/t/how-can-i-create-an-afk-room-create-a-moderated-channel/50501)

**Guilded**
- Guilded is no longer relevant: Roblox announced its retirement in late September 2025 and it shut down on 19 December
  2025, redirecting to Roblox Communities. — [Wikipedia](https://en.wikipedia.org/wiki/Guilded); [Roblox DevForum announcement](https://devforum.roblox.com/t/update-on-guilded-and-communities/3966775)

**Rocket.Chat (extra reference surfaced during search)**
- Presence dot (Online, Away, Busy, Offline, plus Invisible) with a separate optional status text (120 chars); the text
  is not shown while Offline/Invisible; a manual Busy or Away suspends auto-away until the user goes back to Online.
  (Search summary of official docs) — [Rocket.Chat docs, user status](https://docs.rocket.chat/docs/user-status)

### Inferences
- The stable core across every account-based app is four user-facing states: online, idle/away (automatic), do not
  disturb (manual, tied to notifications), invisible (manual). Matrix and Slack show that two states plus a text status
  is also a workable minimum.
- None of the apps surveyed models "in voice" as a presence state. It is always shown by placement (the person appears
  under the channel) rather than by the status dot. Slack's automatic "in a huddle" status is the only counter-example.
- "Streaming" and "mobile" are Discord-only refinements (an activity type and a per-platform status); the clones'
  docs seen here do not show a mobile flag.
- For voice-first tools (TeamSpeak, Mumble) the meaningful states are about audio: mic muted, speakers muted/deafened,
  away. That maps directly onto what a small voice app already knows.

### Gaps
- Discord's official wording for each status, and the exact Do Not Disturb behaviour: the help center returned 403.
- TeamSpeak 6's full status list (whether it has do not disturb / invisible for its account-level contacts and chat):
  no official source found in three searches.
- Stoat: which of the five options (if any) is set automatically — the model does not say whether Idle is automatic.
- Fluxer: whether it shows a mobile indicator or a streaming state; the gateway reference page was not reachable.
- Steam: the official FAQ text could not be read directly.
- Unverified background (not confirmed this session): Discord shows a small phone icon for a mobile-only online
  session and a purple "streaming" indicator; TeamSpeak 3's away status takes an optional away message and shows an
  icon next to the nickname in the channel tree; Steam shows "In-Game" as a separate visual state with the game name.

## 2. How is "online" technically defined, and how is idle/away detected?

### Takeaway
"Online" everywhere means "at least one live connection that keeps answering heartbeats"; with several devices the
server keeps one status per session and shows the most-available one. Idle is detected in the client from input
inactivity and reported to the server; the published thresholds are 10 minutes (Slack desktop), about 5 minutes
(Matrix's example) and a disputed 5–10 minutes for Discord. TeamSpeak and Mumble expose raw idle time and leave the
policy (move to an AFK channel, deafen) to the server owner or the user.

### Cited Findings

**Discord**
- Liveness is a heartbeat over the gateway WebSocket: the client must send one every `heartbeat_interval` milliseconds
  after Hello; the documented example value is 45000 ms. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- The client reports its own idleness: the Update Presence payload carries `since` (time the client went idle, or
  null), `status` and `afk` (whether the client is AFK). Idle is thus client-detected, not server-inferred. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- The `afk` flag is what decides whether mobile push notifications are sent while a desktop session exists.
  (Unofficial reverse-engineered docs, search summary) — [discord-userdoccers, Gateway Events](https://discord-userdoccers.vercel.app/topics/gateway-events)
- Multi-device: the server tracks a status per session type (desktop/mobile/web/vr) and publishes one overall status
  plus the per-platform map. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- Idle threshold — conflicting, no official figure found: How-To Geek says about 5 minutes of inactivity with the app
  open; other third-party guides surfaced in search say "five to 10 minutes" and "~10 minutes". — [How-To Geek](https://www.howtogeek.com/770109/what-does-idle-mean-in-discord/); [unilink guide, 2026](https://www.unilink.us/blog/discord-status-meanings)
- The idle timer is a client-side constant: a client mod plugin ("CustomIdle", added May 2024) exists solely to change
  the time before Discord goes idle or to disable auto-idle, and has an option to stay idle after returning until the
  user confirms going online. (Unofficial client mod; violates Discord's ToS) — [Vencord CustomIdle commit (mirror)](https://code.lgbt/ryanamay/ModularVencord/commit/97e2e2c1c8b8724d4dec3a42c1471fa0b1cf33e1)
- Desktop idle detection follows system input, and it misfires: users report that a connected game controller, a GPU
  vendor utility or a running game kept the PC "active" so Discord never went AFK and never sent mobile pushes; there
  is a user-facing "push notification AFK/inactive timeout" setting that users ask to be able to set to zero. (User
  forum threads) — [Discord community: push notifications until desktop closed](https://support.discord.com/hc/it/community/posts/360052612473-Will-not-receive-push-notifications-until-desktop-client-is-closed); [Discord community: allow 0-minute AFK timeout](https://support.discord.com/hc/da/community/posts/360039981112-Allow-0-minute-setting-for-Push-Notification-AFK-timeout)
- Discord's server AFK channel is driven by voice inactivity, not by idle status: users request a move "when a person
  goes idle, not when they haven't talked in a while". (User feature request) — [Discord community](https://support.discord.com/hc/ja/community/posts/360037438272--AFK-channel-when-a-person-goes-idle-Not-when-they-haven-t-talked-in-awhile)
- Status updates are rate-limited: a client may update its activity/status 5 times per 20 seconds. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)

**Matrix / Element**
- Online is the default whenever a user is connected to an event stream (`/sync`). The server aggregates per-device
  signals into one `m.presence` event per user. (Primary) — [Matrix spec source, presence module](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md)
- Idle: if the user has been inactive longer than a threshold (the spec gives 5 minutes as an example) the server sets
  `unavailable`; any activity on any of the user's clients returns them to online; clients may also set it by hand.
  (Primary) — [Matrix spec source](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md)
- "Last active": the server records the last pro-active action (sending a message, going online) and exposes
  `last_active_ago` in milliseconds; `currently_active` lets the server stop sending a stream of updates while a user
  is continuously active. (Primary) — [Matrix spec source](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md)
- Cost: presence is a known performance problem on Synapse. One issue reports memory staying near 5% with presence off
  and jumping to about 35% with it on; a commenter calls it the main source of slow servers; the load grows
  combinatorially with federation. (GitHub issues, search summary) — [matrix-org/synapse issue 8428](https://github.com/matrix-org/synapse/issues/8428)
- Because of that, presence was disabled on the matrix.org homeserver, and Element Web has a per-homeserver switch to
  hide presence where the server has it off. (Old sources; current state not confirmed) — [GNOME Fractal issue 706](https://gitlab.gnome.org/GNOME/fractal/-/issues/706); [matrix-react-sdk PR 1676](https://github.com/matrix-org/matrix-react-sdk/pull/1676)
- Newer Synapse splits presence into finer switches (e.g. tracking a user's presence from sync vs dropping presence
  federation traffic). (PR, search summary) — [element-hq/synapse PR 16992](https://www.github.com/element-hq/synapse/pull/16992)

**Slack**
- Desktop: away after 10 minutes of desktop inactivity. Mobile: away as soon as you leave or close the app. (Primary,
  current) — [Slack help](https://slack.com/help/articles/201864558)
- An older copy of the same help article says 30 minutes, and the API docs describe a server-side rule (away when no
  activity seen for 30 minutes). The threshold was shortened at some point; third-party blogs still repeat 30. — [Old Slack help mirror](https://slack1447178842.zendesk.com/hc/en-us/articles/360000561183-Set-your-Slack-status-and-availability); [Slack developer docs](https://docs.slack.dev/apis/web-api/user-presence-and-status.md)

**Steam**
- No official threshold found: the FAQ only says "a long period of inactivity" before Snooze; a forum post guesses 5
  minutes without input for Away and a guide says 10–15 minutes. (Search summary; unreliable) — [Steam Support](https://help.steampowered.com/faqs/view/595C-42F4-3B66-E02F); [Steam discussions](https://steamcommunity.com/discussions/forum/0/2952595757880495281)
- Users report a manual Away reverting to Online on its own, which pushes them to Invisible instead. (Forum) — [Steam discussions: "My Status keeps going Online"](https://steamcommunity.com/discussions/forum/0/2952595757880495281)

**Mumble**
- Liveness: the client sends Ping messages to tell the server it is still alive. Idle: the server keeps `idlesecs`
  ("duration since last activity") per user, visible through user stats. (Primary) — [Mumble.proto](https://raw.githubusercontent.com/mumble-voip/mumble/master/src/Mumble.proto)
- The client has a built-in idle action: after a chosen time (a community guide gives a 5–60 minute range and suggests
  30) without mouse or keyboard input, the client mutes/deafens itself; it is off by default. (Community guide, age
  unknown; not official docs) — [BRTD forum guide](https://www.brtd.net/threads/how-to-do-afk-auto-deafen-in-mumble.4751/)
- Moving idle users to an AFK channel is done by add-ons/bots, not the server itself (MuMo DeafToAFK; a bot that moves
  users after an idle time). — [natenom wiki archive](https://wikiarchiv.natenom.de/en/mumble/tools/mumo/module/deaftoafk.html); [afkbot](https://www.github.com/chuck-r/afkbot)

**TeamSpeak**
- An automatic mover to an AFK channel is not built in; a community helper confirmed this in July 2025 and pointed to
  third-party bots. The same thread shows the workaround for an AFK room: a channel whose required talk power is set so
  nobody can speak. — [TeamSpeak community forum](https://community.teamspeak.com/t/how-can-i-create-an-afk-room-create-a-moderated-channel/50501)
- The bot ecosystem shows what admins actually configure: move a client once its away status has lasted more than X
  seconds, move it back when it returns, warn/move/kick on idle time, and exempt certain channels. One standalone
  script uses 60 minutes of idle time. — [TS3 ControlBot](https://ts3index.com/blog/en/277-teamspeak-3-controlbot-function-overview); [JTS3ServerMod](https://stefan1200.de/documentation/jts3servermod/readme.html); [IdleTime script](https://github.com/jack-cole/IdleTime)
- A known flaw of idle-by-voice-activity: AFK channels are usually muted, so a user there can never "speak to reset"
  the idle time. (Bot author's forum) — [JTS3ServerMod forum](https://www.stefan1200.de/forum/index.php?msg=213)

**Fluxer**
- Same mechanism as Discord (per-session status, `since`, opcode 3); the gateway keeps presence and member lists as
  in-memory real-time state in Erlang. — [Fluxer docs, gateway client commands](https://docs.fluxer.app/gateway/commands/); [Fluxer blog, How I built Fluxer](https://fluxer.app/blog/how-i-built-fluxer-a-discord-like-chat-app)

**General design guidance**
- A system-design glossary (2026) describes the standard pattern: heartbeats on the connection, a server-side timeout
  to declare offline, and "last seen" derived from the last heartbeat; it also recommends visibility rules,
  reciprocity and coarse last-seen. (Third-party explainer) — [Back4App glossary](https://www.back4app.com/glossary/presence-online-status/)

### Inferences
- With a single self-hosted server and a WebSocket that already re-checks its session periodically, "online" can simply
  be "has at least one open, authenticated connection"; nothing in the surveyed apps suggests a more elaborate
  definition for a group of 5–20.
- Idle detection is the fragile part. Discord's reported failures all come from using system-wide input as the signal
  (controllers, utilities and games keep the PC "active"; conversely, someone watching a stream with no input is
  "idle"). An app that knows the person is in a call, sharing or watching a share has better signals than input alone.
- Both common thresholds (5 and 10 minutes) are in use; Slack moved from 30 to 10. A value in the 5–10 minute range is
  the convention users already expect.
- Matrix's experience (presence as the main server cost, disabled on the largest server) is a federation/scale issue
  and does not apply to a single small server; presence for 20 people is cheap.
- TeamSpeak/Mumble users rely on explicit signals (deafen, away, AFK room) far more than on automatic detection.

### Gaps
- Discord's official idle threshold: not published in any page reachable in this session; third-party figures conflict
  (5 vs 5–10 vs ~10 minutes).
- Whether Discord's desktop client uses OS-level idle time (e.g. last-input time) or only in-app activity: user reports
  point to system input, but there is no primary source.
- How Discord, Stoat and Fluxer combine several sessions into one status (precedence order): not documented in the
  pages read.
- Stoat's heartbeat/idle mechanics: only the data model was read.
- Mumble's idle-action settings in the current client (exact options, location, range): only an undated community
  guide was found.
- Unverified background: Discord's client idle constant is widely believed to be 10 minutes; Discord's AFK voice
  channel timeout is configurable by the server owner (roughly 1 minute to 1 hour); TeamSpeak 3's client can toggle away
  automatically in some conditions.

## 3. Where does the member list live, how are offline members shown, and what happens on click?

### Takeaway
Two layouts dominate. Discord-style apps put a member list in a right sidebar, grouped by role and by online/offline,
and hide offline members only on big servers. TeamSpeak and Mumble have no member list in that sense: the channel tree
is the list, showing only people connected right now, each under the channel they are in. Sourcing for UI details was
thin in this session — most layout facts below come from user forum threads and reviews, not vendor docs.

### Cited Findings

**Discord**
- The gateway is built around a size threshold: `large_threshold` (50–250, default 50) is the member count above which
  the server stops sending offline members; above it, clients get only non-offline members. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- In the app, the offline group disappears from the member list once a server reaches 1000 members; older versions
  reportedly did so at 100. There is no admin toggle, and the hiding persists even if the count later drops below 1000.
  (Third-party blog and user forum posts; no official page found) — [CommunityOne blog](https://blog.communityone.io/discord-sidebar-member-count-explained/); [Discord community: Offline member list (1k+ servers)](https://support.discord.com/hc/it/community/posts/4407582577175-Offline-member-list-1k-servers-Toggle-display)
- Users dislike losing the offline list in channels with few members and ask for a per-channel rule or a toggle.
  (Feature requests) — [Discord community: show full list if fewer than 1k in channel](https://support.discord.com/hc/en-us/community/posts/360067741392-Show-full-user-list-if-less-than-1k-users-in-channel); [Discord community: per-channel show/hide](https://support.discord.com/hc/da/community/posts/360039179931-Show-hide-offline-members-on-a-per-channel-basis-not-per-guild)
- Users also ask for collapsible sections per role for online and offline members, i.e. the list is sectioned by role
  with Online/Offline groups. (Feature requests, search summary) — [Discord community: organizing offline people](https://support.discord.com/hc/da/community/posts/360042624791-Organizing-offline-people-on-servers)
- The member-list line under a name is configurable per activity: `status_display_type` selects which activity field
  (name, state or details) shows as the status text in the member list. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- The full roster (including offline) stays available to admins under Server Settings > Members. (Third-party guide) — [CommunityOne blog](https://blog.communityone.io/discord-sidebar-member-count-explained/)

**Fluxer**
- Reviews describe the member list on the right with status indicators that look like Discord's. (Review surfaced in
  search; exact outlet attribution uncertain) — [Tech2Geek review](https://www.tech2geek.net/fluxer-the-open-source-alternative-to-discord)

**Root (newer alternative)**
- Root's docs say its sidebar member list is organized by online status and grouped by role. (Official docs, search
  summary) — [Root support docs, manage members](https://support.rootapp.com/docs/leader/members-and-invites/manage-members)

**Matrix / Element**
- Presence is visible to everyone who shares a room with the user (it is distributed per shared room, not per
  friendship). Element shows it as a dot on avatars in the room member list. — [Matrix spec source](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md); [GNOME Fractal issue 706](https://gitlab.gnome.org/GNOME/fractal/-/issues/706)
- A recent Element Web release fixed a missing presence indicator in the new room header, so the indicator is still
  maintained. (Changelog, search summary) — [openSUSE element-web changelog](https://src.opensuse.org/nodejs/element-web/raw/branch/main/element-web.changes)

**TeamSpeak and Mumble**
- Commenters describe the TeamSpeak/Mumble model as: see who is in each room and who is talking, switch rooms with a
  double-click, and check whether friends in other channels are up for a game. (Hacker News thread, 2021) — [Hacker News](https://news.ycombinator.com/item?id=28436046)
- Mumble's per-user data (mute/deaf flags, recording, priority speaker, comment, connection and idle durations) is what
  the tree and the user-information view can show; there is no offline roster in the protocol's user state. (Primary) — [Mumble.proto](https://raw.githubusercontent.com/mumble-voip/mumble/master/src/Mumble.proto)
- TeamSpeak 6's chat no longer announces users joining and leaving the channel you are in, which TS5 did; a user
  reported it as a regression. (Community forum) — [TeamSpeak community forum](https://community.teamspeak.com/t/no-user-join-leave-notifications-in-ts6-chat/56916)

**Slack**
- No member-list grouping by presence: the dot sits next to the display name wherever the name appears, and hovering
  the status emoji reveals the full status text. (Primary) — [Slack help](https://slack.com/help/articles/201864558)

**Discord — voice membership**
- Discord's store listing sells this directly: see who is around, playing games or just hanging out. (Vendor
  marketing) — [Discord on the App Store](https://apps.apple.com/app/discord/id985746746)

### Inferences
- For 5–20 people the size-threshold problem does not exist: every app that hides offline members does so only at
  hundreds or thousands. The complaints show that in small spaces people want the full roster, offline included.
- Role grouping is a large-community device (hoisted roles). With a handful of friends the only grouping that carries
  information is online vs offline, and "who is in which voice room".
- The channel tree with people under each room (TeamSpeak/Mumble, and Discord's voice channels) already answers
  "who is here now" for a voice-first app; a separate member list mainly adds the people who are online but not in a
  call, and the offline ones.

### Gaps
- Exact visual treatment of offline members (dimmed, collapsed) in Discord, Stoat, Fluxer and Element: no vendor source
  found; three searches returned only forum requests.
- Click behaviour (profile card, DM, call) for every app: not sourced in this session.
- Stoat's member list layout: no source found.
- Steam friends-list grouping: the official FAQ body did not load.
- The new TeamSpeak client's contact list and how it shows people who are offline: no source found.
- Unverified background: in Discord a left-click on a member opens a small profile card with a message field, and a
  right-click offers Profile, Message, Call, volume and more; offline members are listed in a dimmed "Offline" group at
  the bottom; voice-channel participants are listed under the channel in the left sidebar with mic/deafen/live icons.
  Stoat and Fluxer follow the same right-sidebar layout. Steam groups friends as in-game, online, offline, with
  in-game friends grouped by game. TeamSpeak 3 and Mumble show only connected users in the tree, a double-click on a
  user opens a private text chat (TeamSpeak) and the tree marks friends/registered users with icons.

## 4. Extras tied to presence: custom status, activity, last seen, auto-clear, per-server invisibility, friend-online notifications

### Takeaway
Custom status text (with an expiry) is the one extra that every modern app has. Game/activity detection is Discord's
and Steam's signature feature and the most privacy-sensitive one. "Last seen" exists in Matrix and, as raw idle time,
in Mumble/TeamSpeak, but not in the Discord family. No surveyed app offers true per-server invisibility; Discord only
offers per-server control of activity sharing.

### Cited Findings

**Custom status**
- Discord: custom status is an activity of type Custom rendered as emoji + text. It can be left out of presence
  updates depending on the author's privacy setting; other activity types are not affected by that setting. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- Discord's "Clear after" has five presets — today, 4 hours, 1 hour, 30 minutes, don't clear — and the default is to
  expire after a day; users have long asked for a custom date/time. Changing the online status does not clear the
  custom status. (Third-party guide and user requests) — [Whop blog (mirror)](https://whop.methods.app/blog/statuses-on-discord); [Discord community: custom clear time](https://support.discord.com/hc/ko/community/posts/360054589691-Set-a-custom-date-and-time-for-when-status-message-is-cleared)
- Whether the custom status shows while Invisible: sources conflict (one says others just see offline, another says it
  can be set in any status). Fluxer's docs are explicit that an invisible session publishes a null custom status. — [unilink guide](https://www.unilink.us/blog/discord-status-meanings); [Fluxer docs](https://docs.fluxer.app/gateway/commands/)
- Stoat: custom status text up to 128 characters, stored with the presence option. (Primary) — [stoatchat `users.rs`](https://raw.githubusercontent.com/stoatchat/stoatchat/main/crates/core/models/src/v0/users.rs)
- Matrix: a per-user status message (the spec's example is "in a meeting"). (Primary) — [Matrix spec source](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md)
- Mumble: a free-text user comment is the nearest equivalent. (Primary) — [Mumble.proto](https://raw.githubusercontent.com/mumble-voip/mumble/master/src/Mumble.proto)
- Slack: emoji + text, a default speech-balloon emoji when none is chosen, "remove status after", scheduled statuses
  (up to five) and an option to pause notifications until the status clears. (Primary) — [Slack help](https://slack.com/help/articles/201864558)
- Fluxer: the online status itself can carry a reset time and a reset target. (Official docs, search summary) — [Fluxer docs](https://docs.fluxer.app/api-reference/users/update-current-user-settings)

**Activity / rich presence**
- Discord's activity object carries name, state, details, timestamps (start/end; for Listening and Watching, both
  produce a progress bar), and party information; bots can set only name, state, type and url. (Primary) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)
- Discord's activity sharing has two levels: a default that applies when you join a new server (e.g. share with
  friends and all servers) and a per-server on/off switch under "My Servers", available only in non-Community servers.
  Turning it off for one server does not hide activity from friends or from people who share another server where
  sharing is on. In certain countries and situations the setting may be off by default. (Search summary of the official
  article) — [Discord support, Activity Status & Recent Activity](https://support.discord.com/hc/articles/7931156448919-Activity-Status-Recent-Activity)
- Per-server game activity was a long-standing user request before it existed. (Feature request) — [Discord community: game activity on selected servers](https://support.discord.com/hc/da/community/posts/360048399672-Game-Activity-on-selected-servers)

**Last seen**
- Matrix exposes `last_active_ago`. (Primary) — [Matrix spec source](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md)
- Mumble exposes connection duration and idle duration per connected user; TeamSpeak exposes idle time, and bot suites
  add a "last seen" chat command, which suggests the stock product lacks it. — [Mumble.proto](https://raw.githubusercontent.com/mumble-voip/mumble/master/src/Mumble.proto); [JTS3ServerMod](https://stefan1200.de/documentation/jts3servermod/readme.html)
- Discord's gateway presence has no last-seen field (status, activities, client_status only). (Primary, by absence) — [Discord developer docs](https://docs.discord.com/developers/events/gateway-events.md)

**Per-server invisibility**
- Not offered: Discord's status is account-wide; only activity sharing is per server, and it leaks through friends and
  other shared servers. — [Discord support, Activity Status & Recent Activity](https://support.discord.com/hc/articles/7931156448919-Activity-Status-Recent-Activity)
- Matrix scopes presence by shared rooms, so in a public room it reaches users on other federated servers — the spec
  lists this as a security consideration. (Primary) — [Matrix spec source](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md)
- TeamSpeak/Mumble are per-server by construction: you are visible only on the server you are connected to. (Follows
  from the protocol having no account-level presence) — [Mumble.proto](https://raw.githubusercontent.com/mumble-voip/mumble/master/src/Mumble.proto)

**Join/leave and "came online" signals**
- TeamSpeak 5 announced channel joins and leaves in chat; TeamSpeak 6 dropped it and a user asked for it back. — [TeamSpeak community forum](https://community.teamspeak.com/t/no-user-join-leave-notifications-in-ts6-chat/56916)
- TeamSpeak 6's server API offers outbound webhook events such as client connect and disconnect. (Third-party guide) — [Supercraft wiki](https://supercraft.host/wiki/teamspeak/teamspeak6_rest_api_guide/)

### Inferences
- The cheapest extra with clear demand is a short status text with an expiry; every app converged on it, and the
  expiry presets (30 min, 1 h, 4 h, today, never) are effectively a standard.
- Activity detection is expensive to build, needs a game database, and is the source of most privacy friction; for a
  small friend group the "what are they doing" signal is largely covered by "in which voice room, sharing or not".
- "Last seen" is absent from the Discord family, apparently by choice; it exists where presence is technical
  (Matrix, Mumble, TeamSpeak).
- Join/leave cues in a voice room (sound or line of text) are a presence signal the TeamSpeak tradition treats as
  basic; users notice when it disappears.

### Gaps
- Friend-comes-online notifications: nothing sourced for any app.
- Discord's current labels and defaults for activity sharing in 2026, and the regional/age-based default-off rule: the
  official article could not be opened (403); only a search summary is available.
- Whether Stoat or Fluxer have any game/activity detection: Fluxer's roadmap and gateway pages were not read.
- Unverified background: Steam notifies by default when a friend comes online or starts a game (both can be turned
  off); Discord has no "friend came online" notification; TeamSpeak 3 plays configurable sounds/voice lines when a user
  joins or leaves your channel and can highlight contacts; Discord detects games by scanning running processes on
  desktop and lets the user add or hide individual games.

## 5. Privacy and annoyances: what users complain about, and what is on by default

### Takeaway
The recurring complaints are (1) presence revealing more than intended — being seen online, being seen avoiding
someone, the game being played; (2) automatic state that is wrong — idle that never triggers or triggers wrongly,
away that flips back to online, phone notifications suppressed because the desktop looks active; and (3) losing
control — no real offline mode, no per-context visibility. Presence is on by default everywhere it exists; invisible
is always opt-in.

### Cited Findings
- Research (CHI 2020, "User Experiences with Online Status Indicators"): online status indicators routinely reveal
  things users would rather not share — being online at odd hours, or avoiding someone — and users often do not
  understand how the indicators work. (Search summary; the paper returned 403 on fetch, so sample sizes are not
  quoted) — [ACM CHI 2020 paper](https://dl.acm.org/doi/fullHtml/10.1145/3313831.3376240)
- The same paper notes a typical gap between setting and behaviour: WhatsApp's "last seen" switch hides the last time
  online but not whether the person is online now. (Search summary) — [ACM CHI 2020 paper](https://dl.acm.org/doi/fullHtml/10.1145/3313831.3376240)
- A follow-up privacy study catalogues how status indicators leak information across apps and proposes
  privacy-conscious designs. (Not read: the PDF exceeded the fetch size limit) — [PETS paper PDF](https://camillec.com/PETS_OSIs.pdf)
- Invisible as a social shield: Steam users say they stay invisible because a friend messages them constantly or to
  avoid raising a clingy friend's hopes; others note that once people know about invisible they ping "offline" friends
  to test them; a friend who seemed offline for days turned out to be invisible. (Forum threads) — [Steam discussions: invisible option](https://steamcommunity.com/discussions/forum/10/2333276539589404126); [Steam discussions](https://steamcommunity.com/discussions/forum/1/3464975762204438712)
- Removing the real offline mode caused backlash: Valve restored it in the 2018 chat redesign. — [GamingOnLinux](https://www.gamingonlinux.com/2018/07/valve-have-restored-the-fully-offline-mode-for-the-new-steam-chat-system-and-more/)
- Wrong automatic state, Steam: Away reverting to Online by itself. — [Steam discussions](https://steamcommunity.com/discussions/forum/0/2952595757880495281)
- Wrong automatic state, Discord: desktop never counted as AFK (controller, vendor utility, game running), so phone
  notifications did not arrive until the desktop app was closed; users want an "always notify mobile" option. — [Discord community](https://support.discord.com/hc/it/community/posts/360052612473-Will-not-receive-push-notifications-until-desktop-client-is-closed); [Discord community: mobile notifications at all times](https://support.discord.com/hc/ru/community/posts/1500001091221-Mobile-notifications-at-all-times)
- Demand for control over idle: a client mod exists just to change or disable Discord's auto-idle and to stay idle on
  return until confirmed. — [Vencord CustomIdle commit (mirror)](https://code.lgbt/ryanamay/ModularVencord/commit/97e2e2c1c8b8724d4dec3a42c1471fa0b1cf33e1)
- Activity visibility: Discord's per-server switch does not stop friends or members of other shared servers from
  seeing the activity — a limit the official article itself states. (Search summary) — [Discord support, Activity Status & Recent Activity](https://support.discord.com/hc/articles/7931156448919-Activity-Status-Recent-Activity)
- Matrix: presence in a public room is visible to users on other federated servers; the spec flags it as possibly
  undesirable. Operationally, large servers turned presence off for performance, so users on those servers see no
  presence at all. — [Matrix spec source](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md); [GNOME Fractal issue 706](https://gitlab.gnome.org/GNOME/fractal/-/issues/706)
- Slack: the binary dot is treated as a monitoring signal at work — a whole genre of articles and tools exists on
  keeping Slack "always active". (Third-party articles surfaced in search) — [Android Authority](https://androidauthority.com/how-to-keep-slack-active-3316626); [iDownloadBlog](https://www.idownloadblog.com/2024/01/24/how-to-keep-slack-always-online/)
- Defaults: Matrix's default state is online whenever connected; Mumble's idle action is off by default; Discord's
  activity sharing may be off by default in certain countries and situations (implying on by default elsewhere). — [Matrix spec source](https://raw.githubusercontent.com/matrix-org/matrix-spec/main/content/client-server-api/modules/presence.md); [BRTD forum guide](https://www.brtd.net/threads/how-to-do-afk-auto-deafen-in-mumble.4751/); [Discord support, Activity Status & Recent Activity](https://support.discord.com/hc/articles/7931156448919-Activity-Status-Recent-Activity)
- Design advice from a 2026 explainer: offer visibility rules (everyone / contacts / nobody), make hiding reciprocal,
  and show coarse last-seen ("recently") instead of timestamps. — [Back4App glossary](https://www.back4app.com/glossary/presence-online-status/)
- Context for 2026: Discord's age-verification plans (global rollout postponed in February 2026 to the second half of
  the year) drove a wave of interest in alternatives; privacy is the stated motive. — [GamingOnLinux, Feb 2026](https://www.gamingonlinux.com/2026/02/discord-delay-global-rollout-of-age-verification-to-improve-transparency-and-add-more-options/page=2); [TechCrunch, Mar 2026](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)

### Inferences
- Complaints cluster around mismatch between what the indicator says and what the person intends. Automatic states
  need a manual override that sticks (the Steam "reverts to online" and Discord "stay idle until I confirm" cases).
- Invisible is used mostly to avoid specific people in large or mixed social graphs. In a closed group of friends the
  pressure is lower, but the Steam threads show it still exists between friends.
- Read receipts and typing indicators did not come up in any source found here; no claim can be made about them.
- Anything that tells the server what other programs are running (activity detection) is the feature most likely to
  clash with the privacy motive that is sending people to Discord alternatives in 2026.

### Gaps
- No Reddit threads were retrieved (two searches returned none), so Discord-specific user sentiment about invisible
  mode and "online pressure" is not sourced; the Steam forum threads stand in for it.
- Read receipts and typing indicators: no source found; Discord-family apps were not checked for them.
- Quantitative data from the CHI 2020 and PETS papers (sample sizes, share of apps with indicators on by default):
  both documents were unreadable in this session.
- Default-on status of each app's settings was confirmed only for the three items listed above.

## 6. For small private groups (5–20 friends), which parts of presence are actually used and valued?

### Takeaway
The evidence found points one way: for friend groups the valued presence signal is "who is in which voice room right
now", because it lets people drop in without calling. Status dots, role-grouped lists and rich presence are secondary.
This rests on a handful of user comments and feature requests, not on a study — treat it as a well-supported
hypothesis, not a measured result.

### Cited Findings
- Hacker News commenters (2021 thread on Discord vs Matrix/Element) describe the core of Discord's value as rooms you
  can sit in while friends drop in at will, and seeing who is already hanging around before joining. — [Hacker News](https://news.ycombinator.com/item?id=28436046)
- One detailed comment argues that seeing who is in a voice channel signals intent ("these people want to talk") and
  tells you whether joining is appropriate; in Slack-style calls you do not know who you would be interrupting, and
  that uncertainty stops some people from joining at all. — [Hacker News](https://news.ycombinator.com/item?id=28436046)
- The same thread credits TeamSpeak and Mumble as the origin of the model: rooms visible in a tree, who is talking in
  each, moving with a double-click; push-to-talk, voice activation and per-user volume are named as essentials. — [Hacker News](https://news.ycombinator.com/item?id=28436046)
- A 2023 Hacker News comment on another Discord-like project asks first for one-click joining of voice channels. — [Hacker News](https://news.ycombinator.com/item?id=36437430)
- Discord users ask for group DMs to have a persistent voice channel instead of a call, because a call rings everyone
  even when only some want to talk. (Feature request) — [Discord community](https://support.discord.com/hc/en-us/community/posts/4410048123927-Group-Chats-should-have-vc-instead-of-call-feature)
- In small spaces people want to see offline members too: the complaints about Discord hiding the offline list are
  specifically about channels with few members. — [Discord community](https://support.discord.com/hc/en-us/community/posts/360067741392-Show-full-user-list-if-less-than-1k-users-in-channel)
- TeamSpeak users notice and miss join/leave announcements in the channel they are in. — [TeamSpeak community forum](https://community.teamspeak.com/t/no-user-join-leave-notifications-in-ts6-chat/56916)
- TeamSpeak/Mumble server owners invest in AFK handling (away movers, idle movers, deaf-to-AFK), i.e. keeping the
  voice room's occupant list truthful about who is really there. — [TS3 ControlBot](https://ts3index.com/blog/en/277-teamspeak-3-controlbot-function-overview); [natenom wiki archive](https://wikiarchiv.natenom.de/en/mumble/tools/mumo/module/deaftoafk.html)
- Newer alternatives that matter in 2026: Stoat (searches for it spiked and it had capacity problems during the
  February 2026 exodus), Fluxer (open source, AGPLv3, self-hostable; its author reported nearly half a million
  registered users on 15 September 2026; desktop first, mobile apps in testing since May 2026), Matrix/Element,
  TeamSpeak and Root (listed, with community-flagged concerns). All of them keep Discord's presence model rather than
  inventing a new one. — [Windows Central](https://www.windowscentral.com/software-apps/discord-alternative-search-10000-percent-stoat); [Fluxer roadmap 2026](https://fluxer.app/blog/roadmap-2026); [Wikipedia, Fluxer](https://en.wikipedia.org/wiki/Fluxer); [TechCrunch, Mar 2026](https://techcrunch.com/2026/03/01/best-discord-alternatives-age-verification-identity-privacy)

### Inferences
- Ranked by evidence found, the parts of presence that matter to a friend group are:
  1. who is in each voice room (and whether they are muted, deafened or sharing);
  2. who is around but not in a call (online vs offline, for all members, offline included);
  3. whether someone listed in a room is really there (away/idle/AFK);
  4. a cue when someone joins or leaves the room you are in;
  5. a short optional status text.
  Role-grouped lists, per-platform icons, rich presence and last-seen have no support in the sources for groups this
  size.
- A voice-first app that already treats the media server as the source of truth for voice presence has item 1 for
  free; items 2 and 3 are the actual design decision ("what does online mean, and is idle automatic").
- Since the clones (Stoat, Fluxer, Root) all reproduce Discord's four-state model, users arriving from Discord will
  read a green/yellow/red/grey dot without explanation; deviating has a learning cost, simplifying (fewer states) does
  not.
- Do not disturb only earns its place once the app has notifications worth silencing; invisible has weaker
  justification inside a closed group of friends but is the first thing people reach for when they feel watched.

### Gaps
- No study or survey of small private groups was found; the ranking above is inferred from comments, feature requests
  and the add-ons server owners install.
- No Reddit discussions could be retrieved in this session; r/discordapp, r/teamspeak and r/selfhosted threads on
  small-group use would be the natural next check.
- No data on how often friends in small groups actually set do not disturb, invisible or a custom status.
- Root, Sharkord, Spacebar, Nerimity and other 2026 newcomers were not examined beyond one line of Root's docs.
