# Voice & Screen-Share App for a Friend Group — Design

Date: 2026-11-07
Status: approved 2026-11-07 (builder check done; review rounds 1–3 incorporated);
amended 2026-11-08 for plan 3 (user-approved: spike results, voice/volume additions,
user management, watching/detach, visual identity, plan 3 milestones);
amended for plan 3d (user decisions 2026-11-10: redesign — palette "Crepúsculo", title
font, logo "Poleiro" and icons, tray icon states, screen structure — "Testar microfone",
and the structure of the chat, including a chat in every voice room); amended
2026-11-11 (user decisions during plan 3d: flat dock items, the `--screen` and `--danger-hover` tokens, the
connection mark on the left of the call header); amended 2026-11-11 for plan 4 (user decisions: the chat's
history, schema, API, unread state, permissions, images, mentions and link previews, the stages 4.0–4e, the
WebSocket session check and per-server storage; see "Plan 4 (chat)"); amended 2026-11-12 (user decisions: call
sounds; see "Call sounds" under Voice); amended 2026-11-13 (user decision after M1: a choice of sound type,
"Madeira" or "Poleiro"; see "Call sounds"); amended 2026-11-13 for plan 5a (user decisions: the updater, a
public releases-only repository, updating at launch; see "Updater" under Desktop app; builder check done,
approved by the user the same day); amended 2026-11-13 (user decisions: online presence — four statuses with
automatic away, stored on the server, a right-hand people column, the amber `--away` exception; see "Online
presence" under Voice; builder check done); amended 2026-11-13 (user decision after the 960 px check: below
1096 px the people column opens over the stage instead of beside it; see "Online presence"); amended 2026-11-13
for 0.2.2 (user decisions: profiles with display name and photo, the server's name and icon, share viewers with
sounds; see "Profiles, server identity and share viewers" under Voice); amended 2026-11-13 (user decision: the
call band only on my room's chat, the call row "C2" in the own-user bar; see "Chat structure" and
`docs/superpowers/specs/2026-11-13-call-row-design.md`)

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
3. Text channels with messages, links (with preview) and pasted/dragged images; every
   voice room also has its own chat (user, 2026-11-10; see Chat).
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
- Native (Rust side of Tauri): push-to-talk hooks (see Voice), system tray (its icon
  shows three states, see Visual identity), desktop notifications.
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
  backend itself, which then has to survive the VPS move). **Decided 2026-11-13:** a public
  repository that holds only the releases; see "Updater" below.

### Visual identity (plan 3d; user-approved 2026-11-10)
Designed in a review session outside the repository (review page with prototypes in three
versions; the user chose direction "B", approved the whole design on 2026-11-10 and
answered the open points the same day). The review page and the prototypes stay outside
the repository; this section is the source of truth. `design/` in the repository holds
the logo SVGs, the generated icons and the scripts that generate them (user,
2026-11-10); Claude's call: also the font file the wordmark script reads, with its
licence, so the outlined name can be regenerated.
It replaces the identity approved on 2026-11-08 (identity "B", palette "Noite", chosen on
`spikes/ui-prototype/`), which shipped in milestones 3a–3c.
- **Name:** **Nightjar** (user, 2026-11-09; "Pátio" was the provisional working name). The
  app identifier stays `dev.jpst.voiceapp`.
- **Tone:** calm and nocturnal (user). Name, logo and assets are original; the layout may
  feel familiar to Discord but must not copy its look.
- **Logo: "Poleiro"** (user). The nightjar perched lengthwise on a branch, in silhouette
  against the moon.
  - One drawing per size range, never one drawing scaled down: 16 px; 20–40 px; 48 px;
    64 px and up.
  - **App icon:** `icon.ico` with 16, 20, 24, 32, 40, 48, 64 and 256 px, plus the PNGs
    Tauri expects (32, 128, 256, 512). It is the window, taskbar and installer icon.
  - **Tray icon, three states** (user): out of a call (dimmed drawing), in a call (green
    dot), microphone muted (red bar across). The state is shape as well as colour. The
    drawing carries its own dark background, so it works on dark and light taskbars with
    no theme detection. Sizes 16, 20, 24 and 32 px, each drawn for its size; the app
    shows the bitmap that matches the tray's pixel size at the display scale instead of
    scaling one bitmap. Claude's call: "muted" is the explicit mute (which deafen also
    sets); an idle push-to-talk key is "in a call". Tooltip and menu stay as built in
    milestone (c). How the bitmaps are loaded is for the plan; a new Cargo feature or
    crate needs the user's ok first.
  - **Wordmark:** "Nightjar" in the title font. In the SVG assets it is outlines, so no
    asset depends on an installed font.
  - **Where the logo shows in the app:** sidebar head (30 px tile beside the name),
    login (76 px tile above the name) and, large, only on the out-of-call screen.
- **Type:**
  - Body: Segoe UI Variable (`"Segoe UI Variable Text"`, fallback `"Segoe UI"`), 400,
    14 px base. Ships with Windows 11.
  - **Titles (`h1`, `h2`) and the app name: Bricolage Grotesque**, weight 600, tracking
    −0.02em, fallback `"Segoe UI Variable Display"`. Section titles inside dialogs (`h3`)
    and labels stay in Segoe.
  - **The font is bundled with the app** (approved as a dependency by the user,
    2026-11-10, SIL Open Font License 1.1) under four conditions: only the weight in use
    (600), Latin subset, one `woff2` file, and the plan measures how much the installer
    grows — above 200 KB the number goes to the user before anything ships. The licence
    text ships next to the font file. Claude's call: the optical-size axis is kept if the
    file stays within that budget (the approved prototypes rendered titles with automatic
    optical size); otherwise a fixed cut is used and the difference is shown to the user.
    The plan checks the licence header for a Reserved Font Name before subsetting.
  - **Text scale:** six steps as tokens — 12, 13, 14, 16, 20, 28 px. Display sizes, title
    font only: 24 px (stage title), 36 px (out-of-call headline), 40 px (name on the
    login screen).
- **Shapes:** radii 8 / 12 / 18 px (small controls / cards and menus / panels and
  dialogs); dock buttons, chips and on-video controls are pills (999 px); avatars are
  circles with initials.
- **Lines:** controls (buttons, inputs, segmented controls) keep a 1 px inset line.
  Exception (user, 2026-11-11): the dock's items are flat, as in the review page, with
  no background or line of their own; the bar carries the line, and the hover
  background and the focus ring stay clearly visible. A second exception (user,
  2026-11-11): the window controls are flat too (see "Window frame"). Floating surfaces (dialogs, popovers, menus, the dock, the on-video bar, the login
  card) carry a line and a shadow. The sidebar keeps a faint hairline. Everything in the
  flow (stage, cards, rows, video frame, strips) has no border and separates by tone.
- **Motion:** short transitions (at most 200 ms) when dialogs, popovers and menus open,
  and the "canto" of whoever speaks (see Layout). All motion respects the Windows
  reduce-animations option (`prefers-reduced-motion`): transitions are off and the canto
  becomes a still double ring (user, 2026-11-10).
- **Color tokens (palette "Crepúsculo"):** indigo neutrals, warm moonlight text, pale
  gold accent. Speak, live and danger are unchanged from "Noite".

  | Token | Value | Use |
  |---|---|---|
  | `--bg` | `#0b0d18` | base background, input fields |
  | `--panel` | `#121526` | sidebar, cards, dialogs, dock |
  | `--raised` | `#1a1e33` | buttons, popovers, selected rows |
  | `--hover` | `#242944` | hover |
  | `--line` | `#2e3454` | lines |
  | `--text` | `#f1ecdf` | primary text |
  | `--muted` | `#adb0c6` | secondary text |
  | `--faint` | `#8a8eab` | tertiary text (labels, scales) |
  | `--accent` | `#f2d58a` | primary buttons, selection marks, focus ring, slider fill |
  | `--accent-ink` | `#2a1f04` | text on `--accent` |
  | `--speak` | `#4fe08a` | speaking ring and canto, mic meter above the gate |
  | `--ok` | = `--speak` | connection good, "Em <canal>" |
  | `--live` | `#ff8a3d` | sharing / "ao vivo" marks |
  | `--danger` | `#f0495c` | mute icon, destructive actions, errors |
  | `--danger-ink` | `#2a050b` | text on `--danger` |
  | `--sky` | `radial-gradient(110% 50% at 50% 116%, #3d2c5399 0%, transparent 70%), linear-gradient(180deg, #080a13 0%, #0b0d18 46%, #13142c 100%)` | window background |
  | `--star` | `#f1ecdf99` | star dots on the sky |
  | `--branch` | `#353c64` | the perch line |
  | `--screen` | `#05060a` | behind shared video and share thumbnails (user, 2026-11-11) |
  | `--danger-hover` | `#1d121d` | hover background of danger items, so danger text keeps 4.5:1 (user, 2026-11-11) |

  `color-scheme: dark` is declared on the root, so scrollbars and native controls draw
  dark.
