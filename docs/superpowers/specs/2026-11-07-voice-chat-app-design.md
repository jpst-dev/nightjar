# Voice & Screen-Share App for a Friend Group — Design

Date: 2026-11-07
Status: approved 2026-11-07 (builder check done; review rounds 1–3 incorporated);
amended 2026-11-08 for plan 3 (user-approved: spike results, voice/volume additions,
user management, watching/detach, visual identity, plan 3 milestones)

## Intent and why

The user and a small group of friends (at most 3 people during the testing phase;
occasionally 4–5 later; all on Windows) want to
stop using Discord day to day. They want their own app that is **lighter and faster
than Discord** and that they actually use every day, not a demo.

What they do on Discord today, in their words: stay in a voice call in their own
group, share screens to show each other things (often more than one person at a
time), and use the text chat to share links and screenshots.

**Success = voice calls and screen sharing that work well.** Everything else
(visual polish, extras) can be refined later.

## Goals

1. Reliable, low-latency group voice calls in persistent voice channels
   (join/leave freely, like Discord voice channels).
2. Screen sharing (screen or single window) that viewers opt into by clicking
   "assistir". v1 supports several people sharing at the same time (at most one share
   per person); the normal case is two people sharing their games while others watch.
3. Text channels with messages, links (with preview) and pasted/dragged images.
4. **Measurably lighter than Discord** (targets, measured on Windows 11 release
   builds):
   - Installer (NSIS) **< 15 MB**.
   - Idle RAM **< ~150 MB** total across the app process *and* its
     `msedgewebview2.exe` child processes, logged in, not in a call.
   - In a call / sharing, RAM is not a hard target in v1 but is measured and
     reported per milestone.
   These numbers are estimates, not benchmarks; revise after the first measurement.
5. Easy to run on the user's own Windows PC now and move to a rented VPS later
   with minimal effort.

## Non-goals (v1)

- Public communities, server discovery, multiple groups per installation.
  The user explicitly keeps Discord for game communities' announcements.
- Roles/permissions beyond "admin vs member", threads, reactions, bots, DMs,
  message search, video camera calls, mobile apps, macOS/Linux support.
- Browser access (see Desktop app).
- End-to-end encryption (transport encryption is enough for v1).

## Anti-goals (would be a failure even if it technically works)

- Voice that drops, echoes, or lags noticeably; screen share that is blurry or
  stutters at normal home-internet speeds.
- An app as heavy as Discord (e.g., bundling Chromium via Electron, or a bloated UI).
- Painful hosting: anything that makes moving from the home PC to a VPS a project
  of its own.
- "Ghost" users shown in a voice channel after their app crashed.

## Constraints

- All users on Windows 10/11 → the desktop shell targets Windows only (WebView2).
- Server initially runs on the user's home Windows PC (~400 Mbps up / 800 Mbps
  down); later on a Linux VPS.
- Working language for code, names and commits: English.
- **UI language: Portuguese (pt-BR) only, no i18n framework in v1** (user
  decision). UI strings live in the components or a single constants module;
  code, identifiers, logs and commits stay in English.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | Peer-to-peer WebRTC mesh, server does signaling only | Simplest server, but a sharer uploads one copy per viewer and CGNAT peers still need a TURN relay — fragile exactly where success is judged. |
| **B** | **Rust backend (accounts, channels, chat) + LiveKit SFU for media** | Battle-tested media path (reconnection, adaptive quality, multiple screen shares, React SDK). Cost: two processes; media server is not our code (Go). |
| C | Own SFU in Rust (`str0m` / `webrtc-rs`) | All-Rust single binary, full control, but weeks of work on congestion control/reconnection — the riskiest part becomes our code. |

Native TeamSpeak-style audio (own UDP protocol in Rust) was ruled out: screen share
would require building capture + hardware video encoding from scratch.

**Chosen: B** (user's decision). The media server sits behind a narrow interface
(token issuance, room naming, participant queries) so C remains a possible later
swap without changing the frontend's call UX.

**Backend language: Rust** (Claude's call; user asked for whichever gives the best
result). Reasons:
- One systems language for the whole native side: Tauri's shell (push-to-talk
  hooks, tray, notifications) is Rust anyway, so the team only maintains Rust +
  TypeScript, not Rust + Go + TypeScript.
- Strong compile-time guarantees and low, predictable memory use for an always-on
  server that should survive months on a home PC.
- LiveKit's official Rust server SDK (`livekit-api`) covers token issuance, webhook
  verification and RoomService calls.
- The API's consumer is the React app (TypeScript), so Rust does **not** by itself
  give shared types with the client. **Decided (user): generate TypeScript types
  from the Rust API/WS message types with `ts-rs`**, so an API change breaks the
  frontend build instead of production. Generated files are committed and a check
  fails CI/build if they are stale.

## Decided architecture