- **Color rules:**
  - The speaking color (`--speak`) is never the accent or the danger red: speaking
    must not look like a button or a mute.
  - "Ao vivo"/sharing (`--live`, orange) is always distinct from danger (red).
  - **The accent is never a text color.** It sits 10.3 from `--text` (OKLab × 100), too
    close to read as different. It is for fills, marks, icons and the focus ring. The two
    places that used it as text (the admin tag, the first-account notice on the login
    screen) become `--text` on a neutral chip (Claude's call).
  - Colors that must not be confused stay at least 14.8 apart (OKLab × 100; the
    live × danger pair, already accepted, is the floor). Measured: speak × accent 17.4,
    speak × danger 38.3, live × danger 14.8, accent × live 17.0.
    **Exception decided by the user (2026-11-11):** the chat's link color `--chat-link` (`#7eb0ff`) is 9.8 from
    `--muted`, below this floor; it is accepted on the condition that a link is **always underlined**, so the
    underline, not the hue, tells it apart from gray text.
  - Text contrast at least WCAG AA (4.5:1) on `--bg`, `--panel` and `--raised`.
    Measured for Crepúsculo: text 16.4 / 15.3 / 13.9, muted 9.0 / 8.4 / 7.7, faint 6.0 /
    5.6 / 5.1; accent-ink on accent 11.3; danger text on raised 4.55; danger-ink on
    danger 5.2. Graphics (≥ 3:1): speaking ring on bg 11.4, live mark on panel 7.7, focus
    ring on bg 13.5.
  - Text that sits on the sky meets the same floors at the sky's lightest visible point
    (the bottom edge, about `#211c39`: faint ≈ 5.1, muted ≈ 7.6, computed by hand; the
    plan adds this point to the contrast script and records the measured values).
  - Never rely on color alone: mute has an icon, sharing has a screen icon, speaking
    has the ring shape, disabled options carry a reason in text (this includes the
    disabled share button: "Aguardando o servidor").
  - Avatar colors: a fixed set with white initials at ≥ 4.5:1, kept away from the accent
    and speak hues. The ochre of the old set sits on the gold accent's hue and is
    replaced by a violet (user, 2026-11-10); the value is chosen and measured in the plan.
- **Layout:** no server rail (one installation = one group). The window background is
  the sky. The left sidebar (~256 px) is a floating panel with a 10 px gap; the stage is
  not a panel and sits directly on the sky. Stars show on the login, the out-of-call
  screen and the call without a watched share. Settings and the share dialog are modal
  dialogs; administration is a page in the stage area. Window minimum stays 960 × 600.
  - **Sidebar:** logo tile and name at the top, with the administration button (its own
    icon, a shield, not the settings gear) for admins; the channel list with presence;
    the own-user bar with mic / deafen / settings.
  - **Own-user bar during a call: the call row ("C2"; user, 2026-11-13; design
    `docs/superpowers/specs/2026-11-13-call-row-design.md`).** While I am in a call, a row sits on top of
    the bar, on a slightly lighter background (`--raised` mixed into the bar's color, no border). On the left,
    stacked: the connection (the tone's dot and a short text, "Conectado", "Entrando...", "Reconectando...",
    "Sem conexão", the full text in the tooltip) and my room's name (muted, cut with "…"; a click goes back
    to the call, closing another chat or the admin page). On the right, icon buttons: share (the dock's
    states and menu), noise suppression (a menu with Desligada, Padrão and Forte, the same `noiseMode` as
    Settings, applied live) and leave (red, the same leave path). My row below is unchanged; its second line
    shows my status in a call too. Name, mic, audio and gear never move when a call starts or ends; nothing in
    the bar overflows (long names end in "…"). Out of a call the bar has no call row.
  - **Out of a call:** the stage answers "where is everyone". Headline and primary
    button point at the room with the most people; a tie goes by list order. Below, the
    other rooms with who is in each and an "Entrar" button; the logo, large, on the
    right. No "Fora de chamada" title: the header carries only the connection mark.
    - Two or more people: "<Número> pessoas em <sala>" (e.g. "Três pessoas em Sala
      principal") and "<nomes> estão conversando agora." One person: "Uma pessoa em
      <sala>" and "<nome> está lá agora."
    - Nobody in any room (user, 2026-11-10): "Ninguém em chamada agora"; the primary
      button enters the first room in the list.
    - No room at all: "Nenhuma sala ainda"; an admin gets "Criar sala", which opens the
      administration page; other members read that an admin has to create one.
    - Error, call-drop and notice banners keep showing at the top of the stage.
    - Claude's call: the room name follows "em" ("Entrar em <sala>", as the app already
      says), because the article cannot be derived from a user-chosen name; the
      prototype's "na Sala principal" was sample text. Numbers are written out up to six;
      from seven on, digits ("7 pessoas em <sala>").
  - **In a call, the perch:** people sit on a line (the branch), without cards: avatar
    (84 px), name, status ("falando", "você", "microfone desligado").
    - **Canto:** whoever speaks gets the ring plus two rings that travel outwards from
      the avatar; with reduced motion, a still double ring.
    - Mic off is a badge on the avatar as well as the text (audio off shows its own
      icon).
    - Clicking a person opens the volume popover, as before.
    - **Many people** (user, 2026-11-10): nobody shrinks, whatever the number. The gap
      between people tightens (40 → 18 px); when the line still does not fit, the people
      are split over as many branches as needed, each with its own line. The number of
      branches is the smallest that fits (people ÷ how many fit on one line at the 18 px
      gap, rounded up); the split is even, branches differ by at most one person and the
      fuller ones come first. At the minimum window, where four fit on a line: 5 → 3 + 2,
      6 → 3 + 3, 7 → 4 + 3, 8 → 4 + 4, 9 → 3 + 3 + 3.
    - **Above six people** (defined at the user's request, 2026-11-10) the same rule
      goes on: the layout has no cap and no "+N" summary. When the branches no longer
      fit the height of the stage, the perch scrolls vertically; the header and the dock
      stay in place, and the sidebar list keeps showing everyone in the room and who is
      speaking.
  - **Stage header in a call:** room name, "N na chamada" (or "N telas ao vivo"), and
    the connection mark: small and faint while the connection is good, body size in the
    state's color in any other state. The mark sits on the left of the header (user,
    2026-11-11): the stage's top right corner is reserved for the chat button (plan 4).
  - **Dock:** one pill bar — Microfone, Áudio, Compartilhar, a separator, Sair. While
    sharing, Compartilhar becomes **"Compartilhando"** with a menu: "Trocar o que
    compartilho", "Estatísticas", "Parar de compartilhar".
  - **Shares available, none watched** (user, 2026-11-10): the perch stays. A side rail
    shows as soon as anyone shares, with the thumbnail of my own share ("Sua tela") and
    one card per sharer ("ao vivo", "Assistir"). On the perch, whoever shares gets the
    "ao vivo" mark with the screen icon under the name.
  - **Watching:** the video takes the perch's place, the rail stays where it was and the
    people move to a compact strip under the video. On-video controls are one icon bar
    with tooltips (share volume, Destacar, Estatísticas, Tela cheia) with "Parar de
    assistir" set apart; the sharer's name and "ao vivo" sit in a chip on the video.
  - **Login:** logo, name and the line "Voz e tela para o seu grupo." above the card;
    "Entrar / Criar conta" as a segmented control, so the card has one primary button; a
    saved server address shows as one line with "Trocar"; fields use `--bg`.
  - **Settings:** menu items with icons; every group has a title (in Voz e áudio:
    Dispositivos, Apertar para falar, Sensibilidade do microfone, Tratamento do som,
    Testar microfone — see Voice); sliders and selects drawn with the tokens (Claude's
    call: the native elements, restyled); the gate meter is taller and its threshold
    carries the label "limite"; close is an icon in the corner.
  - **Notices:** banners use icons from the icon set instead of "!" and "i"; the
    update-required screen is styled like the login.
  - **Screens with no drawing** (administration, share dialog, volume popover,
    diagnostics, account, share settings) get the tokens, the title font and the new
    controls; their structure does not change (user, 2026-11-10).
  - Styling stays in `ui/shell.css`, class-based on the tokens; the login screen and the
    banners move from inline styles to classes.

#### Window frame (custom title bar; user-approved 2026-11-11)
The native Windows frame is removed and the app draws its own controls (the user's "option B",
2026-11-11: the white native bar over the dark app "looks like a website inside a browser"). Designed
in a brainstorming session with mockups (scratch files, not kept); this subsection is the source of
truth. Built after plan 4b merges (both touch `Shell.tsx`, `shell.css` and the top of the stage).
- **Goal:** the window reads as one object: the sky runs to every edge, there is no "bar", only the
  floating sidebar and the controls in the corner. Nothing in daily use gets worse than with the native
  frame, except the snap-layouts flyout (below).
- **Window:** `decorations: false` and `theme: "Dark"` on the "main" window; the shadow stays on (Tauri's
  default), which on Windows 11 gives the system's rounded corners and the resize handles outside the
  window (Tauri's own undecorated resizing). The OS title stays "Nightjar" (taskbar, Alt+Tab, the share
  window picker); the app draws no title text. Minimum size stays 960 × 600.
  - **Border:** the system draws a 1 px border around an undecorated window with a shadow, which Tauri
    documents as white. `theme: "Dark"` is tried first; if the border still reads light against the sky,
    the app sets it to `--line` (`#2e3454`) through `DWMWA_BORDER_COLOR`. The `windows-sys` feature
    `Win32_Graphics_Dwm` that this needs is approved by the user as that fallback (2026-11-11). A failed
    call (e.g. Windows 10) is logged and changes nothing.
- **Snap layouts are given up** (user, 2026-11-11, option A of three). Windows shows the flyout only to a
  window that answers `WM_NCHITTEST` with `HTMAXBUTTON`, and in Tauri the WebView2 child window gets that
  hit test; WebView2's own non-client regions exist only in its composition mode, which Tauri does not use.
  Rejected: a native overlay window over the maximize button (fragile: it must forward hover and clicks,
  follow the button, the display scale and the maximized state) and third-party plugins doing the same
  (new dependencies). What stays: Win+Z opens the layouts from the keyboard, dragging to the screen edges
  snaps (the drag is the system's move loop), double-click maximizes.
- **Layout (option C of three, user):** the sidebar floats from the top of the window (the shell's 10 px
  margin) and its head (logo and name) is a drag region. Over the stage column, a 32 px strip (the height
  of the native caption at 100 %) holds the controls at its right end and is otherwise a drag region; it
  has no background and no line, it is the sky. The stage moves down by the difference (22 px), so the
  stage header sits where it is today. On the login and update-required screens the strip spans the whole
  width and holds only the controls; the card stays centered.
  - The strip shows no logo, name or call state: the brand stays in the sidebar head (where "Where the
    logo shows" puts it) and the call state in the stage header and the own-user bar, so nothing repeats.
  - The stage's top-right chat button, the chat band and the chat panel stay below the strip, unchanged.
  - Drag regions use `data-tauri-drag-region` (Tauri's script: double-click toggles maximize, buttons
    inside keep working); the sidebar head uses the `"deep"` value so its logo and name drag too, while the
    admin button stays a button.
  - The strip exists only inside Tauri (like the tray); in a plain browser (`npm run dev`, headless shots)
    it is not rendered.
- **Controls (variant 2 of two, user):** Minimizar, Maximizar/Restaurar, Fechar, in the app's style.
  - Each control is drawn as a 36 × 26 px shape with the small radius (`--radius-sm`), 4 px apart, 3 px from
    the top and 6 px from the right edge. The hit areas are larger than the drawing: they fill the strip's
    32 px height, and the close button's reaches the window's right edge, so with the window maximized the
    screen's top-right corner hits Fechar.
  - Glyphs: 12 px, 1.5 px stroke with round caps, drawn for the app (dash; rounded square; two squares for
    Restaurar; X), in `icons.tsx`. The maximize glyph and label follow the real window state.
  - Flat, with no line of their own (the second exception in "Lines"). States:
    - minimize and maximize: normal no background, glyph `--muted`; hover `--hover` background, glyph
      `--text`; pressed `--raised` background, glyph `--text`.
    - close: normal as above; hover `--danger-hover` background, glyph `--danger` and a 1 px inset line in
      translucent `--danger`; pressed `--danger` fill, glyph `--text`.
  - Focus: the app's focus ring, on `:focus-visible` only. Motion: background and color change in 120 ms;
    none with reduced motion. No new color token; the accent shows only as the focus ring.
  - Contrast (graphics, ≥ 3:1; rows added to `design/tools/contrast.mjs`): glyph `--muted` on the sky's top
    color; `--danger` on `--danger-hover`; glyph `--text` on `--danger` (pressed close), computed by hand at
    about 3.06:1: it passes, by a small margin, and is accepted because the state lasts only the click
    (Claude's call; `--danger-ink`, 5.2:1, was the alternative).
  - Text (pt-BR): "Minimizar", "Maximizar" / "Restaurar", "Fechar", as `title` and `aria-label`; the group
    is labelled "Janela". The X says "Fechar" whatever it does, as the native X did.
- **Behaviour:** Fechar asks the window to close, which reaches the existing `CloseRequested` handler: it
  hides to the tray with `closeToTray` on and quits through the page (leave the call, then `quit_now`) with
  it off. Alt+F4 takes the same path. Tray, single instance, the watched-share unsubscription while
  minimized or hidden, full-screen share (the full-screen video covers the strip) and the detached share
  (the browser's picture-in-picture window) are unchanged.
- **Keyboard and screen readers:** Win+arrows, Win+Z and Alt+F4 stay with the system. If Alt+Space still
  opens the system menu on the undecorated window, the three controls stay out of the Tab order, like
  native caption buttons; if it does not, they join the Tab order at the end of the page. The plan checks
  this first. Screen readers reach them by their labels either way.
- **Permissions:** the main window's capability adds `core:window:allow-close`,
  `core:window:allow-toggle-maximize` and `core:window:allow-start-dragging` (reading the maximized state
  and the drag region's double-click are already in `core:default`). Tauri calls stay behind a small module
  (`lib/window-controls.ts`), as for the tray.
- **Checks:** the plan's first task opens the app with the new frame on the test stack and answers the
  border colour, Alt+Space and the resize handles before the rest is built (opening the app needs the
  user's ok for each run, see the project notes). Afterwards the user checks with the installer: drag and
  double-click on every screen; resize on all edges and corners; Win+arrows, Win+Z, Alt+Space, Alt+F4; the
  X with close-to-tray on and off; the restore glyph; 100 / 125 / 150 % scale and a second monitor; tray
  "Abrir" and a second launch; full-screen and detached share; the share picker listing "Nightjar".

#### Updater (plan 5a; user-approved 2026-11-13)
The app updates itself. **Why** (user, 2026-11-13): every new version means sending the new installer by hand
to the friend ("toda hora tenho que mandar o instalador novo para meu amigo"). It is the first stage of plan 5,
chosen by the user as the most useful one now. App and release tooling only: no backend change, no migration, no
server deploy.

**Goals.** After the first version with the updater, nobody receives an installer by hand again. A friend who
only ever opens the app ends up on the newest version without doing anything.

**Non-goals (this stage).** A "what changed" screen; beta or other channels; going back to an older version;
publishing from GitHub Actions; a paid Windows code-signing certificate; updating the server; opening the source
code (decided by the user the same day as its own later stage).

**Anti-goals.** An update that takes someone out of a call without their click. An app that does not start, or
starts late, because GitHub cannot be reached. An app that restarts by itself while it is open. A private key, a
password or a token in the repository or inside the app.

**Approaches considered: where the update files live.**

| # | Approach | Trade-off |
|---|---|---|
| 1 | **A public repository that holds only the releases** (installers, signatures, `latest.json`); the code stays in the private `jpst-dev/nightjar` | **Chosen (user).** Works from any network, does not depend on the home PC, survives a move to a VPS, and is also the link for a first install. The installer becomes public; the app does nothing without a server and an invite. |
| 2 | The backend serves the update from a new route | Nothing public and the server always offers the app version that matches it; but a backend change and a deploy, it only updates with Tailscale connected, and every future server would have to carry the installers. |
| 3 | Make the main repository public now | Rejected for this stage: the history has personal and network details to clean first. The user decided to open the code, as a stage of its own after this one. |

**Approaches considered: how the update reaches the person.**

| # | Approach | Trade-off |
|---|---|---|
| 1 | **At launch, like Discord**: the app checks, downloads and installs by itself before its first screen; while it is open, a notice with a button, and it never restarts by itself | **Chosen (user).** The installer is about 1.5 MB, so it takes seconds. The friends already know this behaviour. |
| 2 | Always ask, also at launch | More control, but a friend who ignores the notice stays behind. |
| 3 | Fully silent, restarting by itself when out of a call | The app disappearing and coming back without a warning is alarming. |

**How it is built** (Claude's calls unless marked):
- **The official Tauri updater**, `tauri-plugin-updater` `=2.14.1` (new dependency, approved by the user,
  2026-11-13),
  used from Rust only, like the notification plugin: no npm package, no capability for the page, no CSP change.
  The page calls our own commands. The plan measures how much the installer grows and reports it; the < 15 MB
  target stands.
- **Endpoint:** `https://github.com/<owner>/<releases-repo>/releases/latest/download/latest.json`, fixed in
  `tauri.conf.json` together with the public key. The repository is `jpst-dev/nightjar-releases` (user,
  2026-11-13).
- **Only in an installed release build inside Tauri.** In `tauri dev` and in a browser the updater does nothing.
  "Installed" is tested, not assumed: `target\release\patio.exe` run by a harness is a release build inside Tauri
  too, and an update from there would install over the user's real Nightjar. The plan picks the test (for
  example the uninstaller next to the exe).
- **First task of the plan: a probe on the user's PC and on one friend's PC** (throwaway, in `spikes/`): a
  minimal app that downloads an unsigned NSIS installer and starts it the way the plugin does. Windows App
  Control already blocks fresh unsigned binaries on the user's PC at times (`os error 4551`). If the installer is
  blocked on either PC, the work stops there and the result goes to the user before anything else is built,
  because "at launch, by itself" and "no paid certificate" would both need another look.

**At launch.**
- Before the first screen (login or the app), a `Gate` screen says "Procurando atualização…". The check has a
  short time limit (about 3 s). No update, no network, GitHub down, a bad `latest.json`, a time-out: the app goes
  on to its normal first screen, with no message; the reason is logged.
- When there is a newer version: "Atualizando para a versão X.Y.Z…", then download, signature check and install
  in the NSIS "passive" mode (a small progress window, no questions), and the installer starts the app again.
- **Never twice in a row for the same version.** The app remembers the version it last tried to install by itself
  and when. If the app that starts is still the old one (the install did not take), it goes straight in and the
  notice below offers the update; it tries by itself again only for a different version or after a wait (the
  plan sets it; about a day). Without this, a failing install would restart the app at every launch.
- A failed check or download at launch goes on to the normal first screen; the notice offers the update later.
- **When that version was already tried and did not take,** the notice also offers "Baixar o instalador", which
  opens the releases page in the system browser (`open_url`), so there is always a way by hand.

**While the app is open.**
- It checks again from time to time (about every 6 hours), also while hidden in the tray.
- A newer version is downloaded and checked in the background, then a notice appears:

  ```
  (i) O Nightjar X.Y.Z está pronto.            [ Reiniciar e atualizar ]  [ Depois ]
  ```

  It is the existing `Banner` (`info` tone) in the app and on the login screen. "Depois" hides it until the next
  check or the next launch. No toast, no sound, no change in the tray icon.
- **Out of a call,** "Reiniciar e atualizar" installs at once.
- **In a call,** the same button first asks: "Você vai sair da chamada para atualizar." with "Atualizar agora"
  and "Depois". Nothing installs during a call without that second click.
- The app never restarts by itself while it is open.

**The "update required" screen** (the API version handshake's "Este app precisa ser atualizado para falar com o
servidor.") gains a primary button **"Atualizar agora"**: it checks, downloads and installs. When no newer
version is published it says "Ainda não há uma versão nova publicada. Fale com quem cuida do servidor." The
"server outdated" text gets no such button.

**Settings.** The settings dialog shows the installed version and a "Procurar atualização" button (at the foot of
its navigation): "Você já está na versão mais nova." or the same notice as above.

**Leaving the app to install.** Every quit today goes leave call → `quit_now` → `app.exit(0)` →
`RunEvent::Exit`, where push-to-talk removes its hooks, and the project rule is "never `std::process::exit`". On
Windows the plugin itself ends the process with `std::process::exit(0)` right after it starts the installer,
which skips `RunEvent::Exit`. So an install goes: the page leaves the call (same 2 s limit as quitting) → our
install command → the plugin's `on_before_exit` hook calls the same push-to-talk shutdown that `RunEvent::Exit`
calls → the plugin starts the installer and ends the process. **This is the one accepted exception to that rule
(user, 2026-11-13);** our own code still never calls `std::process::exit`.
- Setting our own hook replaces the plugin's default one, which calls `app.cleanup_before_exit()` (it removes the
  tray icon). Our hook calls it too, or a dead tray icon stays behind after each update. (From the plugin's
  source, read by the design's reviewer; the plan checks it again.)
- **The installer does not start** (the plugin returns an error instead of ending the process). By then the hook
  has run: push-to-talk is shut down for good and the tray icon is gone, so the app cannot simply go on. It
  restarts itself through the normal exit path (`app.restart()`; the plan confirms it ends in `RunEvent::Exit`).
  The new start finds that this version was already tried, goes straight in and shows the notice with "Baixar o
  instalador". Rejected: making the push-to-talk shutdown reversible (it would reopen `ptt.rs` and its plan 3c
  guarantees for a rare failure).
- **The installer starts and Windows kills it** afterwards: the app has already ended and nothing reopens it. The
  person opens Nightjar again; it is still the old version, so the same "already tried" path applies.

**Releases** (process; Claude's calls unless marked):
- **The version becomes real.** It has been `0.1.0` since the start, in `tauri.conf.json`, `Cargo.toml` and
  `package.json`. Every release gets a new number in the three files (and their lock files), always higher than
  the last one. The first version with the updater is **0.2.0**; it still goes to the friends by hand, once.
- **A local script, run by the user** (`deploy/release.ps1 -Version X.Y.Z`), in two parts:
  - **Build (anyone, also an agent, no key):** checks that the tree is clean and on `main`, sets the version in
    the three files, builds the NSIS installer. The usual `npm run tauri build -- --bundles nsis` keeps working
    without a key: nothing in `tauri.conf.json` makes a build ask for one.
  - **Sign and publish (the user only):** signs the installer (`tauri signer sign`, the key's password typed at
    the prompt, never stored), writes `latest.json` (`version`, `pub_date`, `platforms.windows-x86_64.signature`
    and `.url`, the URL being the installer in that release), shows what it is about to publish and **publishes
    only after the user confirms** (`gh release create` on the releases repository). An agent never publishes a
    release and never holds the private key or its password.
  - **Git:** after the publish succeeds, the script commits the version change (`chore(release): X.Y.Z`) and
    tags it `vX.Y.Z` in the private repository, after its own confirmation prompt. It never pushes; the push is
    the user's.
- **The server goes first.** The app updates at launch and cannot go back, and the releases are independent of
  any server. An app whose `APP_API_VERSION` the server does not accept yet would put every friend on "O servidor
  está desatualizado", which has no button. So a server that accepts the new API version is deployed before that
  app version is released; the script shows the app's API version and asks the user to confirm it.
- **The signing key** is generated by the user (`npm run tauri signer generate`). The private key and its
  password stay on the user's PC, outside the repository; the public key goes in `tauri.conf.json`. The backup is
  the user's. If the key is lost, every friend installs by hand once more, with a new key.
- **A bad release** is fixed by publishing a higher version. There is no way back to an older one.
- **The releases repository** holds only installers, signatures, `latest.json` and a short README: no source
  code. It is public. Creating it is the user's step (or an agent's with the user's ok at that moment).
- Before the first public release, the built installer is searched for anything that must not be public (a
  server address, a tailnet name, a key). The app has no built-in server address.

**Agent checks.** No agent check talks to the real releases repository. `NIGHTJAR_UPDATER_OFF=1` makes the app
skip every check and log `updater: off`; `share-clients.ps1`, `ui-shots.ps1` and `measure-idle-ram.ps1` set it,
on top of the "installed" test above. How the update flow
itself is exercised end to end (for example a test build signed with a test key against a local endpoint) is for
the plan; it never uses the real key.

**Risks to check with a real install (M1).** Whether Windows (SmartScreen, or Smart App Control on a friend's
PC) blocks an unsigned installer that the app downloaded and started; antivirus; the installer finding the app
still running.

**Mandatory checks (M1, user + a friend).** 0.2.0 installed by hand on both PCs; a higher version published;
then (1) the friend opens the app and it updates at launch; (2) with the app open, the notice appears and
"Reiniciar e atualizar" works; (3) in a call, the second question appears and "Depois" keeps the call; (4) with
the network off, the app starts as usual; (5) push-to-talk works after an update, and no key is left stuck.

**Test-driven (at least).** The launch decision (no update, update, time-out, error, same version already
tried, not an installed build, `NIGHTJAR_UPDATER_OFF`); the notice's states (hidden, ready, postponed, in a call,
already tried with "Baixar o instalador"); what happens when the installer does not start; the "update required"
button's states; the content of `latest.json` written by the release script.

**Left to the builder.** The exact time limits and intervals; where the notice sits in the layout; the TLS
backend of the plugin (the smaller one, measured); how the end-to-end flow is tested; the structure of the
release script.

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
- **WebSocket session check (plan 4.0; user, 2026-11-11):** every connection keeps the hash of the
  session token it said hello with and checks that the session still exists (not expired, user not
  disabled) right after subscribing to the hub and then on every ping (20 s). When it is gone, the
  connection is closed with `4001`. This closes the user's other connections after a password change in the
  app (which keeps the current session) and after `--reset-password` (a separate process that cannot reach
  the server's memory), and also after logout and session expiry, within 20 s. It also closes the gap where
  a disable committed between the hello's session lookup and the hub subscription left a connection open.
  Rejected: closing at once through an in-process event (does not reach the CLI) and an endpoint the CLI
  calls with a shared secret (new route and auth path).
- **Session renewal (orquestrador, provisional, 2026-11-14):** a session's `expires_at` slides forward to `now + session_ttl_days`
  on use (REST auth, WebSocket hello, the 20 s check), at most about once a day per session, never for a disabled user or an
  expired session; no migration. Design: `docs/superpowers/specs/2026-11-14-session-renewal-design.md`.
- Issues short-lived LiveKit access tokens; one LiveKit room per voice channel.
- Server-side link-preview fetching (so clients don't leak IPs to arbitrary sites).

### Group model
- **One server installation = one group.** No multi-group support in v1.
- Channels: several text channels and several voice channels, created by an admin.
- Accounts: username + password; joining requires an **invite link/code** generated
  by an admin. The first user created becomes admin.
- **New-friend kit (2026-11-14; provisional, orquestrador):** design
  `docs/superpowers/specs/2026-11-14-friend-kit-design.md`. "Copiar convite" copies a ready pt-BR message (server
  address from the app's origin, code, uses left, deadline, download and guide links, steps); the address travels only
  in that message (user, 2026-11-14). The login card opens on "Criar conta" on a first start and shows the username and
  password rules up front, with "Repita a senha". The public guide is the draft `docs/releases-repo/README.md` (no IP,
  no tailnet name; the user publishes it in `jpst-dev/nightjar-releases`). Onboarding uses node sharing (below).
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
  - **Reset from the app (audit A1; user, 2026-11-14):** the admin resets a member's password in
    Administração → Usuários (`POST /api/users/{id}/reset-password`); the temporary password is shown once,
    with "Copiar". Admins and disabled people are refused (`409`); the CLI stays for the admin's own password.
    Design: `docs/superpowers/specs/2026-11-14-admin-reset-design.md` (orquestrador, provisional, 2026-11-14).
  - Claude's call: login of a disabled account answers `403 {"code":
    "account_disabled"}` only after the password verified (wrong password still gets
    the normal error), and the app shows "Conta desativada. Fale com quem administra
    o servidor."
  - **Login race (orquestrador, provisional, 2026-11-14):** Argon2 runs outside any lock; the session insert's
    `BEGIN IMMEDIATE` transaction re-reads the stored hash and the disabled flag and refuses with `401
    invalid_credentials` when the hash changed or the account was disabled since the verify, so a reset or password
    change that commits meanwhile leaves no session. The own password change re-checks the same way (and its session)
    and never overwrites a reset that committed meanwhile. Design: `docs/superpowers/specs/2026-11-14-login-race-design.md`.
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
- **Noise suppression "Desligada" / "Padrão" / "Forte" — milestone (c), in use.** The
  setting "Supressão de ruído" has three options. "Padrão" is the browser's own
  suppression on the capture. **"Forte" is RNNoise** (WASM in an AudioWorklet, package
  `@sapphi-red/web-noise-suppressor` 0.4.1; dependency approved by the user,
  2026-11-09): it runs in the app between the mic gain and the gate, and the browser's
  suppression is off while it is on (user, 2026-11-09). Switching never changes the
  published track.
  - Measured in milestone (c): noise 15.1–17.8 dB below "Padrão" with the automatic
    gate; speech level within 1.3 dB (mean); CPU difference below what the measurement
    resolves; idle RAM with "Forte" 104.9 MB.
  - If RNNoise does not load (an error, or 3 s without an answer), the microphone runs
    on "Padrão" and the app says "Não foi possível ligar a supressão forte. Usando a
    padrão."; the selection stays on "Forte".
- **Push-to-talk — milestone (c):** opt-in in settings, with a user-chosen key. Needs
  press *and* release events, so it uses Windows low-level keyboard/mouse hooks on the
  Rust side; keyboard keys and mouse side buttons both bindable.
- **Speaking indicator** (ring in `--speak` on the avatar; on the perch also the "canto",
  see Visual identity), **self mute/deafen**. Claude's call: deafen also mutes the mic;
  undeafen restores the previous mic state.
  - **The ring is computed in the app** (user, 2026-11-10; milestone (c)). Mine follows
    my microphone gate: on while the gate is open and I am not muted; with push-to-talk
    on, it follows the key instead. The others' comes from a level detector on each
    received microphone track: on at −45 dBFS or more (10 ms blocks), off 500 ms after
    the last such block. The detector reads the audio before the per-person volume and
    deafen, so a deafened listener, or one who set that person to 0 %, still sees who
    speaks. Share audio never counts.
  - The server's `isSpeaking` is not used, and the LiveKit config keeps its audio
    defaults. Measured: the server's signal lit the ring about 0.5 s after the speech
    started, while the voice arrived in about 0.1 s.
  - The sidebar shows who is speaking only in the room I am in (no audio arrives from
    the other rooms).
- **Input/output device selection.**
- **"Testar microfone" — milestone (d)** (user, 2026-11-10): in Configurações → Voz e
  áudio, a button records about 5 s of the selected microphone after the same treatment
  a call applies (mic gain, noise suppression, the gate) and plays it back on the
  selected output device, so each person tunes their own mic by ear.
  - It is its own group in Voz e áudio, after "Tratamento do som".
  - It works in and out of a call. **In a call it records from the same treated audio
    that goes to the call, without opening a second capture** (capture swaps are
    serialized in `voice/input-swap.ts`, and WebView2 reuses an open capture's
    processing). While it records, the call goes on as usual.
  - **While the recording plays in a call, the microphone sent to the call is closed**,
    with the notice "Os outros não ouvem você enquanto a gravação toca."; otherwise the
    microphone picks up the speakers and the others hear the repetition (user,
    2026-11-10). Claude's call: closed means silence on the published track, as with an
    idle push-to-talk key (the mute state and its icons do not change), and the
    microphone goes back to how it was when the playback ends or is stopped.
  - It ignores push-to-talk: it records as an open microphone, because the point is to
    hear the gate and the suppression. What goes to the call still follows the key.
  - States: "Testar microfone" → "Gravando…" → "Reproduzindo…" → back to the start. A
    second click, or closing the settings, stops it. A changed setting counts from the
    next test on.
  - Nothing is sent or saved: the recording stays in memory and is dropped after it
    plays. No new dependency.

#### Person menu and voice moderation (2026-11-14)
Design: `docs/superpowers/specs/2026-11-14-person-menu-design.md` (person menu, local mute, server mute/deafen enforced by
LiveKit, move and disconnect).

#### Listen-only join (2026-11-14)
Joining without a working mic: yes (user, 2026-11-14). A failed mic start lands the join listen-only: the person hears,
watches and shares, is shown muted to everyone, and gets the mic back from the mic button or by itself when a device
appears. Design: `docs/superpowers/specs/2026-11-14-listen-only-design.md` (orquestrador, provisional, 2026-11-14).

#### Call sounds (user-approved 2026-11-12)
Short sounds for what happens in my call. **Why** (user, 2026-11-12): to notice who arrived or left while a
game is full screen, without looking at Nightjar; and for the app to feel complete. Designed in a brainstorming
session with a listening page, `spikes/call-sounds/index.html` (throwaway, never reused in the product; its
"Poleiro" column is the approved sound). App only: no backend change, no migration, no server deploy.
- **The ten sounds** (user, option C of three). Patterns are notes as (semitones above the root, start in s,
  velocity):

  | Sound | When | Pattern |
  |---|---|---|
  | Eu entrei | my join reaches "connected" | (0, 0, 0.8) (7, 0.09, 0.85) (12, 0.18, 1) |
  | Eu saí | I leave with the call's leave button, or my call drops | (12, 0, 1) (7, 0.09, 0.85) (0, 0.18, 0.8) |
  | Alguém entrou | another person connects to my room | (4, 0, 0.8) (9, 0.11, 0.95) |
  | Alguém saiu | another person leaves my room | (9, 0, 0.9) (4, 0.11, 0.75) |
  | Mutei | my mic goes muted (not by deafen) | (2, 0, 0.7) (−3, 0.06, 0.7) |
  | Desmutei | my mic goes unmuted (not by undeafen) | (−3, 0, 0.7) (2, 0.06, 0.7) |
  | Ensurdeci | I deafen | (−5, 0, 0.85) (−12, 0.08, 0.85) |
  | Voltei a ouvir | I undeafen | (−12, 0, 0.85) (−5, 0.08, 0.85) |
  | Começou a compartilhar | another person in my room publishes a screen share | (7, 0, 0.6) (14, 0.07, 0.7) (19, 0.14, 0.8) |
  | Parou de compartilhar | that share is unpublished | (19, 0, 0.6) (14, 0.07, 0.55) (7, 0.14, 0.5) |

  Joining rises and leaving falls; mine have three notes and the others' two; mute and deafen sit low, deafen
  lowest; the share sounds sit highest.
- **Not in this change** (user, 2026-11-12): a sound when someone starts or stops *watching* my share. The sharer
  cannot know who watches (LiveKit tells a publisher nothing per subscriber, and the voice token has
  `can_publish_data: false`), so it needs a backend change and a deploy: a later step of its own.
- **Only my room.** Joins, leaves and shares in other rooms make no sound. Push-to-talk makes no sound.
- **Which moments play** (Claude's calls unless marked):
  - Switching rooms plays only "Eu entrei" (of the new room), not "Eu saí".
  - "Eu saí" plays for the call's leave button and for every unrequested drop (any drop reason, including a
    failed reconnect), so a dropped call is heard from inside a game. Quitting (tray "Sair", `quit_now`), logging
    out and closing the shell make no sound: the window is going away.
  - A join that fails (also a failed switch, which leaves me out of any call) makes no sound: the error banner
    says it, and I just clicked.
  - People already in the room when I join make no sound (LiveKit raises no event for them).
  - Someone who leaves while sharing plays only "Alguém saiu". Share audio never counts; only the screen-share
    video track does. My own share makes no sound (I just clicked it).
  - **A full reconnect plays nothing for the reconnect itself.** LiveKit 2.23's restart raises a disconnect for
    every remote participant, then they come back. While the call is "reconnecting" nothing plays; when it is
    "connected" again, the app compares who was there and who was sharing before the reconnect with after, and
    plays the real differences (at most one sound of each kind).
  - The mute and deafen sounds follow my own toggles through the one mute/deafen path (call band, my bar in the
    sidebar, tray), in and out of a call. A toggle that changes deafen plays only "Ensurdeci" / "Voltei a ouvir"
    (deafen mutes too; undeafen restores the mute). A failed mute that is rolled back plays nothing more.
    "Testar microfone"'s hold plays nothing.
  - The same sound asked for again within 250 ms plays once (two people arriving together).
  - **Every sound plays at once, never held back** (user, 2026-11-12: "não acho que esse delay para o som seja uma
    boa ideia"). So when another person's connection does a full reconnect, I hear "Alguém saiu" and then "Alguém
    entrou" (someone who arrives already sharing plays only "Alguém entrou", as someone who leaves sharing plays
    only "Alguém saiu"); when a share is republished (the encoder watchdog's codec
    fallback, `ShareSession.republish`), viewers hear "Parou" and then "Começou". Accepted: both are rare, and
    the sounds tell what LiveKit really did.
- **Always audible:** with the window minimized, hidden in the tray or behind a game (the main case), and while
  deafened (Claude's call: deafen silences people, not the app; a deafened person still learns someone arrived).
  The sounds are local: never sent into the call.
- **Settings** (Configurações → Voz e áudio, its own group "Sons da chamada" after "Testar microfone"; Claude's
  calls): a switch "Tocar sons da chamada" (on by default; off = no sound at all; no per-sound switches in v1), a
  slider "Volume dos sons" 0–100 % (default 50 %), and a button "Ouvir exemplo" that plays "Alguém entrou" at that
  volume on the selected output. Stored in the global `settings.v1` (`callSounds`, `callSoundsVolume`), not per
  server.
- **Sound type** (user, 2026-11-13, after M1): a choice "Tipo de som" in "Sons da chamada", between the switch and
  the volume, with two options: **"Madeira"** (the default: the marimba notes and the room, no chirp) and
  **"Poleiro"** (the same, plus the chirp at the end). The same two-option control as "Supressão de ruído", with
  the chosen option's hint under the label, disabled while the switch is off. "Ouvir exemplo" plays the chosen
  type; choosing an option plays nothing by itself (Claude's call: no sound in the call that was not asked for).
  Stored in `settings.v1` as `callSoundsKind` (`"madeira"` | `"poleiro"`); a missing or unknown value is
  `"madeira"`. Every one of the ten sounds follows it.
- **Output:** the output device chosen in Voz e áudio (the one the call uses), following changes. The sound graph
  ends in a `MediaStreamAudioDestinationNode` played by an `<audio>` element with `setSinkId`, the path "Testar
  microfone" already uses (Claude's call). The reason first given, that `AudioContext.setSinkId` is missing, was
  seen in the Claude browser pane (Chrome 156), not in WebView2: Edge 157 (WebView2's engine) has it (measured
  2026-11-13). The route stays: after M1 the user heard no delay (2026-11-13), and silent measurements put the
  wait before a sound is scheduled at 60 ms or less. A device that fails falls back to the system default and is
  logged.
- **The sound, "Poleiro"** (user, 2026-11-12, picked by ear from five timbres in two rounds: a wooden marimba, as the
  perch of the logo, with a short bird chirp at the end). Generated with Web Audio when it plays: no asset file, no
  licence, no new dependency. The product reimplements the spike's numbers (exact envelopes: `FAMILIES.madeira.note`
  and `FAMILIES.poleiro` in the spike); they may be retuned by ear after M1.
  - Root 440 Hz (the spike's first marimba, 587.33 Hz, lowered 5 semitones at the user's "um pouco mais grave").
  - Each note, frequency f and velocity v: sine partials at f × 1, 3.93 and 9.2, peaks 0.3·v × 1, 0.22 and 0.05,
    2 ms attack, exponential decays of 420, 90 and 30 ms, through a 3.2 kHz low-pass; plus a 12 ms mallet click
    (white noise, band-pass at 3f, Q 2, peak 0.06·v).
  - Only for the type "Poleiro" (see "Sound type"), after the last note (50 ms later): a quiet sine chirp at 2.5 × the last note, gliding up into it when the
    pattern rises and down into it when it falls, with a faint second harmonic and a 6.5 Hz vibrato; about 0.2 s.
  - A small room: 1.1 s reverb from a decaying noise impulse, wet 0.175 and dry 0.91; then a compressor
    (−12 dB, 3:1, 3 ms attack, 120 ms release).
  - Level: gain 0.55 × (volume / 100)², the spike's volume curve.
- **Footprint:** the AudioContext and the element exist only while a sound plays, plus a short idle grace (like the
  speaking detector), so idle RAM and CPU do not change (plan 3a's idle check stays < 150 MB).
- **Agent checks stay silent** (Claude's call, after the toast rule of 4d): a dry-run switch makes the app log
  `call sound (dry run): {sound}` instead of playing, set by every harness and agent check (Tauri runs through an
  environment variable like `NIGHTJAR_NOTIFY_DRY_RUN`, headless Edge on vite through the harness). A real sound on
  the user's PC needs the user's ok, like a real toast.
- **Checks:** test-driven for which sounds play (room events, switch, drop, reconnect, burst, the mute/deafen
  mapping) and for the settings' load and clamp. M1 with the user: in a call with a friend, hear each of the ten,
  with the window minimized and with a game in front; the switch, the volume and "Ouvir exemplo"; the sounds on
  the chosen output device.

#### Saved mute and rejoin after a drop (2026-11-14)
Mute and deafen are kept across app starts and logins: yes (user, 2026-11-14). After a call drop or a server restart the
app goes back to the room by itself for about 2 minutes, never when the app opens, always with the saved mute (user,
2026-11-14). Design: `docs/superpowers/specs/2026-11-14-rejoin-and-saved-mute-design.md` (orquestrador, provisional,
2026-11-14).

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

### Online presence (user-approved 2026-11-13)
Who in the group is around, in or out of a call, with a status each person picks. Voice presence (above) stays
as it is and stays LiveKit's; this is a second, separate signal. Market research behind it:
`docs/research/reports/Análise de mercado apps de voz.md` (2026-11-13; not committed unless the user decides so).
Mockups (approved, reference only, git-ignored, in the main checkout only):
`.superpowers/brainstorm/10813-1794544629/content/presence-layout.html` (option B) and `presence-in-call.html`.
The option B text in the first one ("em chamada, ela e o chat se revezam") is superseded by the rules below:
they alternate only while a share is watched.

**Intent.** Nightjar is where the friends meet; the genre's member list with a status is one of the essentials
it still lacks. For a group of 5–20, what counts is "who is around outside a call" next to "who is in which room"
(which the app already has). Non-goals: activity/game detection, "last seen", custom status text, per-role
grouping, a status in the room lists of the sidebar, a notification when someone comes online, any click
action on a person (there are no profiles or DMs yet). Anti-goals: an automatic "away" that marks people
wrongly while they are clearly there, and an "invisible" that leaks for even an instant.

**Approaches (decided by the user, 2026-11-13).**
- **A (chosen):** the chosen status goes by REST and is stored on the server; the idle flag goes as a small
  client message on the WebSocket and belongs to that connection, so it dies with it. With two PCs open, a
  person is away only when every connection is idle.
- B: everything by REST (`POST /api/me/idle`). Rejected: idle becomes per person, not per connection (the last
  PC to speak wins), and the server must clear it when the last connection closes.
- C: the app computes the final state and stores it. Rejected: an automatic away would be stored as a choice and
  survive a restart; the server could not tell the two apart.
- Storage (user, 2026-11-13): on the server, so the status follows the account and survives a restart (not per
  PC in the app). Position (user, 2026-11-13): a right-hand column that opens and closes (option B), not a
  section of the left sidebar (option A).

**States.**
- Chosen status (`UserStatus`): `online` "Disponível", `away` "Ausente", `dnd` "Não perturbe", `invisible`
  "Invisível". Stored in `users.status` (migration `0007`, approved by the user 2026-11-13:
  `TEXT NOT NULL DEFAULT 'online'` with a `CHECK` on the four values). Changed only by the person, in the app.
- What others see (`PresenceState`): `online`, `away`, `dnd`, `offline`. The server computes it:
  - no open WebSocket connection (one that passed hello) → `offline`;
  - `invisible` → `offline`;
  - `dnd` → `dnd`; `away` → `away`;
  - `online` → `away` when every open connection of the person reported idle, otherwise `online`.
- **The server never sends `invisible` to anyone else**, in the snapshot or in an event. An invisible person in
  a voice room still shows in that room (voice presence comes from LiveKit, and hiding it would be a lie); in the
  column they show offline, as in Discord. Their messages show as always.
- **Automatic away** (Claude's proposal, accepted by the user): the app reports idle after **10 minutes** without
  keyboard or mouse input anywhere on the PC (Windows `GetLastInputInfo`; `Win32_UI_Input_KeyboardAndMouse` is
  already enabled, no new dependency) and reports active again on the first input. **During a call the app never
  reports idle** (a person in the room is there; game-controller input is not seen by `GetLastInputInfo`). The
  automatic away only turns `online` into `away`; it never touches `dnd` or `invisible`, and it is never stored.
  Known limitation: someone playing with a controller outside a call goes away after 10 minutes.
- **Não perturbe** in the app: no Windows toasts (`shouldNotify` is false while my status is `dnd`). Mention
  counts, unread dots and call sounds stay. The tray icon does not change.

**Server (Rust).**
- In-memory registry of open connections per user, each with its idle flag, plus a copy of each connected
  user's chosen status. It is not the voice `Presence` (`backend/src/presence.rs`); the new module needs a name
  that does not collide with it. Like voice presence, every change goes through one lock and sends its events
  to the hub while holding it, so hub order matches change order; never `.await` under it.
- A connection registers after hello succeeded and after it subscribed to the hub, before the `hello_ok`
  snapshot is built (the snapshot then includes the person's own presence; the duplicate event is harmless,
  events are idempotent). It unregisters whenever its loop ends, for every exit (client close, idle timeout,
  send timeout, `4001`, `4003` resync, hub closed), including a panic or abort of the connection task.
- `presence_updated { user_id, state }` is broadcast only when a person's `PresenceState` changed.
- `POST /api/me/status` `{ "status": "<UserStatus>" }` (through `ApiJson`, bad body → `400 invalid_body`,
  like every JSON route): stores the status, then updates the registry; a `presence_updated` follows if the
  state others see changed. It also sends `status_updated { user_id, status }`, delivered **only to that
  person's connections** (filtered in `client_loop`, like `read_updated`, `mention_count` and `mute_updated`),
  so a second PC follows.
- Client message after hello: `{"type": "idle", "idle": true|false}`. It is the first client message the server
  reads after hello (today every frame after hello is ignored); anything else after hello is still ignored.
- `hello_ok` gains `status` (my chosen status) and `presence: [{ user_id, state }]`, listing only people whose
  state is not `offline`.
- A disabled user's connections are closed with `4001` (as today), so they go offline; clients already drop
  disabled users from every list.
- A server restart makes everyone offline until their apps reconnect (the registry is memory only).
- API version stays 1: the change only adds fields, an event, a route and a client message. Apps from before
  this change ignore the new fields and the unknown event, never send `idle`, and show no column.

**App.**
- **People column:** 220 px on the right of the stage, opened and closed by a "Pessoas" button in the stage's
  top right corner (before the chat button in a call). Open on first run; after that the last choice holds,
  stored on this PC, one value (like the chat's minimized state).
  - It sits beside the stage's content (out-of-call screen, an open chat, the perch); the stage narrows (at 1096 px and wider; below it, see the next point).
  - Out of a watched share it sits beside the stage in a window 1096 px wide or more (the approved mockups).
    **Below 1096 px it opens over the right side of the stage instead, 220 px wide, so the stage keeps its full
    width** (user, 2026-11-13, after the 960 px check: beside the stage at 960 px the call band's room name was
    squeezed to nothing and the room rows' "ninguém" lost its width). The overlay starts below the title strip and
    the head / band and the chat title row under a call band (the people toggle, the chat button and that row's X stay reachable; 177 px from the top of the window, 8 px below that X) and never covers the sidebar; it is the
    same 1096 px breakpoint as the watched-share column below. In a call without a chat open, the dock centres in
    the part of the stage the column leaves (230 px reserved on its right), so "Sair" and "Compartilhar" stay
    visible; at 960 px "Microfone" gives way as it does beside the column.
  - **While watching a share** the video keeps the stage: the column opens over the right side of the video,
    unless the video keeps at least 560 px beside it, in which case it sits beside (the side chat panel's rule).
    Only one of the two is open at a time: opening the chat closes the column and the other way round.
    Claude's call on the state: while watching, the column starts closed whatever its saved choice, and nothing
    done to it during the share changes that saved choice; when the column opens, the chat panel closes as its
    own close button would (the chat keeps its existing rules). When the watched share ends, the column goes
    back to its saved choice.
  - Not shown in full screen. A detached share (PiP) changes nothing.
  - Like every new layer, it starts below the title strip.
- **Content:** "Online — N" then "Offline — N", each in name order; I am in the list. `away` and `dnd` count as
  online. Disabled users never show. A second line under the name: "na <sala>" when the person is in a voice
  room (the dot already shows the state), otherwise the state's name for `away` / `dnd` ("Ausente",
  "Não perturbe"); nothing for `online` or offline. Me while invisible: in Offline, second line "Invisível".
  Offline rows are dimmed. Claude's call: **a row in Offline never shows "na <sala>"**, even when that person
  is in a voice room (invisible, or a WebSocket that dropped while LiveKit still has them); the room list in the
  sidebar already shows them there, and the column must not look like it reveals more than "offline".
- **Status marks** (only in the column and on my avatar in the own-user bar): a mark on the avatar's
  bottom-right corner, cut out of the avatar with the background color — `online` a filled `--speak` dot; `away`
  a crescent in a new `--away` token, `#f0b43c`; `dnd` a `--danger` dot with a horizontal bar; offline a hollow
  `--faint` ring. Shapes differ, so color is never the only cue.
  - **`--away` is a user exception (user, 2026-11-13):** amber, the color Discord, Teams and others use for
    away. Its distance from `--accent` (9.1) and `--live` (10.0) is below the 14.8 floor of the color rules; the
    user chose it over a lilac (`#b48cff`, which passed) and `--muted`, shown side by side. The crescent shape
    keeps it apart from the accent and the live mark. The gate gets a contrast row (`--away` on `--panel`,
    graphic, ≥ 3; measured 9.73) and distance rows against `--speak` (19.2) and `--danger` (24.4); the pairs
    with `--accent` and `--live` stay out of the gate as this recorded exception. `--away` is never text.
- **Changing my status:** my name in the own-user bar becomes a button that opens a menu (the existing `Menu`):
  Disponível; Ausente ("entra sozinho após 10 min parado"); Não perturbe ("sem avisos do Windows"); Invisível
  ("aparece offline para os outros"); the current one is checked. Keyboard reachable.
- **Own-user bar second line:** out of a call, my state ("Disponível", "Ausente" — also when automatic —
  "Não perturbe", "Invisível"); in a call, where I am ("Na Sala principal"), as today. The mark on my avatar
  always shows my state. **Amended 2026-11-13 (user, call row):** in a call the second line also shows my state;
  the call row above it says where I am (see "Sidebar", own-user bar during a call).
- If `hello_ok` has no `presence` (a server from before this change), the app hides the "Pessoas" button.
- Event rules: `presence_updated` for a user the app does not know is kept and applied once the user is known
  (like the reducer's other per-user state); `status_updated` updates my chosen status and the menu.

**Checks.**
- Test-driven: the registry's state rules (several connections, idle per connection, invisible, dnd, the
  away-only-from-online rule, unregister on every exit); the own-only filter of `status_updated`; the route's
  validation; the app's column model (grouping, order, second line, disabled users), the reducer's handling of
  the new snapshot fields and events, `shouldNotify` under `dnd`, and the idle rules (threshold, never in a call).
- `node design/tools/contrast.mjs --css app/src/theme/tokens.css` passes with the new `--away` rows (above);
  `ui/shell-css.test.ts` passes (no gold text, sizes from the tokens).
- Deploy: migration `0007` with a backup of the definitive database first
  (`backend\data\main\app.db.<date>-before-0007`), like `0003`–`0006`.
- M1 with the user (and the group): two or more people, the four states, automatic away, invisible in and out
  of a call, the column in and out of a call and while watching a share.

### Profiles, server identity and share viewers (0.2.2; user decisions 2026-11-13)
Three pieces shipped together in 0.2.2, with one migration (`0008`) and one server deploy: a profile (display
name and photo), the server's own name and icon, and a sound plus a viewer count when people start or stop
watching my share.

**Intent.** Things the friends notice at once, which make the group's server feel like theirs; 0.2.2 is also the
updater's M1 (the update reaches a friend's PC by itself). Non-goals: a profile page or a click action on a
person, bio or custom status text, banners, animated avatars, per-person colors, a server name in the taskbar,
Alt+Tab or tray, the server name on the login screen, a viewer list for anyone but the sharer, DMs. Anti-goals:
an avatar that makes the app heavy (big images decoded everywhere), a display name that breaks mentions, a
viewer sound that fires for things that are not someone starting or stopping to watch.

**Approaches (decided by the user, 2026-11-13).**
- Mentions (user): **`@` keeps the login.** The display name is only shown; the mention picker shows both
  ("Carlos · @cri") and inserts `@login`. Rejected: mentions by display name (names with spaces and accents break
  the mention finder in `backend/src/mentions.rs`; a rename orphans old mentions).
- Framing (user): **a small crop editor** (pan and zoom inside the mask), not an automatic center crop (a portrait
  photo would lose the head).
- Viewers (user): **sound plus who is watching**, shown only to the sharer, not the sound alone.
- Image storage (user, option A): **the uploads folder and `/files/{name}`**, like chat images: flat files named
  32 lowercase hex, written before their row, never rewritten in place. Rejected: a separate folder and route
  (duplicates validation, serving and cleanup, and gives the backup one more folder).
- Watching signal (user, option A): **through our WebSocket**; the server keeps who watches whom in memory and
  sends each sharer their viewer list. Rejected: LiveKit data messages between apps (turns on
  `can_publish_data`, today `false` on purpose in `backend/src/media/livekit.rs`, which lets any participant send
  anything to the others; and each app would have to re-announce after every reconnect).

**Schema (migration `0008`; needs the user's ok like every schema change).**
- `users.display_name TEXT NULL` and `users.avatar TEXT NULL REFERENCES profile_images(name) ON DELETE SET NULL`.
- `profile_images (name TEXT PRIMARY KEY, uploader_id INTEGER NOT NULL REFERENCES users(id), content_type TEXT NOT
  NULL CHECK (content_type IN ('image/png','image/jpeg','image/webp')), size INTEGER NOT NULL, width INTEGER NOT
  NULL, height INTEGER NOT NULL, created_at INTEGER NOT NULL)`. A separate table and not a new `uploads.purpose`:
  SQLite cannot change a `CHECK`, and rebuilding `uploads` inside a migration (foreign keys on) would fire
  `link_previews.image_name`'s `ON DELETE SET NULL` and wipe the preview images.
- `server_settings (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NULL, icon TEXT NULL REFERENCES
  profile_images(name) ON DELETE SET NULL)`, with its one row inserted by the migration.
- A profile image row exists only while something points at it: replacing or removing a photo deletes the old
  row in the same transaction (`BEGIN IMMEDIATE`) and removes its file after the commit.
- `GET /files/{name}` serves a name found in `uploads` or in `profile_images`. The hourly sweep counts both
  tables' names as recorded; a file of either kind without a row is an orphan after an hour, as today.

**Profile images (avatar and server icon).**
- The app produces them: the person picks a PNG, JPEG, WebP or GIF (first frame) within the chat's limits
  (`MAX_IMAGE_BYTES`, `MAX_IMAGE_PIXELS`, checked before decoding, as for chat images); the crop editor
  draws the framed square to a 256×256 canvas and encodes it as WebP (quality 0.9).
- The server accepts only PNG, JPEG or WebP, **exactly 256×256**, at most 256 KiB, sniffed by magic bytes and
  read from the header with the existing upload code (`415 unsupported_media_type`, `413 upload_too_large`, a
  wrong size `400 invalid_image_size`). Fixed small size keeps the app light: every avatar on screen decodes a
  256×256 image at most. An animated WebP or APNG sent by hand is not checked for (only a hand-made request can
  send one); it would show animated, with no other harm.
- **Crop editor** (one component, two masks): a circle for the avatar, a rounded square (the logo tile's shape)
  for the icon. The image starts scaled to cover the mask, centered. Drag pans; a slider zooms from 1× (cover)
  to 4×; the image always covers the mask (no empty area). Keyboard: arrows pan, `+`/`-` zoom, the slider is a
  normal range input. A live preview at the sizes the app uses. "Salvar" uploads; "Cancelar" leaves everything
  as it was.

**Display name.**
- Optional; trimmed; 1 to 32 characters (Unicode scalar values) after trimming; empty or only spaces clears it.
  Refused (`400 invalid_display_name`): control characters, line breaks, and bidi or invisible formatting
  characters (U+200B–U+200F, U+202A–U+202E, U+2060–U+2064, U+2066–U+2069, U+FEFF). Letters, accents, spaces and
  emoji are fine. Not unique: two people may both be "Carlos" (the login tells them apart, below).
- Shown wherever a person's name is shown today (sidebar room lists, own-user bar, people column, chat author,
  share tiles and labels, notifications, the admin page); the login is shown where it is today if the name is
  empty. The login also shows: in the mention picker ("Carlos · @cri"), in the profile dialog, as a `title`
  tooltip on the chat author name and the people column rows, and in the admin page next to the name.
- Order in the people column and the admin page: by the shown name (display name or login), case-insensitive.

**Profile dialog.** The own-user bar's menu (today the status menu) gains "Editar perfil" after the statuses.
The dialog: the photo with "Trocar foto" and "Remover" (only when there is one), the display name field with the
hint "Login: @<login> · menções usam o login", "Cancelar" / "Salvar". Name and photo save independently: the
photo saves from the crop editor, the name with "Salvar".

**Server identity.**
- Admin page, new "Servidor" section: name (1 to 32 characters, same rules as the display name; empty = no
  name) and icon (the crop editor with the rounded-square mask; "Remover").
- Shown only at the top of the sidebar: the icon in place of the logo tile, the name in place of "Nightjar". No
  name → "Nightjar"; no icon → the logo. Unchanged: the login screen (the app does not know the server yet),
  the taskbar and Alt+Tab title, the tray tooltip and menu, the notifications' app name.

**Permissions.** Each person changes only their own name and photo. The admin may **remove** (not change)
anyone's display name or photo, and sets the server name and icon. A disabled user's profile stays (their old
messages keep their name and photo).

**API (version stays 1: only fields, events and routes are added).**
- `User` gains `display_name: string | null` and `avatar: string | null` (a file name; the app builds
  `<server>/files/<name>`).
- `PATCH /api/me/profile` `{ "display_name": string | null }` (through `ApiJson`).
- `PUT /api/me/avatar` (image body, streamed like `POST /api/uploads`), `DELETE /api/me/avatar`.
- Admin: `DELETE /api/users/{id}/avatar`, `DELETE /api/users/{id}/display-name`, `PATCH /api/server`
  `{ "name": string | null }`, `PUT /api/server/icon`, `DELETE /api/server/icon`. Non-admin → `403`.
- Every profile change broadcasts `user_updated { user }` to everyone (including the person's other PCs).
- `hello_ok` gains `server: { name: string | null, icon: string | null }`; a change broadcasts
  `server_updated { server }`.
- Apps from 0.2.1 and older ignore the new fields and events and show logins and initials, as today.

**Share viewers.**
- Who counts as watching (Claude's call): a person whose app has my share in its watched list (`share/watching.ts`:
  after "Assistir", until they close it or leave), while I am sharing and we are in the same voice room.
  Minimizing, hiding to the tray, full screen or detaching changes nothing (their video may be unsubscribed to
  save resources, but they still have it open).
- Client message after hello: `{"type": "watching", "user_id": <sharer>, "watching": true|false}`. The app sends
  it when a share enters or leaves its watched list, and after every reconnect it re-sends `true` for each one
  still in the list. The server **stores** the flag per connection (it dies with the connection, like `idle`)
  whatever the presence says, and **filters** when it computes the list: a stored flag counts only while the
  server's voice presence has viewer and sharer in the same room and the sharer's share started. So a "watching"
  that arrives before the presence catches up (webhook lag, the reconcile after a server restart) counts as soon
  as it does, and someone who kept me in their list while I stopped counts again when I share again.
- Viewers are per person: someone counts once even with two PCs, and stops counting only when no connection of
  theirs has the flag. **Grace (Claude's call): a connection that closes keeps its flags for 15 s**; if the same
  person reconnects and re-sends `true` within that time, nothing changed. A plain `watching: false` (closing
  the share) and leaving the room take effect at once.
- A `watching` from a live connection also drops that person's lingering flags for the same share (Claude's call), so
  a `false` right after a reconnect takes effect at once. Trade-off: with two PCs, if one blips while the other sends
  `false` for that share, the blipped one stops counting until its re-send. A connection flags at most 64 sharers.
- The server sends `share_viewers { user_ids, quiet }` (the people watching, me excluded) **only to the sharer's
  connections** (own-only filter like `status_updated`), whenever that list changes. `hello_ok` gains
  `share_viewers: [user_id]`, my current list (empty when I am not sharing), so a reconnected app has the count
  without a sound. `quiet: true` (Claude's call) tells the app not to play a sound for that update; the server
  sets it for updates in the first **3 s after my share started** (the people who already had me in their list
  come back at once; that is not news to someone who just clicked "Compartilhar") and in the first **60 s after
  the server started** (the reconcile and the apps' re-sends rebuild the lists). The app never guesses which
  update to silence.
- A viewer stops counting when they leave the room, their last connection closes (after the grace), they send
  `false`, or my share stops.
- **App:** next to my own share's mark in the call (my tile / the share button area of the dock; the plan picks
  the exact spot in the existing layout) an eye icon (Feather `eye`) and the count, hidden at 0; its tooltip and
  accessible name list the shown names ("Assistindo: Carlos, Bia").
- **Sounds:** two new call sounds, `viewerJoin` ("começou a assistir") and `viewerLeave` ("parou de assistir"),
  synthesized like the other ten, in both kinds (Madeira and Poleiro), following the call-sound switch, volume and
  dry-run rules. Played on my PC only: one sound per `share_viewers` update without `quiet`, `viewerJoin` if
  someone was added, else `viewerLeave` if someone left (one sound even if several changed at once), compared
  with the last list the app had (from `hello_ok` or the previous update). My own share still makes no sound of
  its own (the "Call sounds" rule stands).

**Checks.**
- Test-driven: the display-name rules; the profile image checks (type, 256×256, size); the routes'
  permissions; `user_updated` / `server_updated` on every change; the sweep keeping profile images and removing
  replaced ones; the viewer registry (two PCs, leaving the room, a closed connection and the 15 s grace with a
  reconnect, share stop and restart, a flag stored before presence catches up, a sharer in another room not
  counted, own-only delivery, the `quiet` windows, the `hello_ok` list); the app's crop math (cover, clamp,
  zoom), the shown-name rules, the mention picker showing both and inserting the login (and filtering by both),
  the viewer-sound rules (join/leave against the last list, none when `quiet`).
- Deploy: migration `0008` with a backup of the definitive database first
  (`backend\data\main\app.db.<date>-before-0008`), like `0003`–`0007`.
- M1 with the group on 0.2.2 (also the updater's M1): the update arrives by itself; photos, names and the server
  identity on two PCs; the viewer count and sounds while sharing.

### Screen share
- Share a whole screen or a single window via WebView2 `getDisplayMedia`.
- **At most one share per person** (user, 2026-11-08). While sharing, the dock's share
  button becomes **"Compartilhando"** and opens a menu (user, 2026-11-10): "Trocar o que
  compartilho" stops the current share and opens the share dialog again; "Estatísticas"
  opens the diagnostics panel for my share; "Parar de compartilhar" ends it.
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
  Controls and placement (rail, strip, icon bar): Visual identity, "Layout".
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
The rules below are the v1 goals; history storage, schema, API, unread state, permissions and the stages
are detailed in "Plan 4 (chat)" further down (user decisions 2026-11-11). Where the two differ, "Plan 4
(chat)" wins.
- Plain text messages with link auto-detection and previews.
- Image paste/drag-and-drop upload with inline display.
- Persistent history with scroll-back.
- **Edit and delete own message** (user decision). Edits show an "(edited)" mark;
  deletes remove the content for everyone (Claude's call: hard delete of text and
  attached upload, no "message deleted" placeholder). Both propagate live over the
  WebSocket.
- **Unread indicators** (user decision): per user, per text channel, the server
  stores the last-read message; channels with newer messages are highlighted, and
  read state syncs across the user's devices. A voice room's chat marks only mentions
  (see Chat structure).
- **Mentions** (user decision): `@username` and `@todos` (whole group).
  - A mention highlights the message for the mentioned user(s) and adds a
    mention count to the channel's unread indicator.
  - Desktop notifications fire for mentions; **a muted channel never notifies**,
    including `@todos` and direct `@username` mentions.
  - Claude's call: in a muted channel, unread state is still tracked but shown
    dimmed, without a count.
  - Claude's call: any member can use `@todos` in v1 (small trusted group).

#### Chat structure (user-approved 2026-11-10; built in plan 4)
Only the structure is decided here. History storage, API, schema, unread state and
permissions are designed in plan 4.
- **Text channels** stay in the list, above the voice rooms, for general topics: a dot
  for unread, a count for mentions, dimmed when muted. With no text channel the
  "Canais de texto" label is hidden and the list holds only the rooms.
- **Every voice room has its own chat**, in the simple form: one chat per room.
  - Its history is kept.
  - Anyone in the group can read and write it, also outside the call.
  - Only a mention notifies and counts as unread; an ordinary message in a room lights
    no indicator.
  - It has no list item of its own. Clicking the room still joins the call.
- **Opening a room's chat from outside its call:** a chat button in the room's row. It
  shows on hover, on keyboard focus inside the row (Tab reaches the room first, then the
  button) and, with the count, whenever the room has an unread mention. It is not kept
  lit while that chat is open: the row itself stays marked.
- **Out of a call, the open chat is the stage.** A text channel has a title row with its
  name; a room's chat has the room's band on top (who is there, "Entrar na chamada").
  Both end in a close button (X) in the stage's top right corner; closing goes back to
  the out-of-call screen. The app starts on the out-of-call screen, not on the last chat.
- **In a call, the chat opens and minimizes.**
  - Minimized: the perch screen, dock untouched. A chat button sits in the stage's top
    right corner; it carries a count only for unread mentions.
  - Open: the room's chat takes the stage and the call shrinks to a band at the top —
    room name, people on a line with the speaking ring, and the controls (mic, audio,
    share, leave). The chat button is the last item of the band, in the same corner,
    lit; the same click minimizes. Mic and audio also stay in the own-user bar.
  - On joining a call the chat is minimized the first time; after that the last choice
    holds, stored on this PC, one value for all rooms.
  - **Amendment (user, 2026-11-11): a dot for my room's chat during a call, from stage 4a.** Mentions only
    arrive in stage 4d, so without this a link sent to the room's chat while it is minimized would light
    nothing in 4a–4c. During a call, the chat button of **my** room (the stage's corner button while the
    chat is minimized, and the band's chat button while another chat is open) shows a **dot without a
    number** when my room's chat has a message by someone else that I have not seen (newer than my read
    position, see "Plan 4 (chat)", Read state). From 4d a mention count, when there is one, replaces the dot.
    Out of a call nothing changes: the room row's chat button still shows only the mention count, and an
    ordinary message in a room still lights nothing in the list.
- **Other chats during a call** (amended 2026-11-13, user: the call band belongs to my room's chat only; design
  `docs/superpowers/specs/2026-11-13-call-row-design.md`): clicking a text channel, or another room's chat
  button, shows that chat on the stage with **no call band above it**. It shows its own head as out of a call,
  without the connection mark (the own-user bar's call row shows it), and with my room's chat button (the dot or
  mention count of the amendment above) before the X:
  - a text channel: `#`, the name, "canal de texto", "Pessoas", my room's chat button, X;
  - another room's chat: that room's band as out of a call (who is there, "Entrar na chamada", which switches
    calls like a click on the room), my room's chat button, X.

  The call does not change. My room's chat button always leads to my room's chat. X and Esc go back to the perch.
  While watching a share nothing changes: the band stays over the video and any chat opens in the side panel.
- **Watching a share, the video keeps the stage.** Any chat opens in a 340 px side panel
  and the rail moves under the video. The panel sits beside the video while the video
  keeps 560 px of width; below that it opens over the right side of the video.
- **Esc** closes the chat out of a call and minimizes it in a call, when no dialog, menu
  or fullscreen is open (those take Esc first).
- The window minimum stays 960 × 600; the channel list never becomes a drawer.
- **Left for plan 4:** what happens to a deleted room's history; message drafts; the
  storage and API side of everything above. **Settled 2026-11-11** in "Plan 4 (chat)".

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
- **Per-server storage (plan 4.0; user, 2026-11-11).** Data that belongs to people on a server is kept under
  the server's origin (`normalizeServerUrl(...).http`, e.g. `https://host.tailnet.ts.net`): the per-person
  voice volumes, the per-person share-audio volumes and my share choices. A one-time migration moves today's
  values under the origin of the saved session (or the last server address) over two app starts (user,
  2026-11-11, because WebView2 lost writes in plan 3d): one start copies, a later start deletes the old keys
  only if every copy is there. Device, gate, noise, gain, push-to-talk, close-to-tray, the codec choice
  and (from plan 4) the chat-minimized choice stay global: they belong to the PC. The app still remembers
  one server and one login; a list of saved servers with a login each is left for when "open Nightjar to
  other groups" is decided (roadmap).

### Security
- **Passwords** hashed with Argon2id.
- **Login rate limiting** per account and per source IP.
- **Uploads:** max size limit (config, e.g. 25 MB), content-type validated by
  sniffing the file bytes (not trusting the extension/MIME header), only an
  allow-list of image types inline-rendered; files stored under random names.
  Plan 4 details (user, 2026-11-11): images only (PNG, JPEG, GIF, WebP); the name is at least 128 random bits;
  files are served **without login** at that name, with the type detected from the bytes and
  `X-Content-Type-Options: nosniff`; there is no listing of any kind. **On a VPS these addresses are reachable
  from the internet by anyone who has the link; this decision is reviewed when the move to a VPS happens**
  (at home only the tailnet reaches them).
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
  included in the backup routine. **Amended 2026-11-13 (user):** daily `VACUUM INTO`
  from inside the backend, 30 copies kept, uploads copied once each, to a OneDrive
  folder marked online-only, no encryption, plus `--backup-now` and `--restore`;
  design: `docs/superpowers/specs/2026-11-13-server-backups-design.md`.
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
One spec for the whole app; plans 3a/3b/3c/3d are written one after the other, each
when the previous one closes.

| Milestone | Delivers |
|---|---|
| **(a) App + voice** | Tauri 2 + React app shell with the visual identity; login, register with invite, server address; readable connection errors; WebSocket client with the event rules above; voice channel list with presence; join/leave; open mic + DTX; **noise gate (automatic + manual with meter)**; mic gain; per-participant volume 0–200 %; mute/deafen; device selection; user management (backend + admin page: channels, invites, users, disabled) and own password change |
| **(b) Screen share** | Share dialog (fps with default/ceiling/remembered choice, content hint, codec setting, audio hint and full-screen warning); one share per person with "trocar"; AV1/H.264 software encoding with backup codec; encoder watchdog; raw share audio with `windowAudio`; watching grid with focus, fullscreen and video PiP "destacar"; unsubscribe on minimize/hide; share-audio volume; diagnostics panel with "copiar estatísticas" |
| **(c) Extras** | RNNoise "Forte" (dependency approved by the user, 2026-11-09), push-to-talk hooks, system tray; speaking ring computed in the app (user, 2026-11-10) |
| **(d) Redesign** (user decisions 2026-11-10) | The identity in Visual identity applied to the app: palette "Crepúsculo", sky, bundled title font, text scale, logo "Poleiro" in the app, app and tray icons with the three tray states, `design/` folder; sidebar, out-of-call screen, perch with the canto, dock with the "Compartilhando" menu, share rail and on-video icon bar, login, settings, notices; lines, motion and `color-scheme: dark`. "Testar microfone" in Voz e áudio (see Voice). No chat UI: the stage's top right corner stays free for plan 4's chat button |

**Plan 4 scope after the redesign (user, 2026-11-10):** plan 4 builds the chat in the new
look and follows "Chat structure". On top of the text channels it gains the voice rooms'
chat (messages bound to a voice room, kept history, mentions as the only unread mark),
the call band, the stage's chat button, the room row's chat button and the side panel
while watching a share. Its own brainstorming settles history storage, API, schema,
unread state, permissions, the history of a deleted room and message drafts.

**Mandatory checks:**
- **End of milestone (a):** idle RAM measured on a **release** build (logged in,
  not in a call; app process + all its `msedgewebview2.exe` children, private
  working set via CIM) against the < 150 MB target — not deferred to plan 5.
- **Milestone (b):** two people sharing at the same time (one screen each, AV1
  1080p), a third PC watching both: viewer CPU % and RAM, plus `decoderImplementation`
  for each share (hardware vs software AV1 decode).
- **Milestone (d):** installer size before and after the font (above 200 KB of growth
  the number goes to the user); the contrast table including the sky's lightest point;
  idle RAM on a release build again (< 150 MB); the icons seen by the user on a real
  taskbar and tray; one pass with the Windows reduce-animations option on.

**Test-driven (at least):** the automatic noise gate (threshold tracking, hold and
release); share fps ceiling fallback and remembered choice; WebSocket event handling
(unknown channel ids ignored, `channel_updated` not upserted, `user_joined` /
`user_disabled`); the encoder stall watchdog (including: a still window — source
frames and `framesEncoded` both flat — does not trigger it; no subscriber does not
trigger it); the backend user-management rules
(disable/enable, admin cannot be disabled, reset-password transaction).

**Test-driven in milestone (d) (at least):** the out-of-call headline and primary room
(most people, tie by list order, nobody, no rooms); the perch rows (fits, tightened gap,
second branch, even split, more than six people); the tray icon state and size choice;
the avatar colors against the new accent; the microphone test's states (record, play,
stop, closing the settings; in a call the microphone closes only while the recording
plays and goes back to how it was).

## Plan 4 (chat) — detailed design (user decisions 2026-11-11)
Decided by the user in the plan 4 brainstorming (answers 1–31, 2026-11-11). Items marked "Claude's call" are
proposals inside those decisions, open to the user's veto at spec review. **Approving this section approves
the schema changes below in this form** (as was done for `users.disabled_at`); a difference found while
planning a stage goes back to the user.

### Stages
One spec for the whole chat; each stage has its own plan, written when the previous one closes, its own
merge and its own test by the group (as 3a–3d).

| Stage | Delivers |
|---|---|
| **4.0** Before the chat | The WebSocket session check (Backend) and per-server storage (Client behavior). Own merge. The session check is a security fix and reaches the friends by restarting the server, with no new installer; the storage part ships with the next installer. |
| **4a** Voice-room chat | Messages: schema, API, events. Every room's chat in all the approved places (Chat structure): in a call the corner button, open/minimize and the band; out of a call the room row's button, the band with "Entrar na chamada" and the X; while watching a share the side panel; Esc. Plain text with links that open in the system browser, history with scroll-back, edit and delete, the sending states, reload after a reconnection, the read position and the in-call dot (Chat structure amendment), drafts. A deleted room takes its history with it. |
| **4b** Images | Paste and drag-and-drop, upload, inline display, the in-app viewer. |
| **4c** Text channels | Text channels in the list and in the admin page, the title row with the X, the unread dot. |
| **4d** Mentions | `@username` and `@todos`, mention counts, mute, desktop notifications. |
| **4e** Link previews | SSRF-safe server-side previews with an image. |

The server is always updated before the app. The 3d app ignores the new events (`reducer.ts` keeps the state
for unknown types) and the text channels (it lists only voice), so the API version stays 1.

### Schema
All timestamps are unix seconds, as in the existing tables; ids are `AUTOINCREMENT` (never reused).

4a (`0003`):
```sql
CREATE TABLE messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  author_id  INTEGER NOT NULL REFERENCES users(id),   -- users are never deleted
  client_id  TEXT    NOT NULL,                        -- generated by the sending app
  body       TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  edited_at  INTEGER NULL,
  UNIQUE (author_id, client_id)
);
CREATE INDEX messages_by_channel ON messages (channel_id, id);
CREATE TABLE channel_reads (
  user_id              INTEGER NOT NULL REFERENCES users(id),
  channel_id           INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  last_read_message_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, channel_id)
) WITHOUT ROWID;
```
4b (`0004`):
```sql
CREATE TABLE uploads (
  name         TEXT PRIMARY KEY,                -- 32 lowercase hex chars = 128 random bits (OS RNG)
  uploader_id  INTEGER NOT NULL REFERENCES users(id),
  message_id   INTEGER NULL REFERENCES messages(id) ON DELETE CASCADE,  -- NULL until sent
  purpose      TEXT NOT NULL CHECK (purpose IN ('attachment', 'preview')),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  size         INTEGER NOT NULL,
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE UNIQUE INDEX one_attachment_per_message ON uploads (message_id) WHERE purpose = 'attachment';
```
4d (`0005`):
```sql
ALTER TABLE messages ADD COLUMN mentions_everyone INTEGER NOT NULL DEFAULT 0;
CREATE TABLE message_mentions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (message_id, user_id)
) WITHOUT ROWID;
CREATE TABLE channel_mutes (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, channel_id)
) WITHOUT ROWID;
```
4e (`0006`):
```sql
CREATE TABLE link_previews (
  message_id  INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  site        TEXT NULL,
  title       TEXT NULL,
  description TEXT NULL,
  image_name  TEXT NULL REFERENCES uploads(name) ON DELETE SET NULL,  -- purpose = 'preview'
  fetched_at  INTEGER NOT NULL
);
```
Files on disk have no foreign key: a cascade removes the `uploads` row, the handler that deleted it removes the
file after the commit, and a sweep (at startup and hourly) removes files without a row and uploads never
attached to a message within 1 h.

### History
- Kept forever, ordered by `id`. Both text channels and voice rooms keep their messages in `messages`.
- A page is 50 messages. Opening a chat with nothing unread (or with no saved read position, see Read state)
  shows the newest 50. With unread messages it opens
  at the first unread one, under a **"Novas mensagens"** line, with up to 25 older messages above and up to
  50 after it. Scrolling up loads older pages; scrolling down loads newer ones until the newest is reached.
  Claude's call: the line stays where it was drawn until the chat is closed or another chat is shown.
- **A deleted channel or room takes its history with it**: messages, read positions, uploads and their files,
  mentions and previews. The admin page's delete dialog says so for both kinds ("O histórico do chat será
  apagado junto.").
- **Drafts** are kept in memory per chat while the app runs: switching chats keeps the text; quitting,
  logging out or restarting loses it.
- Claude's call: the app holds only the open chat's messages; showing another chat drops the previous list
  (the draft stays). This keeps idle memory flat.

### Messages
- Plain text, line breaks kept, no markdown, never HTML (rendered as text nodes). Claude's call: leading and
  trailing whitespace is trimmed on the server before storing and counting.
- **At most 4000 characters**, counted as Unicode scalar values on both sides (Rust `chars().count()`,
  TypeScript `[...text].length`). Empty or whitespace-only text is refused unless the message has an image
  (4b). The composer shows a counter only near the limit; above 4000 the counter turns to the danger color
  and Enter does not send (user, 2026-11-11, from the sketch).
- **Links:** `http://` and `https://` URLs are detected (Claude's call: `www.` followed by a host is also a
  link, opened as `https://`). A click opens the system browser through a Rust command; `on_new_window` keeps
  denying every URL. **Mechanism (user, 2026-11-11):** a Tauri command in our Rust code that calls
  `ShellExecuteW`, with the `Win32_UI_Shell` feature of `windows-sys` turned on (no new crate). The command
  accepts only `http` and `https` URLs, refuses spaces, quotes and control characters, has a length limit
  (Claude's call: 2048 characters), and its validation is test-driven.
- **Edit:** only one's own messages, no time limit, marked "(editado)". Claude's call: an edit cannot leave
  the text empty (the save is disabled; deleting is the way).
- **Delete:** one's own messages; **an admin can delete anyone's** (never edit). Hard delete of the text and
  its image, no placeholder (spec, Chat). Claude's call: a confirmation dialog shows the message.
- **Disabled authors:** their messages stay, with the name dimmed and "conta desativada" written next to it
  (user, 2026-11-11, from the sketch).
- **No send rate limit** in v1.
- Claude's call: consecutive messages by the same author within 5 minutes are grouped (name, avatar and time
  on the first only); a day separator ("Hoje", "Ontem", a date) starts each day.

### Look of the messages
The messages and the composer are drawn in `Documents\www\nightjar-design\chat-mensagens.html` (2026-11-11,
a new file; the review page and prototypes of 2026-11-10 stay frozen), **approved by the user on 2026-11-11**. It is
a reference like the review page, never code to reuse. It proposes new tokens, which the 4a plan adds to
`theme/tokens.css` and to the contrast gate: `--chat-link` `#7eb0ff` (link text, always underlined, 7.40:1 on
the sky's lightest point; below the 14.8 separation floor from `--muted`, an exception the user accepted on
2026-11-11, see Visual identity), `--chat-row-hover`, `--chat-mention-row`, `--chat-mention-me`, `--chat-mention` and
`--chat-viewer-scrim` (values and contrasts in the sketch's table). Icons drawn for the sketch (edit, delete,
muted, `@`) get their origin checked like the Feather set before they enter the app.

### API (4a)
REST, every JSON body through `ApiJson`, errors `{"code"}`:

| Method | Path | Who | Result |
|---|---|---|---|
| GET | `/api/channels/{id}/messages?before=&after=&limit=` | user | `{messages, has_more}` in ascending `id` order. `before` and `after` are message ids; giving both is `400 invalid_query`; `limit` 1–100, default 50. Unknown channel `404 not_found`. |
| POST | `/api/channels/{id}/messages` | user | Body `{client_id, body}` (4b adds `image`). `201` with the `Message`. The same `client_id` from the same author again returns `200` with the stored message and no new event. Errors: `400 empty_message`, `message_too_long`, `invalid_client_id` (1–64 chars of `[A-Za-z0-9-]`), `404 not_found`. Sending also moves the author's read position to the new message. |
| PATCH | `/api/messages/{id}` | author | Body `{body}` → `200` `Message` with `edited_at`; others `403 forbidden`; unknown `404 not_found`. |
| DELETE | `/api/messages/{id}` | author or admin | `204`; others `403 forbidden`; unknown `404 not_found`. |
| POST | `/api/channels/{id}/read` | user | Body `{message_id}` → `204`. Only moves forward; a value past the channel's newest message is clamped to it. |

`Message` = `{id, channel_id, author_id, client_id, body, created_at, edited_at}`; 4b adds `image`
(`{url, width, height, content_type}` or null), 4d adds `mentions` (user ids) and `mentions_everyone`, 4e adds
`preview` (or null). Types are generated with `ts-rs` like the rest.

WebSocket (server → client):
- `message_created {message}`, `message_updated {message}`, `message_deleted {channel_id, message_id}`: sent
  to everyone connected.
- `read_updated {channel_id, last_read_message_id}`: **only to the user's own connections**, filtered in the
  connection loop the way `user_disabled` is (user, 2026-11-11). It moves the read position on the user's
  other PCs.
- `hello_ok` gains `reads: [{channel_id, last_read_message_id}]` and `latest: [{channel_id, message_id}]` (the
  newest message per channel); 4d adds `mentions: [{channel_id, count}]` and `muted: [channel_id]`.
- Client rules, like the existing ones: message events for an unknown channel are ignored; `message_updated`
  and `message_deleted` for a message the app has not loaded are ignored (no upsert).

### Sending, retry and reconnection (user conditions, 2026-11-11)
- **Every send carries a `client_id` generated by the app** (`crypto.randomUUID()`, made when the user presses
  Enter). It matches the server's confirmation to the message shown as "enviando…" and keeps "tentar de novo"
  from duplicating: the server keeps `(author_id, client_id)` unique and answers a repeat with the stored
  message.
- The message appears at once, dimmed, as **"enviando…"**, below the confirmed ones. It becomes the server's
  message on whichever comes first, the POST response or the `message_created` with my `client_id`; the
  other is then a no-op (duplicates dropped by `id` and `client_id`).
- On a network error, a timeout (Claude's call: 15 s) or a 5xx it shows **"Não foi enviada · Tentar de novo ·
  Descartar"**. "Tentar de novo" resends with the **same** `client_id`. A 4xx shows its pt-BR reason and no
  retry. Claude's call: unsent messages live in memory only.
- **After a resync (`4003`) or any reconnection, the open chat reloads its history** (the same page rule as
  opening it) and **drops duplicates by `id`**. Claude's call: the reloaded page replaces the loaded list;
  messages still "enviando…" or unsent stay.

### Read state and indicators
- The server keeps, per user and channel (text channel or room), the id of the last message read. It only
  moves forward; sending moves it to the sent message, so one's own messages never count as unread.
- **No saved read position (user, 2026-11-11):** the first time in a channel or room, or a new channel. The
  chat then **opens at the end, without the "Novas mensagens" line**, and that history **does not count as
  unread**; the in-call dot is not lit by it either. Only messages that arrive after it count.
  Claude's call on how: when the server builds `hello_ok`, it saves a read position at the channel's newest
  message (0 when it has none) for every channel where the user has none, in one `INSERT OR IGNORE … SELECT`;
  creating a channel saves position 0 for every active user in the same transaction, so a channel created
  while someone is connected starts empty and read. The app also treats a channel missing from `reads` as
  read up to its newest message, for the same result.
- **The in-call dot follows the read position (user, 2026-11-11):** messages in my room's chat that I have not
  read, from before I joined too, light it as soon as I join, until I open my room's chat once.
- **A chat counts as read** when it is visible on the stage or in the side panel, the window is visible (not
  minimized and not in the tray, using the same signal as the watched-share unsubscription, since WebView2
  keeps `visibilityState = visible`) and the list is scrolled to the end. The app then posts the newest
  loaded id. Claude's call: at most one post every 2 s, plus one when the chat closes.
- **Text channel (4c):** a dot when its newest message is newer than my read position. From 4d: a count for
  unread mentions; a muted channel is dimmed and shows no count.
- **Voice room:** in the list, only the mention count on the row's chat button (4d). In a call, my room's chat
  button shows the **dot** of the Chat structure amendment from 4a; from 4d a mention count replaces it.
- **Room row unread dot (orquestrador, provisional, 2026-11-14; user decided the dot on the row, tray unchanged):**
  supersedes the list-only lines above, see `docs/superpowers/specs/2026-11-14-room-unread-design.md`.

### Permissions
- Every active member reads and writes every text channel and every room's chat, also outside the call. There
  are no per-channel permissions.
- Only an admin creates, renames and deletes text channels and rooms (as today); an admin can delete any
  message.
- Members edit and delete only their own messages.
- A disabled user can do nothing (their sessions are gone); they are left out of the `@` list, and a mention of
  them does nothing.

### Images (4b)
- **Images only: PNG, JPEG, GIF, WebP**, detected from the first bytes; anything else is
  `415 unsupported_media_type`. **At most 25 MB** (config `uploads.max_bytes`); more is
  `413 upload_too_large`, and the app checks the size before sending. **One image per message**, with
  optional text; pasting or dropping several sends one message each, in order (Claude's call).
- **At most 50 megapixels** (amended 2026-11-12, user, after a flat 16384 × 16384 PNG of 818 KB took the app to
  2 GB): width × height above 50 000 000 is `413 image_too_large`. Both the app and the server read the size from
  the file's header, never by decoding: PNG IHDR; GIF logical screen grown to the first frame; WebP VP8, VP8L and
  VP8X; JPEG by following each segment's length to any SOF marker (C0–CF except C4, C8, CC, so progressive too),
  within the first 1 MiB. A size the server cannot read there is `415 unsupported_media_type`. The app checks
  first and never decodes an image over the limit ("Imagem grande demais (máx. 50 megapixels).", provisional).
- Upload: `POST /api/uploads?width=&height=` with the raw bytes as the body (no multipart, so no new
  dependency). The app measures width and height by decoding the image first; the server clamps them to
  1–16384 and uses them only for layout. The reply is `{name, url, content_type, size, width, height}`;
  the message is then sent with `image: name`.
- Serving: `GET /files/{name}`, without login. A name that is not exactly 32 lowercase hex characters is
  `404`; there is no listing or index of any kind. Headers: the stored (sniffed) `Content-Type`,
  `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`; Claude's call: `Cache-Control: public,
  max-age=31536000, immutable` and `Content-Security-Policy: default-src 'none'`. VPS note: see Security,
  Uploads.
- Storage: a new config section `[uploads]` with `dir` and `max_bytes` (a config change the user approves with
  the 4b plan).
- Display: inline, fitted into 400 × 300 keeping the aspect ratio, with the space reserved from width and
  height; GIFs animate; upload progress in the pending message ("Enviando… 62 %"). A click opens the
  **in-app viewer** (dark overlay, the image fitted, X); Esc closes it first.

### Text channels (4c)
- In the list above the rooms ("Canais de texto", hidden when there is none), opened on the stage out of a
  call, under the call's band in a call (from 2026-11-13 with no band, its own head instead; see Chat structure),
  or in the side panel while watching (Chat structure). Title row with
  "# name" and the X.
- The admin page creates text channels (it creates only voice rooms today), renames and deletes them with the
  history warning. No reordering (creation order, as today).

### Mentions, mute and notifications (4d)
- `@username` (the username's characters `[A-Za-z0-9_.-]`, matched without case against active users) and
  `@todos` (already a reserved username). The server finds the mentions on send and on edit and stores them.
  Claude's call: an edit that adds a mention counts it but does not notify.
- Typing `@` opens a list of active members plus "todos", filtered as one types; Enter or Tab picks; Esc closes
  the list first. The list leaves out me and disabled accounts and marks who is "na chamada" (user,
  2026-11-11, from the sketch).
- A message that mentions me (directly or with `@todos`) gets a tinted background and the accent as a mark on
  its left edge; the mention itself is styled, never in gold text.
- Counts: mentions of me in messages by others newer than my read position, per channel. They show on the
  text channel row, on the room row's chat button (always visible while above zero) and on my room's chat
  button in a call. **The server computes the counts (D2, user, 2026-11-12):** it sends `mention_count` only to
  that person's connections, and only when the count changed; the app never computes a count; `hello_ok.mentions`
  is the truth after a reconnection.
- **Mute** per user and channel (text or room), stored on the server so it holds on every PC, from a menu on
  the row ("Silenciar" / "Reativar"). A muted channel never notifies, also for `@todos` and direct mentions;
  its unread state is dimmed, without a count.
- **Desktop notification** for a mention of me in a channel that is not muted, when the window has no focus or
  that chat is not visible, with Windows' default sound. A click brings the window up and opens the chat. No
  count on the tray icon. The mechanism is `tauri-plugin-notification =2.8.1`, used from Rust only (user,
  2026-11-12). The click never takes the focus through tao's `set_focus` (it can send a left Alt to a game in
  front): it shows the window, asks Windows with a plain `SetForegroundWindow`, and flashes the taskbar button
  when refused (user, 2026-11-12). Results: `docs/plans/2026-11-12-plan-4d-results.md`.

### Link previews (4e)
- Title, site, description and image, fetched by the server, never by the app. Claude's call: one preview per
  message, for its first link; the message goes out at once and the preview follows as `message_updated`; an
  edit that changes the first link fetches again; a URL's result is reused for 24 h.
- The SSRF rules of Security apply, plus (Claude's call) ports 80 and 443 only, at most 3 redirects (each one
  checked again), 5 s per request, 1 MB of HTML, 5 MB of image. The image must sniff as an allowed type; it
  is stored as an upload with purpose `preview` and served like the others.
- Shown as a card under the message (on a surface tint, no border): site, title (up to 200 characters),
  description (up to 300), the image as a thumbnail. A click opens the link in the system browser.
- New dependencies (an HTTP client with TLS on the server, probably HTML meta parsing) are asked in the 4e plan.
- **Decided in the 4e plan (user, 2026-11-12):** `reqwest` with `rustls` and `ring`; no HTML-parsing crate (a small
  scanner). Results: `docs/plans/2026-11-12-plan-4e-results.md`.
- **Ownership and reuse (D7).** Each message owns its preview image (its own `uploads` row, purpose `preview`, with
  the message's id), so deleting the message or the channel removes it like an attachment. A `link_previews` row for
  the same URL fetched within the last 24 h is reused; `fetched_at` keeps the original fetch's time, so the window
  never stretches. The reused image is read and written to a new `.part`, then renamed (never a file-copy call: on
  Windows the copy keeps the old modification time, and the hourly sweep would remove it). Failures are not cached.
- **The SSRF list (D9).**
  - Before any request (and every redirect target): `http`/`https` only, no user info, ports 80 and 443 only, and
    an IP-literal host must be public in any spelling the URL parser normalises.
  - On every resolution (the resolver the HTTP client connects with): a name with no address, or with any non-public
    address, is refused as a whole, so the address checked is the address connected to.
  - Not public: IPv4 `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`,
    `192.0.2/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`; IPv6 `::`, `::1`,
    `::/8`, `fc00::/7`, `fe80::/10`, `fec0::/10`, `ff00::/8`, `2001:db8::/32`, `2001::/32`, `100::/64`,
    `64:ff9b:1::/48`. An IPv4 address embedded in IPv6 (mapped, compatible, NAT64 `64:ff9b::/96`, 6to4) is judged as
    that IPv4 address, before the `::/8` check.
  - Redirects are followed by hand, at most 3, each one checked again; no proxy, no cookies, no compression.

### Out of v1
Reactions, replies or quotes, "fulano está digitando", pinned messages, search, markdown (plus the existing
non-goals: threads, DMs).

### Mandatory checks
- **4.0:** with two connections of the same test user, a password change in one closes the other with `4001`
  within 20 s; `--reset-password` closes both within 20 s. The volumes saved on the user's PC are still there
  after the migration (checked by the user on the installed app).
- **4a:** idle RAM on a release build (< 150 MB) as in 3a, and again after opening a room's chat with 200
  messages.
- **4b:** RAM with a chat showing 20 images; the viewer with a 25 MB PNG.
- **4e:** every SSRF refusal case as a test, plus one real fetch from the home server.

### Test-driven (at least)
- Backend:
  - the session check: `4001` for the other sessions after a password change, the current one kept; after a
    reset; after logout; the disable race;
  - the message rules: length, empty, an idempotent `client_id`, edit only one's own, admin delete, `403` and
    `404`;
  - the history cursors;
  - the read position: forward only, moved on send; `read_updated` only to one's own connections;
  - no saved position: `hello_ok` saves the missing ones at the newest message and keeps the existing ones; a
    new channel gets position 0 for every active user;
  - the link-opening command's validation (only `http`/`https`; spaces, quotes and control characters
    refused; the length limit);
  - a channel delete taking messages, reads, uploads and files with it;
  - the upload sniffing, name format, `nosniff`, no listing, size cap;
  - mention parsing; mute; the SSRF checks.
- App:
  - per-server storage and its migration;
  - the message list: duplicates dropped by `id` and `client_id`, "enviando…" turned into the confirmed
    message, a retry with the same `client_id`, the reload after a reconnection;
  - grouping and day separators;
  - opening at the first unread with the line; with no saved position, opening at the end without the line,
    no unread and no dot from that history;
  - when a chat counts as read;
  - the in-call dot;
  - link detection; drafts per chat; mention counts; the `@` list filter.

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
- UI details within the Visual identity section. The review page and prototypes of the
  2026-11-10 design session live outside the repository and are a reference, not code to
  reuse; `spikes/ui-prototype/` shows the superseded 2026-11-08 identity.
- Task order inside each plan. The plan order (roadmap) and the plan 3 milestones
  are decided; the media-path spike (risk 1) came first.