```
┌────────────── Windows PC (each friend) ──────────────┐
│ Tauri app (WebView2, origin http://tauri.localhost)   │
│   React UI ── HTTPS/WSS ──► backend                    │
│            └─ WebRTC (livekit-client) ──► LiveKit SFU │
│   Rust shell: push-to-talk hooks, tray,                │
│               notifications, autostart                 │
└───────────────────────────────────────────────────────┘

┌──────────── Server host (home PC now, VPS later) ────┐
│ TLS front: `tailscale serve` (home) / Caddy (VPS)     │
│   ├─► Rust backend (127.0.0.1): auth, channels,       │
│   │     messages, uploads, presence, LiveKit tokens,  │
│   │     LiveKit webhook receiver                       │
│   │     + SQLite file + uploads folder + config file  │
│   └─► LiveKit signaling (127.0.0.1:7880)              │
│ LiveKit media: UDP/TCP directly on the host IP        │
│   (Tailscale 100.x at home), not through the proxy    │
└───────────────────────────────────────────────────────┘
```

### Desktop app
- **Tauri 2** shell, Windows only. **React + TypeScript** UI, kept lean (lightness
  depends on the UI as much as on dropping Electron).
- Default Tauri origin on Windows is `http://tauri.localhost` (`useHttpsScheme`
  defaults to `false`). `*.localhost` is a secure context in Chromium, so
  `getUserMedia`/`getDisplayMedia` are allowed without changing it.
- Native (Rust side of Tauri): push-to-talk hooks (see Voice), system tray,
  desktop notifications.
- Browser access (backend serving the React build) is **post-v1**. Keep Tauri calls
  behind a small module so a browser fallback can be added later.
- **Distribution & updates:** NSIS installer + Tauri updater. Update artifacts are
  signed with a Tauri updater key (mandatory; cannot be disabled). No paid
  Windows code signing in v1 — friends accept the SmartScreen warning on first
  install.
- **Updater host restriction:** the Tauri updater fetches a static `latest.json`
  and installers anonymously. It can send custom headers (e.g. `Authorization`),
  but that would mean shipping a GitHub token inside the app, which is not
  acceptable. Therefore releases must be on a **public** GitHub repository's
  Releases, or on another host that serves them without per-user auth (e.g. the
  backend itself, which then has to survive the VPS move).

### Visual identity (plan 3; user-approved 2026-11-08)
Chosen on the throwaway prototype `spikes/ui-prototype/` (identity "B", palette
"Noite"). Spike code is not reused, so this section is the source of truth.
- **Name:** **Nightjar** (user, 2026-11-09; "Pátio" was the provisional working name). The
  app identifier stays `dev.jpst.voiceapp`.
- **Status:** milestone 3b (screen share) merged on 2026-11-09.
  Name, logo and assets are original; the layout may feel familiar to Discord but
  must not copy its look.
- **Type:** Segoe UI Variable (`"Segoe UI Variable Text"` for body,
  `"Segoe UI Variable Display"` for headings; fallback `"Segoe UI"`). Ships with
  Windows 11; nothing is bundled. Headings weight 650, tracking −0.01em; body 400,
  14 px base.
- **Shapes:** radii 8 / 12 / 18 px (small controls / cards and menus / panels and
  dialogs); control-dock buttons, chips and on-video controls are pills (999 px);
  avatars are circles with initials.
- **Layout:** no server rail (one installation = one group). Floating panels on the
  background with a 10 px gap: left sidebar (~256 px: group name, voice channels with
  presence, own-user bar with mic/deafen/settings) and the stage (channel header,
  share grid with one focused share and a side rail, participant strip, control dock
  with Microfone / Áudio / Compartilhar or "Trocar o que estou compartilhando" /
  Sair da chamada). Settings and the share dialog are modal dialogs; admin is a page
  in the stage area.
- **Color tokens (palette "Noite"):**

  | Token | Value | Use |
  |---|---|---|
  | `--bg` | `#0f0e13` | window background |
  | `--panel` | `#16151c` | sidebar, cards, dialogs |
  | `--raised` | `#1f1d27` | buttons, popovers, selected rows |
  | `--hover` | `#282532` | hover |
  | `--line` | `#312d3c` | borders |
  | `--text` | `#ece9f3` | primary text |
  | `--muted` | `#a9a4b8` | secondary text |
  | `--faint` | `#89849c` | tertiary text (labels, scales) |
  | `--accent` | `#a184ff` | primary buttons, selection, focus ring |
  | `--accent-ink` | `#140b30` | text on `--accent` |
  | `--speak` | `#4fe08a` | speaking halo, mic meter above the gate |
  | `--ok` | = `--speak` | connection good, "Em <canal>" |
  | `--live` | `#ff8a3d` | sharing / "ao vivo" marks |
  | `--danger` | `#f0495c` | mute icon, destructive actions, errors |
  | `--danger-ink` | `#2a050b` | text on `--danger` |

- **Color rules:**
  - The speaking color (`--speak`) is never the accent or the danger red: speaking
    must not look like a button or a mute.
  - "Ao vivo"/sharing (`--live`, orange) is always distinct from danger (red).
  - Text contrast at least WCAG AA (4.5:1) on `--bg`, `--panel` and `--raised`.
    Measured for Noite: text 16.0 / 15.1 / 13.9, muted 8.0 / 7.5 / 6.9, faint 5.3 /
    5.0 / 4.6; accent-ink on accent 6.5; danger text on raised 4.6; danger-ink on
    danger 5.2. Speaking halo on bg 11.3 (graphic, ≥ 3:1).
  - Never rely on color alone: mute has an icon, sharing has a screen icon, speaking
    has the halo shape, disabled options carry a reason in text.
  - Avatar colors: a fixed set with white initials at ≥ 4.5:1, kept away from the
    accent and speak hues (Claude's call; the prototype's purple avatar sits too
    close to the violet accent).

### Backend (Rust)
- Single binary + one config file + SQLite database + uploads directory, listening
  on `127.0.0.1` only; TLS is done by the front proxy. Moving hosts = copy these,
  swap the proxy, and change the server address in the app's settings.
- REST for actions (login, channels, history, uploads); one WebSocket per client
  for real-time events (new messages, presence, who is in which voice channel,
  who is sharing).
- **API version handshake:** the first WebSocket message from the client carries
  its API version; the server replies with its supported range. On mismatch the
  client shows "update required" (or "server is outdated") instead of failing in
  odd ways. Needed because clients auto-update independently of the server.
- Issues short-lived LiveKit access tokens; one LiveKit room per voice channel.
- Server-side link-preview fetching (so clients don't leak IPs to arbitrary sites).

### Group model
- **One server installation = one group.** No multi-group support in v1.
- Channels: several text channels and several voice channels, created by an admin.
- Accounts: username + password; joining requires an **invite link/code** generated
  by an admin. The first user created becomes admin.
- **User management (plan 3, milestone a; user decisions 2026-11-08):**
  - **Remove = disable, never delete** (`invites.created_by` has no `ON DELETE` and
    foreign keys are on; plan 4 messages/uploads will reference authors). Migration
    adds `users.disabled_at INTEGER NULL` (schema change approved in this form).
  - **Disable** (admin, `POST /api/users/{id}/disable`): sets `disabled_at`, deletes
    the user's sessions, refuses login, refuses voice tokens, and calls LiveKit
    `RemoveParticipant` in any room the user is in (an already-issued token stays
    valid until it expires). Claude's call: the user's open WebSockets are closed with
    `4001` (unauthorized). The username stays reserved.
  - **An admin can never be disabled** (backend rule; covers disabling yourself and a
    future with several admins).
  - **Enable** (admin, `POST /api/users/{id}/enable`): clears `disabled_at` and
    broadcasts the existing `user_joined` event with the user.
  - **Event `user_disabled { user_id }`** over the WebSocket; clients drop the user
    from the visible lists and from voice presence.
  - **`User` gets `disabled: bool`**, present in `hello_ok.users` and
    `GET /api/users` (disabled users included); clients filter for display, so plan 4
    keeps the same API shape for authors of old messages. The admin page reads the
    same list (no separate route).
  - **Own password change** in the app (`POST /api/me/password` with current + new).
    Claude's call: it deletes the user's other sessions and keeps the current one.
  - **Forgotten password:** backend command `--reset-password <username>`, run on the
    host while the server is up. It runs in a `BEGIN IMMEDIATE` transaction, deletes
    the user's sessions and prints a generated temporary password (Claude's call: no
    console-password prompt, which would need a new dependency); the user changes it
    in the app.
  - Claude's call: login of a disabled account answers `403 {"code":
    "account_disabled"}` only after the password verified (wrong password still gets
    the normal error), and the app shows "Conta desativada. Fale com quem administra
    o servidor."
  - Claude's call: the API version stays 1 (no client has been released yet).

### Voice (must be excellent from v1)
Real-use input (spike, 2026-11-08): voice works, but the mic was too sensitive —
keyboard, background noise and the fan came through. The gate below is therefore in
milestone (a), not a follow-up.
- **Open mic** with **Opus DTX** (livekit-client default for mono; voice is published
  mono), WebRTC echo cancellation, noise suppression and auto gain on by default.
- **Input sensitivity (noise gate) — milestone (a):** a local level gate in front of
  the published track; below the threshold the track carries silence (so DTX saves
  bandwidth), with attack/hold/release so word starts and ends are not clipped.
  - **Automatic mode (default):** the threshold follows the measured background noise
    floor plus a margin.
  - **Manual mode:** a threshold slider.
  - Both modes show a live **level meter** with the threshold marker; the bar turns
    `--speak` when the voice passes.
  - The gate is implemented in the app (Web Audio); it is not done by muting the
    LiveKit track (mute/unmute signaling per word is not acceptable).
- **Mic input gain — milestone (a):** slider (0–200 %). Auto gain control fights a
  manual gain, so when the user changes the gain the app offers to turn AGC off (the
  prototype shows it off with the reason).
- **Per-participant volume — milestone (a):** 0–200 %, local only (others are not
  affected), remembered per user id on this device. Above 100 % needs Web Audio gain
  (livekit-client `setVolume` > 1 requires `webAudioMix`).
- **Share-audio volume per participant — milestone (b):** separate from the voice
  volume, on the `ScreenShareAudio` track, same 0–200 % range; in the participant's
  volume popover and on the focused share.
- **Better noise suppression (RNNoise, WASM in an AudioWorklet) — milestone (c),
  evaluated:** a setting "Supressão de ruído: padrão / forte"; CPU measured. It is a
  **new dependency and needs the user's approval** before it is added. Until then
  the setting shows "forte" as coming in a later version.
- **Push-to-talk — milestone (c):** opt-in in settings, with a user-chosen key. Needs
  press *and* release events, so it uses Windows low-level keyboard/mouse hooks on the
  Rust side; keyboard keys and mouse side buttons both bindable.
- **Speaking indicator** (halo ring in `--speak` on the avatar), **self mute/deafen**.
  Claude's call: deafen also mutes the mic; undeafen restores the previous mic state.
- **Input/output device selection.**

### Voice presence (source of truth)
- **LiveKit is the source of truth** for who is in each voice channel, not the
  client. The backend consumes LiveKit webhooks (`participant_joined`,
  `participant_left`, `participant_connection_aborted`, `track_published`,
  `track_unpublished`, `room_finished`) and pushes changes to clients over the
  WebSocket.
- LiveKit documents webhook delivery as retried but **not guaranteed**, so the
  backend also **reconciles** with RoomService `ListParticipants` on startup and
  periodically (e.g. every 30 s while a room is active). This prevents ghost users
  when an app crashes or a webhook is lost.
- **Accepted limitation (user, 2026-11-08):** LiveKit sends no webhook for mute, so
  mute/deafen state is visible only to people in the same call (read from the LiveKit
  room). People outside the call see who is in each channel and who is sharing, not
  who is muted.

### Screen share
- Share a whole screen or a single window via WebView2 `getDisplayMedia`.
- **At most one share per person** (user, 2026-11-08). While sharing, the share
  button becomes **"Trocar o que estou compartilhando"**: it stops the current share
  and opens the share dialog again.
- **Share dialog** (own dialog before the system picker, verified in the spike):
  - **Fps: 30 or 60**, chosen only when a share starts. **Changing 30↔60 during an
    active share: out of v1** (user decision, 2026-11-07: switching via
    `applyConstraints` + `setParameters` worked, but quality was visibly worse than
    choosing before starting).
  - **Initial default from server config** (`ShareSettings.default_fps`); after the
    first share the app **remembers each user's last choice** (stored locally, keyed by
    user id; not synced).
  - **Server ceiling** (`max_fps`, `max_height`, bitrate per fps). Options above it
    are shown **disabled with the reason** ("o servidor permite até 30 fps"); a
    remembered choice above a lowered ceiling falls back to the highest allowed
    option. Enforced by the app only (user decision; LiveKit has no per-track publish
    cap, so a server-side cap is out of scope). Default and ceiling arrive in
    `hello_ok.share` on connect.
  - **Content:** "Texto e detalhes" (`contentHint = 'detail'`, default) or
    "Movimento" (`'motion'`).
  - **Codec:** shows the user's current codec setting; changing it here saves the
    setting (same value as in Configurações → Compartilhamento).
  - **Incluir áudio** (see Share audio).
- **Codec and encoding (spike decision, user 2026-11-08):** v1 uses **software
  encoding** (the AMD MF H.264 hardware encoder on the host's RX 9070 XT stalls
  silently and Chromium does not fall back). The codec is a **user setting: default
  AV1 (libaom), alternative H.264 (OpenH264)**; a user who never chose gets the server
  default (`ShareSettings.codec`). Shares publish with **backup codec on**
  (livekit-client `backupCodec` default), so a viewer that cannot decode AV1 still
  gets video. Bitrate comes from `bitrate_kbps_30` / `bitrate_kbps_60`, resolution is
  capped at `max_height`.
- **Encoder stall watchdog:** a stall is **the source still producing frames while
  the encoder is not**: over the check window, the capture's `media-source` stats
  `frames` keeps increasing but the sender's `outbound-rtp` `framesEncoded` does not,
  **with at least one subscriber** (dynacast pauses encoding when nobody watches).
  A still window or static screen produces no capture frames (the same reason
  `freezeCount` misleads, plan 1 results, "Task 6"), so `framesEncoded` standing still
  with the source also still is **not** a stall. On a stall the app republishes the
  share with the other codec (AV1 ↔ H.264) and tells the sharer in pt-BR; if that also
  stalls, the share stops with an explanation. Window, threshold and wording are for
  the plan, with tests. Reason: on the host the hardware encoder stalled silently; on
  the friend's RX 9060 XT an encoder stalled after use too.
- **Share audio:**
  - Window shares request **`windowAudio: 'window'`** (only that window's sound;
    verified in WebView2 157, solo test). WASAPI process loopback is the fallback
    only if this fails in some case (new dependency; not in v1 unless needed).
  - **Full-screen shares carry the whole PC mix** (minus our app); the dialog says so:
    "Tela inteira manda todo o som do PC. Para mandar só o som do jogo, compartilhe a
    janela dele."
  - `restrictOwnAudio: true` always (verified: the call voices do not echo back).
  - The picker's own audio option is **off by default**: when "Incluir áudio" is
    checked the dialog shows "No seletor do Windows que vai abrir, ligue também a
    opção de áudio. Ela vem desligada."; if `getDisplayMedia` returns no audio track
    while the box was checked, the app explains it in pt-BR and offers to restart the
    share.
  - Share audio is published **raw**: echo cancellation, noise suppression and AGC
    off, `channelCount: 2`, `AudioPresets.musicHighQualityStereo`, `forceStereo`,
    DTX and RED off (spike E6: sounded better than the defaults). Voice keeps
    processing + DTX.
- **Watching (milestone b).** Viewers opt in per share by clicking "assistir";
  nothing is subscribed automatically, including in the grid. The call view shows
  watched shares in a grid; clicking one focuses it (large, others small); any
  watched share can go element-fullscreen (verified in WebView2: covers the whole
  monitor including the taskbar). The player letterboxes (`object-fit: contain`) and
  follows size changes mid-share (a window share's frame size follows the window).
- **"Destacar" = video Picture-in-Picture** (`HTMLVideoElement.requestPictureInPicture`,
  verified in `spikes/popout/`, 2026-11-08: always on top over a borderless game, keeps
  playing with the main window minimized or hidden; needs a user click). The browser's
  native PiP window shows the share's `<video>` (same track, no second LiveKit
  connection), with only the browser's own controls; share volume stays in the app.
  Size is capped by Chromium (max ~1980×1114 on a 2560-wide monitor); full monitor is
  the "Tela cheia" button. One PiP per page: detaching another share replaces it.
  Amended 2026-11-09 (user, after M1): Document PiP replaced — in the product's
  WebView2 it opened as a normal window (not on top), and the user prefers the native
  video PiP's look. Rejected: Document PiP (see above), window.open / Tauri popups (not
  on top of games), a second LiveKit connection (same identity would kick the main one).
- **Minimized / hidden window stops video downloads.** In Tauri's WebView2 the page
  keeps `visibilityState = visible` when the window is minimized or hidden (spike
  finding), so livekit-client's `adaptiveStream` does not pause anything. The app
  listens to Tauri window events and, on minimize/hide, unsubscribes the watched
  share *video* tracks (`setSubscribed(false)`, not just pausing the element); on
  restore it resubscribes them. Exception: the share shown in the video PiP window
  stays subscribed. Share audio and voice stay subscribed (user, 2026-11-08).
- **Diagnostics panel with "copiar estatísticas" (milestone b):** the fields of
  plan 1 results, "Diagnostics panel fields" (sender and viewer `outbound-rtp` /
  `inbound-rtp` / `remote-inbound-rtp` counters, `encoderImplementation`,
  `decoderImplementation`, `qualityLimitation*`, keyframes, PLI/FIR/NACK, loss,
  jitter, freezes), plus share-audio `packetsLost` / `concealedSamples` and the share
  log lines (share request, captured settings, audio settings, published). One click
  copies everything as text, so problems in real use are reported with numbers. It is
  how the plan 1 "observe in real use" items get checked.

### Chat
- Plain text messages with link auto-detection and previews.
- Image paste/drag-and-drop upload with inline display.
- Persistent history with scroll-back.
- **Edit and delete own message** (user decision). Edits show an "(edited)" mark;
  deletes remove the content for everyone (Claude's call: hard delete of text and
  attached upload, no "message deleted" placeholder). Both propagate live over the
  WebSocket.
- **Unread indicators** (user decision): per user, per text channel, the server
  stores the last-read message; channels with newer messages are highlighted, and
  read state syncs across the user's devices.
- **Mentions** (user decision): `@username` and `@todos` (whole group).
  - A mention highlights the message for the mentioned user(s) and adds a
    mention count to the channel's unread indicator.
  - Desktop notifications fire for mentions; **a muted channel never notifies**,
    including `@todos` and direct `@username` mentions.
  - Claude's call: in a muted channel, unread state is still tracked but shown
    dimmed, without a count.
  - Claude's call: any member can use `@todos` in v1 (small trusted group).

### Client behavior (plan 3)
- **Readable connection errors (pt-BR).** A failed request shows up as the browser's
  generic `Failed to fetch` for server down, Tailscale off and host PC off alike
  (spike F5). The app says: "Não foi possível falar com o servidor. Confira se o
  Tailscale está ligado e conectado." Where it can tell cases apart (e.g. the name
  does not resolve vs. the host answers but the server does not), it says so.
- **WebSocket close codes** (`backend/src/ws/mod.rs`): `4000` version mismatch →
  "update required" / "server is outdated" screen; `4001` unauthorized → back to
  login; `4002` bad hello → bug, logged; `4003` resync → reconnect and rebuild state
  from `hello_ok`. Any other drop → reconnect with backoff, state rebuilt from
  `hello_ok`.
- **Event rules inherited from plan 2** ("Not in this plan"):
  - Voice events (`voice_joined`, `voice_left`, `screen_share_started`,
    `screen_share_stopped`) for an unknown `channel_id` are ignored.
  - `channel_updated` for an unknown channel id is ignored, **not upserted** (a
    concurrent rename and delete can arrive as `channel_deleted` → `channel_updated`).
  - `user_joined` upserts by user id (it also announces a re-enabled user);
    `user_disabled` removes the user from visible lists and presence.
- Voice tokens are short-lived (`token_ttl_secs`); the app fetches a fresh token for
  every (re)connect to LiveKit.

### Security
- **Passwords** hashed with Argon2id.
- **Login rate limiting** per account and per source IP.
- **Uploads:** max size limit (config, e.g. 25 MB), content-type validated by
  sniffing the file bytes (not trusting the extension/MIME header), only an
  allow-list of image types inline-rendered; files stored under random names.
- **Link previews protected against SSRF:** resolve the hostname first and refuse
  private, loopback, link-local and the Tailscale CGNAT range `100.64.0.0/10`
  (IPv4 and IPv6 equivalents), re-check after every redirect, cap response size
  and timeout, only fetch `http`/`https`.
- **LiveKit tokens** are issued only for voice channels the user is allowed to
  join (never to a disabled user), with a short TTL, the user's id as identity, and
  publish permissions limited to mic + screen share.
- LiveKit webhooks are accepted only with a valid signature (verified with the
  LiveKit API key/secret).

## Hosting

### Home PC (now)
- Friends connect via **Tailscale** (user approved for the testing phase).
- **Plan capacity:** Tailscale's free Personal plan allows **up to 6 users** with
  unlimited user devices (pricing page, checked 2026-11-07). The testing phase
  (max 3 people) and the occasional 4–5 later both fit.
- **Fallback if the group outgrows the plan: node sharing.** The user shares only
  the server machine with each friend's own Tailscale account. Per Tailscale's
  docs: the recipient sees only that machine (quarantined by default — it can
  receive connections but not start them), sharing is available on all plans,
  and the recipient must accept from a tailnet where they are Owner/Admin (i.e.
  their own free account). Whether shared recipients count toward the user limit
  is **not documented** — confirm before relying on it.
- **Onboarding a friend (testing phase):**
  1. Install Tailscale for Windows and sign in.
  2. Either accept the invite to join the user's tailnet (default), or — under
     node sharing — accept the shared-machine invite link from their own account.
  3. Confirm the server's MagicDNS name resolves (e.g. open
     `https://<server>.<tailnet>.ts.net` in a browser).
  4. Install the app (NSIS installer from the public GitHub Releases; accept the
     SmartScreen warning on first install).
  5. Open the app, enter the server address and the invite code from the admin,
     create username + password.
- **TLS:** LiveKit does not terminate TLS on its main signaling port; its docs
  require a load balancer/reverse proxy for that. Plan: `tailscale serve` provides
  HTTPS on the machine's MagicDNS name with Tailscale-provisioned certificates
  (HTTPS must be enabled in the tailnet) and proxies to `127.0.0.1` for both the
  backend and LiveKit signaling, run with `--bg` so it persists across reboots.
  Proposed layout: one HTTPS port per service (e.g. 443 → backend, 8443 →
  LiveKit 7880), avoiding path-prefix routing for LiveKit's `/rtc` endpoints.
  - Not documented by Tailscale and must be verified in the spike: WebSocket
    upgrade through `tailscale serve` (needed by both the backend WS and LiveKit
    signaling), and automatic certificate renewal.
  - TLS is not forced by the app origin (`http://tauri.localhost` can open plain
    `ws://`), and Tailscale already encrypts traffic; HTTPS is kept anyway so home
    and VPS configs are identical and browser access stays possible later.
- **LiveKit advertised IP:** set `rtc.use_external_ip: false` and
  `rtc.node_ip: <Tailscale 100.x IP of the host>`. `use_external_ip` takes
  precedence over `node_ip`, so it must be off; otherwise ICE candidates carry the
  LAN or public IP and media fails to connect over the tailnet.
- **Ports:** LiveKit media goes directly to the host (not through the proxy):
  `rtc.tcp_port` 7881/TCP (cannot be behind a proxy/TLS) and either the UDP range
  `port_range_start`–`port_range_end` (default 50000–60000) or a UDP mux via
  `rtc.udp_port` (e.g. 7882; then the range must not be set). Proposal: UDP mux
  on 7882 to keep the firewall rule small. Allow these inbound in **Windows
  Firewall** for the LiveKit executable, scoped to the Tailscale interface. No
  TURN needed inside the tailnet.
  - **First-run firewall prompt (found in the spike):** the first time LiveKit
    listens, Windows' "allow access" prompt creates broad rules named after the
    executable (all ports, any interface, Private + Public profiles). Setup must
    create the scoped rules itself **and remove any other rule for the LiveKit
    executable**, then list the remaining rules to confirm only the scoped ones
    exist (spike: `spikes/media-path/livekit/firewall.ps1`).
  - **Bind LiveKit to the tailnet only:** `bind_addresses: [127.0.0.1]` (main
    port 7880 only behind the proxy) and `rtc.ips.includes: [100.64.0.0/10,
    fd7a:115c:a1e0::/48]` (UDP mux and ICE candidates only on Tailscale
    addresses; otherwise LiveKit also listens on and advertises LAN and public
    IPv6 addresses). `rtc.tcp_port` always binds all addresses (not
    configurable in LiveKit 1.13), so for 7881 the firewall rule is the only
    restriction.
- LiveKit runs as the native Windows binary (`livekit_<ver>_windows_amd64.zip` is
  published with releases; v1.13.11 at time of writing).

### VPS (later)
- Same binaries/files; **Caddy** replaces `tailscale serve` (automatic Let's
  Encrypt on a domain); `rtc.use_external_ip: true` (or `node_ip` = public IP);
  open the same UDP/TCP ports in the VPS firewall; consider LiveKit's TURN/TLS on
  443 for friends on restrictive networks.

### Operations
- **SQLite backup:** periodic online backup (SQLite backup API / `VACUUM INTO`) to
  a timestamped file, with retention (e.g. keep 14 daily copies); uploads folder
  included in the backup routine.
- **Home PC:** backend and LiveKit must start on boot and restart on failure.
  Neither binary registers itself as a Windows service, so a mechanism is needed
  (**open decision, user to choose** — new tool or dependency):

  | Option | Pros | Cons |
  |---|---|---|
  | **WinSW** (service wrapper, XML config) | Wraps both binaries the same way; restart policy, log files and rotation built in; no code changes | New external tool; the stable 2.x line needs .NET Framework 4.x (preinstalled on Windows 10/11); 3.x has been in pre-release for a long time |
  | **NSSM** | Tiny, no runtime dependency, one command per service, restart on exit | Effectively unmaintained (last release years ago); some antivirus tools flag it; configuration lives in the registry, not a file |
  | **`windows-service` crate** (backend is a native service and supervises LiveKit as a child process) | No external tool; proper start/stop/shutdown handling; one service to manage | New Rust dependency; we write the supervision/restart logic for LiveKit ourselves; Windows-only code path in the backend |
  | **Task Scheduler** ("at startup", run whether logged on or not) | Built into Windows, nothing to install | Not a real service: limited restart-on-failure (retry count/interval), weaker stop/shutdown handling, no log handling |

  The PC's power plan must not sleep/hibernate while hosting.

## Plan 3 milestones (user decisions 2026-11-08)
One spec for the whole app; plans 3a/3b/3c are written one after the other, each
when the previous one closes.

| Milestone | Delivers |
|---|---|
| **(a) App + voice** | Tauri 2 + React app shell with the visual identity; login, register with invite, server address; readable connection errors; WebSocket client with the event rules above; voice channel list with presence; join/leave; open mic + DTX; **noise gate (automatic + manual with meter)**; mic gain; per-participant volume 0–200 %; mute/deafen; device selection; user management (backend + admin page: channels, invites, users, disabled) and own password change |
| **(b) Screen share** | Share dialog (fps with default/ceiling/remembered choice, content hint, codec setting, audio hint and full-screen warning); one share per person with "trocar"; AV1/H.264 software encoding with backup codec; encoder watchdog; raw share audio with `windowAudio`; watching grid with focus, fullscreen and video PiP "destacar"; unsubscribe on minimize/hide; share-audio volume; diagnostics panel with "copiar estatísticas" |
| **(c) Extras** | RNNoise "forte" (new dependency, user approval first), push-to-talk hooks, system tray |

**Mandatory checks:**
- **End of milestone (a):** idle RAM measured on a **release** build (logged in,
  not in a call; app process + all its `msedgewebview2.exe` children, private
  working set via CIM) against the < 150 MB target — not deferred to plan 5.
- **Milestone (b):** two people sharing at the same time (one screen each, AV1
  1080p), a third PC watching both: viewer CPU % and RAM, plus `decoderImplementation`
  for each share (hardware vs software AV1 decode).

**Test-driven (at least):** the automatic noise gate (threshold tracking, hold and
release); share fps ceiling fallback and remembered choice; WebSocket event handling
(unknown channel ids ignored, `channel_updated` not upserted, `user_joined` /
`user_disabled`); the encoder stall watchdog (including: a still window — source
frames and `framesEncoded` both flat — does not trigger it; no subscriber does not
trigger it); the backend user-management rules
(disable/enable, admin cannot be disabled, reset-password transaction).

## Known risks (validate early)
1. **The full media path on the real stack** — first milestone is a throwaway
   spike, with two machines in a call and one sharing. **Closed 2026-11-08**
   (results and the "observe in real use" items: plan 1 results, "Task 6"; the game
   measurement was not run). Checklist as it stood:
   - [ ] Native LiveKit Windows binary running (manually started in the spike;
         the service mechanism is an open decision).
   - [ ] `tailscale serve` HTTPS on the MagicDNS name proxying to backend and
         LiveKit signaling.
   - [ ] **WebSocket upgrade works through `tailscale serve`** (backend WS and
         LiveKit signaling both).
   - [ ] **Tailscale certificate auto-renewal.** Certificates are Let's Encrypt,
         90-day expiry; Tailscale's docs do not state how `serve` renews, and
         community reports say renewal happens on use in the weeks before expiry.
         A short spike cannot observe a real renewal, so: confirm the mechanism,
         record the current expiry date, and add a check (backend or scheduled
         task) that warns when the certificate expires in < 14 days.
   - [ ] `rtc.node_ip` = Tailscale 100.x with `use_external_ip: false`; ICE
         candidates use the 100.x address; Windows Firewall rules for 7881/TCP and
         the UDP mux port.
   - [ ] Tauri/WebView2 `getDisplayMedia`: screen and window picker, permissions,
         app share dialog shown before the picker.
   - [ ] H.264 negotiated and GPU encoder actually used; `contentHint` applied.
   - [ ] System audio on whole-screen share and whether `restrictOwnAudio`
         removes the other participants' voices inside WebView2.
   - [ ] **30 vs 60 fps with a game running:** on the sharer's PC measure CPU, GPU
         and encoder load and the game's own frame rate; on the viewer measure
         received fps, freezes and quality (WebRTC `getStats`: framesPerSecond,
         freezeCount, qualityLimitationReason).
   - [x] **Mid-share 30↔60 switch** via `applyConstraints` + `setParameters`
         without renegotiation: works, but quality is worse than choosing before
         the share → kept out of v1 (user decision).
2. **Push-to-talk while a game is focused** (games running elevated or with
   anti-cheat may block low-level hooks). Lower priority since PTT is opt-in.
3. **Reaching the lightness targets** with WebView2's process overhead.
4. **Friends reaching the host only through a Tailscale DERP relay** (found in the
   spike, 2026-11-07: the first friend connected "via DERP(sao)" before a direct
   path formed; the host's router has no UPnP/port mapping). DERP relays are
   shared and bandwidth-limited, so high-rate screen share (1080p60, ~8 Mbps) may
   degrade for a relayed viewer or sharer. Mitigations to evaluate: UPnP or a
   forwarded UDP 41641 on the host's router; check `tailscale ping`/`status`
   (direct vs relay) when diagnosing a bad share; lower bitrate/30 fps for
   relayed peers; on a VPS this goes away (public IP).
5. **Software AV1 encoding cost while gaming** (not measured in the spike): may cost
   game fps or fall behind (`qualityLimitationReason = cpu`). Mitigations: the H.264
   codec setting, the encoder watchdog, and the diagnostics panel to measure in real
   use.

## Open decisions (user to decide)
- How the backend and LiveKit run as services on the home PC (see Operations).

## Left to the builder
- Exact crates/libraries (web framework, DB access layer, React state management),
  project layout, API shapes and DB schema.
- UI details within the Visual identity section; `spikes/ui-prototype/` shows the
  screens (login/invite, call, share dialog, voice settings, admin) as a reference,
  not as code to reuse.
- Task order inside each plan. The plan order (roadmap) and the plan 3 milestones
  are decided; the media-path spike (risk 1) came first.
