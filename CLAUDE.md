# discord-clone — project notes

Lightweight voice + screen-share app (Discord/TeamSpeak-like) for a small friend
group on Windows. Success = voice calls and screen share that work well.

## Where things are
- Spec (approved; amended 2026-11-08 for plan 3):
  `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`
- Roadmap and plans: `docs/plans/` (roadmap: `docs/plans/2026-11-07-roadmap.md`)
- Throwaway experiments: `spikes/` — never reuse spike code in the product without
  going back through design.

## Decided stack
- Desktop: Tauri 2 (Windows only, WebView2, default origin `http://tauri.localhost`)
  + React + TypeScript.
- Backend: Rust, single binary + config + SQLite + uploads folder, listens on
  127.0.0.1; TLS by `tailscale serve` (home) / Caddy (VPS).
- Media: LiveKit server (SFU), native Windows binary; LiveKit is the source of
  truth for voice presence (webhooks + periodic `ListParticipants` reconcile).
- API types: generated from Rust with `ts-rs`; generated files are committed.
- Hosting now: user's home PC, friends via Tailscale.
- Backend errors are always `{"code": "..."}` (incl. 404/405 fallbacks); every
  JSON-body route uses `ApiJson<T>` (bad body → `400 invalid_body`).
- SQLite: every transaction that reads then writes uses `BEGIN IMMEDIATE`.
- Reconcile deletes `voice-<id>` rooms its DB doesn't know: run only one backend
  per LiveKit server.
- Webhooks: signature is always required; on protocol skew (unknown enum in
  LiveKit's JSON) the backend decodes leniently and logs "webhook decoded leniently".

## Conventions
- UI text in Portuguese (pt-BR), no i18n framework in v1. Code, identifiers,
  logs and commits in English.
- Windows + PowerShell. On this pt-BR system, localized tools differ: e.g.
  `Get-Counter` English paths fail — use CIM classes (`Win32_PerfFormattedData_*`).
- Execution: plan 1 (spike) native; plans 2–5 via subagent-driven development.
- Open decisions (ask the user, don't decide): Windows service mechanism.
- Decided: fps (30/60) is picked only when a share starts; no mid-share switch in v1.
- Decided: v1 screen share uses software encoding (hardware MF encoder stalls on
  the user's AMD RX 9070 XT). Codec is a user setting: default AV1/libaom,
  H.264/OpenH264 as the alternative (user, 2026-11-08, from real use; the game
  measurement was not run — see plan 1 results, "Task 6").
- Decided: share audio isolation via `windowAudio: 'window'` for window shares;
  WASAPI process loopback only as fallback. Share audio is published without voice
  processing (raw, stereo); voice keeps processing + DTX.
- Approved backend deps: the Tech Stack table in
  `docs/plans/2026-11-08-plan-2-minimal-backend.md` plus `futures-util` 0.3.34
  (`sink`, `alloc`; WebSocket split). Anything else: ask.
- Rules for the plan-3 client (ignore events for unknown channel ids;
  `channel_updated` is not an upsert): `docs/plans/2026-11-08-plan-2-minimal-backend.md`,
  "Not in this plan".
- Local dev stack: `backend/README.md`, "Local stack". Two databases: definitive
  (`backend/config.local.toml`, `data/main`, default of `deploy/start-local.ps1`) and test
  (`backend/config.e2e.local.toml`, `data/e2e`). `backend/scripts/e2e.ps1` and every agent
  check (visual checks, logins) run only against the test stack; agents never log into
  real accounts. Only one backend runs at a time (reconcile). E2E admin password in
  `backend/e2e-password.local.txt` (git-ignored); tokens via `backend/scripts/e2e.ps1`.
- Servers run via the local start script (`deploy/start-local.ps1`, stop with
  `deploy/stop-local.ps1`). Agents may stop/start the local stack and switch between the
  test and definitive databases (`-Config backend\config.e2e.local.toml`) only for checks
  with test accounts on the test database, and must leave the definitive stack running at
  the end of each block (user, 2026-11-09). Never touch `tailscale serve`.
- Injecting input on the user's PC (keyboard, mouse or focus: `SendInput`, `app/scripts/ptt-input.ps1`,
  starting a window that can take the focus) needs the user's explicit ok in chat for each run, and
  never while a game or anti-cheat runs (user, 2026-11-10, after one injected key reached
  Battlefield 6 with EA anti-cheat active). Before each run, check the processes and tell the user
  what is open. `ptt-input.ps1` refuses by default; pass `-UserConfirmedNoGame` only after that ok.
- Every Edge started by a script or an agent uses a temporary profile with sync and implicit
  sign-in off (`--disable-sync`, `--disable-features=msImplicitSignin`). If a profile shows up
  signed in to the user's account, stop and tell the user (user, 2026-11-10).
- No agent reads the content of other Claude sessions, not even read-only to check a relayed ok;
  if there is doubt about an ok of the user's, stop and ask the user (user, 2026-11-11).
- Away mode (user, 2026-11-11): when the user turns it on in a session's chat (user-level skill away-mode), the reviewer session's answers count as the user's within that skill's scope. The skill's gates and every ask-first rule in this file still wait for the user. Decisions taken this way are logged as (Auxiliar, away mode, date), never as the user's.

## Plan 3 (app)
- Milestones: 3a app + voice (noise gate, user management), 3b screen share,
  3c RNNoise/PTT/tray; each plan is written when the previous one closes.
- Mandatory checks: idle RAM on a release build at the end of 3a (< 150 MB);
  in 3b, viewer CPU/RAM + `decoderImplementation` with two AV1 1080p shares.
- Visual identity: palette "Crepúsculo" (replaced "Noite" in plan 3d) and the color rules in
  the spec ("Visual identity") are the source; `spikes/ui-prototype/` is reference only, never reused.
  The app is named **Nightjar** (user, 2026-11-09; "Pátio" was provisional). Identifier stays
  `dev.jpst.voiceapp` (keeps login/preferences); binary and crate keep the internal name `patio`.
- Remove user = disable (`users.disabled_at`); an admin is never disabled; `User`
  carries `disabled: bool` and clients filter for display.
- One share per person ("trocar" stops it and reopens the dialog). "Destacar" = video
  PiP (`requestPictureInPicture`, decided 2026-11-09 after M1), one at a time: every
  `<video>` has `disablePictureInPicture` except while our "Destacar" detaches it; share
  volume stays in the app.
- `on_new_window` (`app/src-tauri/src/lib.rs`) denies every URL: no page opens an app
  window. Plan-4 chat links must open in the system browser.
- Share harness in `app/scripts/` (`share-clients.ps1`, `pick-source.ps1`, `cdp.mjs`,
  `measure-call-load.ps1`, `measure-idle-ram.ps1`). Any share-audio check needs
  `share-clients.ps1 -RealMedia`: the fake media device also replaces the loopback audio.
- Installer: `npm run tauri build -- --bundles nsis` (`bundle.active` is false; plain
  `tauri build` gives only `patio.exe`).
- No full-screen-audio or minimized-window notice beyond the dialog's current text
  (user, 2026-11-09: the Windows picker already asks about audio).
- Minimize/hide unsubscribes watched share video (not just pausing): WebView2 keeps
  `visibilityState = visible`. The detached share stays subscribed.
- Encoder watchdog: stall = `media-source` frames rising while `framesEncoded` is
  flat, with a subscriber; a still window is not a stall (WebView2 does report
  media-source frames: verified in 3b Task 1, Q1, `docs/plans/2026-11-09-plan-3b-results.md`).
- 3a is merged (2026-11-09). Carry-overs for 3b and plan 4:
  `docs/plans/2026-11-08-plan-3a-results.md`, "Carry into 3b".
- 3b (screen share) is merged (2026-11-09). Results, M1/M2 and items for 3c:
  `docs/plans/2026-11-09-plan-3b-results.md`.
- 3c (extras) is merged (2026-11-10). Results and M1: `docs/plans/2026-11-09-plan-3c-results.md`.
- 3d (redesign) is merged (2026-11-11). Results and M1: `docs/plans/2026-11-10-plan-3d-results.md`.
  M1 Test 5 (watched, detached and full-screen share, the cri sharing) is pending for the next
  call with the cri; until then, the Task 12 Step 4 check stands.
- Speaking ring (user, 2026-11-10): mine follows my mic gate; the others' comes from a detector on each received
  mic track (−45 dBFS, off after 500 ms; before volume and deafen; share audio never counts). The server's
  `isSpeaking` is not used, and the LiveKit config keeps its audio defaults (`docs/plans/2026-11-10-plan-3c-speaking-ring.md`).
- Noise gate "P3" is the decided gate (floor = min over 8 s, +12 dB, threshold clamp
  [−55, −20], opens after 30 ms, 30 ms lookahead). Known issue: typing while talking
  still leaks (cri; per-person gate adjustment helps); the fix is RNNoise in 3c, not
  gate tuning.
- Mic capture swaps (device, EC/NS/AGC) are serialized in `voice/input-swap.ts`: same
  device → close the old capture first (WebView2 reuses an open capture's NS/AGC); new
  device → open the new one first. The published track never changes.
- App styling: `ui/shell.css`, class-based CSS on the tokens (approved in 3a). New UI
  follows it; no inline-style or CSS-in-JS alternative without asking.
- Plan 3c (extras) decisions (2026-11-10): `device_event_filter(DeviceEventFilter::Always)` in
  `app/src-tauri/src/lib.rs` must stay (without it the keyboard hook gets nothing while Nightjar's
  own window has the focus). Push-to-talk ignores injected input (`SendInput`, macro tools);
  `NIGHTJAR_PTT_ALLOW_INJECTED=1` makes the hooks accept it, harness only. Hooks run only during a
  call (and during `Definir tecla`). Single instance keys on the identifier: quit the installed
  Nightjar from the tray (Sair) before any harness or `tauri dev` run, or the start just focuses
  the real app. Every quit goes leave call → `quit_now` → `app.exit(0)` → `RunEvent::Exit`, where
  PTT removes its hooks; never `std::process::exit`, and never shut PTT down on `ExitRequested`.
  The X hides to the tray and keeps the call (setting `closeToTray`, default on).
- Done in plan 4.0: a password change, `--reset-password`, logout and expiry close the user's other
  WebSocket connections (`4001` within 20 s); see "Plan 4 (chat)".

## Redesign (approved 2026-11-10, applied in plan 3d)
- The design review, prototypes, chat sketches, logo and icons live outside the repo, in
  `Documents\www\nightjar-design` (source `tools/page.src.html`; rebuild with `node tools\build.mjs`).
- Approved:
  - direction B "Crepúsculo";
  - logo "Poleiro";
  - Bricolage Grotesque for headings and the app name;
  - a tray icon with three states;
  - the chat structure:
    - the call's chat opens and minimizes;
    - every voice room has its own chat, which people outside the call can also read and write;
    - the room's chat button shows on hover and always shows the mention count;
    - a chat opened outside a call has a close button.
- The spec was amended on 2026-11-10 ("Visual identity", "Chat structure", plan 3 milestone (d)) and on
  2026-11-11 (flat dock items, `--screen`, connection mark on the left). The redesign and the icons are
  applied in plan 3d (results: `docs/plans/2026-11-10-plan-3d-results.md`); the chat is built in plan 4.
- The accent (gold) is never text; `ui/shell-css.test.ts` guards it, with font sizes only from the
  `--t-*` / `--d-*` tokens, motion at most 200 ms (the canto exempt) and no border on in-flow elements.
- `design/` holds the logo sources, icons, generators and `design/tools/contrast.mjs`, the contrast gate
  (`node design/tools/contrast.mjs --css app/src/theme/tokens.css`, exit 1 on a failed row). The review page,
  prototypes and round-1 logos stay in `Documents\www\nightjar-design`, frozen on 2026-11-10.
- Title font: Bricolage Grotesque 600, one Latin `woff2` in `app/public/fonts/` with `OFL.txt`, under the
  spec's four conditions (weight 600 only, Latin subset, one `woff2`, installer growth measured; above
  200 KB it goes to the user). Feather's MIT notice ships in `app/public/licenses/`.
- Tray icon: three states (out of a call; in a call; muted or deafened), a bitmap per display scale
  (`app/src-tauri/src/tray_icon.rs`).
- The canto is not rendered while the window is minimized or in the tray (WebView2 keeps
  `visibilityState = visible`), like the watched share video.
- Headless checks: `app/scripts/ui-shots.ps1 -Start [-Clients 2] [-Size WxH] [-ReducedMotion]` (headless
  Edge on vite, CDP 9231/9232, temporary profiles). Windowed checks stay on `share-clients.ps1`.
- "Testar microfone" records 5 s from the Mic's monitor (the processed signal, no second capture) and plays
  it back; during playback the published track is held silent, never muted.

## Title bar (custom window frame; merged 2026-11-12)
- Spec "Window frame (custom title bar; user-approved 2026-11-11)"; plan and results:
  `docs/plans/2026-11-11-plan-title-bar.md`, `docs/plans/2026-11-11-plan-title-bar-results.md` (M1 ok, user).
- The main window is frameless: `"decorations": false` and `"theme": "Dark"` must stay. The DWM border is `--line`
  (`app/src-tauri/src/window_border.rs`); on Windows 10 the call fails, is logged, and the border stays gray.
- The snap-layouts flyout is given up (user, option A); Win+Z, edge snapping and double-click stay.
- Window controls are out of the Tab order (`IN_TAB_ORDER = false`: Alt+Space opens the system menu) and never take
  the focus on a click (`WinButton` cancels `mousedown`).
- The strip renders only in Tauri and is `--titlebar-h` (32 px) tall at `z-index: 20`. Any new fixed or full-window
  layer starts below the strip or sits under it (like `.scrim` and the image viewer).

## Plan 4 (chat)
- Design: spec section "Plan 4 (chat) — detailed design" (approved 2026-11-11). Stages, each with its own merge:
  4.0 before the chat, 4a voice-room chat (text), 4b images, 4c text channels, 4d mentions/mute/notifications,
  4e link previews. Each stage's plan is written when the previous one closes.
- 4.0 results: `docs/plans/2026-11-11-plan-4-0-results.md`. Every WebSocket connection re-checks its session before
  the first event and every 20 s (a failed check keeps the connection); server-initiated closes (`4001`, `4003`)
  wait up to 2 s for the client's Close, or Windows can turn the close into `1006`.
- Per-server storage: `volumes.v1`, `share-volumes.v1`, `share-prefs.v1` live under `srv:<origin>:<key>`;
  `settings.v1` and `session.v1` stay global. The migration takes two app starts (marker `storage-layout`:
  `copied:<origin>`, then `2`) and never deletes an old key whose copy is not there.
- Chat links (user exception, 2026-11-11): `--chat-link` sits 9.8 from `--muted`, below the 14.8 floor; accepted only
  with links always underlined. From 4a, links open in the system browser through a Rust command (http/https only).
- 4a (voice-room chat) is merged and deployed (2026-11-11; migration `0003`, backup
  `backend\data\main\app.db.2026-11-11-before-0003`). Results, rulings and known items:
  `docs/plans/2026-11-11-plan-4a-results.md`. M1 with the group done (user, 2026-11-12, installer from `6afc010`,
  together with 4.0 Step 3, the volumes, and the 4c M1: all ok).
  - `message_deleted` carries `latest_message_id`; the plan's "leaves both alone" was wrong (the dot stayed lit).
  - The message list is one Tab stop (roving tabindex; arrows/Home/End; the focused row shows Editar/Apagar)
    (user, 2026-11-11).
  - Agent checks that click a chat link in the Tauri app run with `NIGHTJAR_OPEN_URL_DRY_RUN=1`; `open_url` then
    only logs `open_url (dry run): {url}` (user, 2026-11-11).
- 4b (images) is merged and deployed (2026-11-12; migration `0004`, backup
  `backend\data\main\app.db.2026-11-12-before-0004`; `[uploads]` dir `./data/main/uploads`, the test stack
  `./data/e2e/uploads`, never shared). Results, rulings and known items: `docs/plans/2026-11-11-plan-4b-results.md`.
  - Pixel-limit measurement done (2026-11-12, release build of `main` `2fb9fdb`): four 49 MP PNGs visible together
    peak at ~323 MB and settle at ~123–136 MB; a 48 MP JPEG peaks at ~151 MB; an over-limit file is refused without a
    spike. M1 with a friend done (user, 2026-11-12: the test included images in the chat).
  - The installer is built only after the title-bar branch is merged (user, 2026-11-12).
  - Images over 50 MP are `413 image_too_large`, read from the header in the app and the server (user, 2026-11-12);
    `MAX_PIXELS` (backend) and `MAX_IMAGE_PIXELS` (app) stay equal, like `max_bytes` and `MAX_IMAGE_BYTES`.
  - The main window navigates only within the app (`on_navigation`); `"dragDropEnabled": false` must stay (Tauri's
    native drop handler swallows HTML5 drops on Windows).
- 4c (text channels) is merged (2026-11-12; app only: no backend change, no migration, no server deploy). Results,
  rulings and known items: `docs/plans/2026-11-12-plan-4c-results.md`. M1 with the group done (user, 2026-11-12,
  installer from `6afc010`).
  - The dot on the text channel on screen follows `countsAsRead` (user, 2026-11-12): at the end with the window
    visible, no dot (no blink before the read is posted); scrolled up, window hidden or full screen, a dot.
    `ChatView` reports `onAtEnd`; Shell builds `ShownRead` for `sidebarTextChannels`.
  - Apps from 4b and older list only voice and ignore text channels: the user creates the first real text channel
    after the friends update.
- 4d (mentions, mute, notifications) is merged and deployed (2026-11-12; migration `0005`, backup
  `backend\data\main\app.db.2026-11-12-before-0005`). Results, rulings and known items:
  `docs/plans/2026-11-12-plan-4d-results.md`. M1 with the group done (user, 2026-11-12, installer from `d803c23`:
  all ok).
  - The server computes mention counts (D2): `mention_count` only to that person's connections, only when it changed;
    `hello_ok.mentions` / `hello_ok.muted` are the truth after a reconnect. Mute is `POST /api/channels/{id}/mute`.
  - Notifications: `tauri-plugin-notification =2.8.1` from Rust only (no npm package, no capability, no CSP change).
    Toast checks by agents run with `NIGHTJAR_NOTIFY_DRY_RUN=1` (only logs `notify (dry run): channel {id}`); a real
    toast needs the user's ok, and only the user clicks it.
  - A toast click never calls tao's `set_focus` (it can `SendInput` a left Alt into a game in front; user,
    2026-11-12): `tray::show_main_without_focus` shows, unminimizes, asks with a plain `SetForegroundWindow` and, when
    refused, flashes with `FlashWindowEx` (tao's `request_user_attention` silently does nothing there). A guard test
    in `notify.rs` keeps it so. The tray "Abrir" keeps `show_main`.
  - Release builds and fresh test binaries hit Windows App Control (`os error 4551`) often: build the installer in a
    fresh `CARGO_TARGET_DIR` and remove the blocked build script, proc-macro DLL or crate output, then build again.
- 4e (link previews) is merged and deployed (2026-11-12; migration `0006`, backup
  `backend\data\main\app.db.2026-11-12-before-0006`). Results, rulings and known items:
  `docs/plans/2026-11-12-plan-4e-results.md`. M1 with the group done (user, 2026-11-12, installer from `8d0b49a`:
  all ok).
  - The home server now fetches the links people post (from the home IP). The policy in `main.rs` is
    `FetchPolicy::public()` only, pinned by a guard test; `FetchPolicy::local_test` exists only for the test harness.
  - TLS: `reqwest` with `rustls-no-provider` plus `rustls` with `ring` (D1 = A, user, 2026-11-12). The feature unifies
    onto `livekit-api`'s `reqwest`, so `install_crypto_provider()` (`backend/src/lib.rs`) must run before any
    `reqwest::Client` is built: `main`, `LiveKitMedia::new`, `Fetcher::new` and the test harnesses call it.
  - The SSRF list (spec "Link previews (4e)") includes `fec0::/10`, `64:ff9b:1::/48` and `::/8` (user, 2026-11-12);
    embedded IPv4 is judged as IPv4 before `::/8`. A preview's 24 h reuse rewrites the image through `.part` and a
    rename, never a file-copy call (Windows keeps the old modification time and the hourly sweep would remove it).
  - Preview failures log `link preview failed: message {id}, host {host}, reason {code}`, never the URL.

## Call sounds (merged 2026-11-13)
- Spec "Call sounds" (under Voice); plans and results: `docs/plans/2026-11-12-plan-call-sounds.md`,
  `docs/plans/2026-11-13-plan-call-sounds-kind.md`, `docs/plans/2026-11-12-plan-call-sounds-results.md` (M1 ok, user).
  App only. Ten sounds, Web Audio, no asset; "Tipo de som": "Madeira" (default) or "Poleiro" (the same with a chirp).
  Every sound plays at once, never held back (user, 2026-11-12).
- The sound when someone starts or stops watching my share was added later, in 0.2.2 (see "0.2.2").
- Agent checks never play a call sound: `NIGHTJAR_SOUNDS_DRY_RUN=1` (Tauri) and `VITE_NIGHTJAR_SOUNDS_DRY_RUN=1`
  (dev builds only) make the app log `call sound (dry run): {sound}`; `share-clients.ps1` and `ui-shots.ps1` set both.
  A real sound on the user's PC needs the user's ok.
- Windows App Control (`os error 4551`) blocks build scripts in a worktree's fresh cargo cache: run the Rust checks and
  the installer build with `CARGO_TARGET_DIR` set to the main checkout's `app\src-tauri\target`.

## Server backups (plan 5; merged 2026-11-13 `3871531`, running on the definitive backend since 2026-11-13)
- Design `docs/superpowers/specs/2026-11-13-server-backups-design.md`; plan and results
  `docs/plans/2026-11-13-plan-backups.md`, `docs/plans/2026-11-13-plan-backups-results.md`; how-to in `backend/README.md`, "Backups".
- Decided (user, 2026-11-13): the backend backs up itself (startup + hourly check), daily, 30 copies; `VACUUM INTO` +
  `quick_check`; uploads copied once each; destination a OneDrive folder marked online-only; no encryption (accepted
  risk: chat and password/session hashes in the user's OneDrive).
- `--backup-now` and `--restore` never migrate. Restore never deletes: it renames the database and the uploads dir to
  `*-before-restore`. Restores by agents run only on the test database.
- The `[backup]` section is optional; both git-ignored configs have one (definitive: `OneDrive\Nightjar\backups`;
  test: `./data/e2e/backups`). A marker file ties a backup folder to one data dir: never point both stacks at one folder.
- Before a migration deploy, `--backup-now` (new binary, beside the running server) can take the place of the manual
  `app.db.<date>-before-000x` copies; the user decides when to switch.
- OneDrive was installed on 2026-11-13, only for the backups. The user's Documents, Desktop and Pictures are not in
  OneDrive and must stay out: the repo lives in `Documents\www`, and moving it changes the data dir and the marker.

## Updater (plan 5a; merged 2026-11-13)
- Self-updater (`tauri-plugin-updater =2.14.1`) from the public repo `jpst-dev/nightjar-releases`; endpoint
  `https://github.com/jpst-dev/nightjar-releases/releases/latest/download/latest.json`. Results, rulings and checks:
  `docs/plans/2026-11-13-plan-5a-results.md`.
- The updater acts only in an installed build (`not installed` otherwise); every harness script sets
  `NIGHTJAR_UPDATER_OFF=1`.
- The plugin's own exit to run the installer is the one accepted exception to the quit path (leave call, `quit_now`,
  `app.exit(0)`).
- Releases are published only by the user with `deploy/release.ps1`; the server goes first. `-BuildOnly` is for anyone.
- The build remaps the profile path (`CARGO_ENCODED_RUSTFLAGS`, `--remap-path-prefix`); the script refuses a `patio.exe`
  with `Users\` in it.
- `serde_json =1.0.154` added (user-approved): `generate_context!` needs it once `tauri.conf.json` has a `plugins` block.
- The real signing key lives with the user (`%USERPROFILE%\.tauri\nightjar-updater.key`, key id 29CE5FC990244927); agents
  never touch it.
- End-to-end checks: `app/scripts/update-check.ps1` with `tauri.updtest.conf.json` (identifier
  `dev.jpst.voiceapp.updtest`, own profile and endpoint).
- The friend-PC probe gate was skipped (user, 2026-11-13; 5a results, Task 10). The probe prerelease `probe-0.0.2` is
  still published; deleting it is the user's call.
- The last tried version is the global `update.v1` (not per server), saved only right before an install.
- Dev fake: `VITE_NIGHTJAR_UPDATE_FAKE=<version>` fakes an available update in dev builds outside Tauri only (its
  install only logs).
- Decided: the updater keeps the plugin's default rustls. Native TLS would save 477 793 bytes (2 454 266 vs 2 932 059),
  but it adds crates and has no end-to-end check. The user delegated the call ("faça o que achar melhor", 2026-11-13).
- Agent checks that need the update screens use the dev fake plus a version_mismatch injected over CDP; no server
  change is needed (results, "Visual checks after the merge").
- 0.2.0 (published 2026-11-13) is flagged by Defender as `Trojan:Win32/Bearfoos.A!ml`.
  - It is a machine-learning false positive on an unsigned build: older and same-day builds scan clean.
  - It was submitted to Microsoft. Don't hand it out.
  - `release.ps1` now scans every installer with Defender (`defender-scan.mjs`) and refuses a flagged one.
  - Code signing (Certum Open Source, an individual's certificate) waits for the open-sourcing; Azure Artifact
    Signing accepts individuals only in the USA and Canada.
- `release.ps1` runs in Windows PowerShell 5.1: native output (git, gh) is read as UTF-8, or the non-ASCII profile path
  breaks `CARGO_TARGET_DIR` (os error 5).

## 0.2.2 (profiles, server identity, share viewers; merged 2026-11-13 `215c97d`, server deployed 2026-11-13)
- Spec "Profiles, server identity and share viewers"; plan `docs/plans/2026-11-13-plan-0-2-2-profiles.md`; results, visual
  checks, deploy runbook and pending list `docs/plans/2026-11-13-plan-0-2-2-results.md`. Migration `0008`.
- Tables: `profile_images` (avatars and the server icon, 256x256 PNG/JPEG/WebP, at most 256 KiB, never GIF; files in the
  uploads dir, the sweep also drops rows nobody references) and `server_settings` (name, icon). `users.display_name` and
  `users.avatar`. A shown name is `shownName` (display name, else login); mentions and the picker's insert stay on the login.
- Lock order: voice presence lock, then the viewers lock, never the reverse; no `.await` under either.
- Share viewers (`viewers.rs`): per person, a closed connection lingers 15 s (`GRACE`); `quiet` for 3 s after a share starts and
  60 s after the server starts (no sound then). The app sends `watching` from its watched list, not from subscription state.
- Deployed 2026-11-13 (user ok) by the results file's runbook: migration `0008`; backups `backend\data\main\app.db.2026-11-13-before-0008`
  and a `--backup-now` copy taken with the old binary. Only the backend was restarted (LiveKit kept running). A startup right
  after `--backup-now` logs no backup line (the copy is not due yet). The app release (`deploy/release.ps1`) stays with the user.
- The compact call band shows no eye (user, 2026-11-13: stays so in 0.2.2). The server icon falls back to the logo tile on a
  broken file (`ServerIcon`). Below 1000 px with the people column open, the dock tightens its padding and the microphone and
  audio buttons are icons only (their text stays for screen readers; user, 2026-11-13); seen at 960x600 with 0, 1 and 2
  viewers (results, "Checks after merging `main`"). Viewer sounds play only in the app with the live share.
- The app 0.2.2 is published (`v0.2.2`, 2026-11-13, by the user); the user tested it after the release: all ok.

## 0.2.3 cleanup (merged 2026-11-13 `6d28ebb`; app only, released as 0.2.3 on 2026-11-14)
- Plan and results: `docs/plans/2026-11-13-plan-0-2-3-cleanup.md`, `docs/plans/2026-11-13-plan-0-2-3-results.md`. No backend
  change, no migration, no server deploy.
- Below 1096 px with the people column open (`.shell.with-people`), the call split reserves the column's room
  (`margin-right: 220px`) and the share cards go under the perch in a wrapping row, perch and cards centred as one block.
  The 5–6 people case at 960x600 is not checked.
- Admin user rows (`.r.user`) wrap their actions to a second line instead of cutting the name. The "Servidor" card stays in
  place under the crop editor. The crop editor's keys ignore Ctrl/Meta/Alt (`cropKey` in `profile/crop.ts`).
- A profile photo or server icon over the server's limit shows `copy.profile.errors.uploadTooLarge` (provisional text);
  `server_updated` replaces the name field only when it still holds the previous server name (`nextTypedName`).
- Left as they were (pre-existing): the crop editor's title says "Trocar foto" for the server icon too; closing it does
  not return the focus to "Trocar ícone". `ui-shots.ps1`'s size check can read Edge before its 47 px bar shows (results,
  "Harness issue seen"); not fixed yet.

## Test builds ("Nightjar Teste"; merged 2026-11-13, released in 0.2.3)
- Spec `docs/superpowers/specs/2026-11-13-test-build-design.md`; plan and results `docs/plans/2026-11-13-plan-test-build.md`,
  `docs/plans/2026-11-13-plan-test-build-results.md` (M1 ok, user); how-to in `backend/README.md`, "Test builds".
- The user tries `main` before a release with `deploy\test-build.ps1` (anyone, an agent too: clean tree, no key, nothing
  published). It builds "Nightjar Teste" (`tauri.test.conf.json`, identifier `dev.jpst.voiceapp.test`) into the git-ignored
  `deploy\test-builds\`. Only the user installs it; never handed out. Promotion stays `release.ps1` from the same commit.
- It installs beside Nightjar (own folder, WebView2 profile, single instance, toasts; the NSIS running-app check is by full
  path). It talks to the real server with the user's own account; not in a call from both apps at once.
- Its updater is off twice: the identifier gate in `updater.rs` (`TEST_IDENTIFIER`, log `updater: test build`) and a closed
  local endpoint in the test config; a guard test pins both. The tray and window title read the product name.
- `VITE_NIGHTJAR_TEST_BUILD=<short commit>` (set only by the script) shows `TESTE · <commit>` in the title strip;
  `release.ps1` refuses to run with it in the shell or in an `app/.env*` file.
- After a test build `target\release\patio.exe` is the test app: harness scripts that run it need a normal build first.
- Same branch: below 1096 px with no chat on screen (`.shell.people-under-head`, exactly when the stage renders its head),
  the overlaid people column starts under the stage head (89 px); with a chat it keeps 177 px. Stage banners then leave
  the column's room (`min(560px, calc(100% - 220px))`).

## Call row (merged 2026-11-14; app only, released in 0.2.3)
- Design `docs/superpowers/specs/2026-11-13-call-row-design.md` (option C2, user, 2026-11-13). Plan and results:
  `docs/plans/2026-11-13-plan-call-row.md`, `docs/plans/2026-11-13-plan-call-row-results.md` (M1 ok, user,
  2026-11-14, test build from `f2151a3`). App only.
- In a call the call band shows only above my room's chat. A text channel or another room's chat (layout `stage-in-call`)
  gets its out-of-call head with no connection mark, and my room's chat button sits before the X.
- During a call `.me-bar` gets the call row on top (`CallRow`), in this order:
  - the connection and the room, stacked;
  - then share, noise and leave.

  The row is the only `role="status"` for the connection only in `stage-in-call` (elsewhere a head or the band has it).
- `applyNoiseMode` (`voice/apply-settings.ts`) is the only way outside Settings to change the noise mode live. It saves
  `settings.v1.noiseMode` and applies it to the call's Mic.

## Person menu and voice moderation (merged 2026-11-14 `93a95b8`; server deployed 2026-11-14, app released in 0.2.3)
- Design `docs/superpowers/specs/2026-11-14-person-menu-design.md`; plan and results `docs/plans/2026-11-14-plan-person-menu.md`,
  `docs/plans/2026-11-14-plan-person-menu-results.md` (LiveKit probe, Task 12 checks, findings, release items). Migration `0009`.
- The M1 is still pending (user, 2026-11-14): 0.2.3 shipped without it. Its list is in the results, "Not checked here / for
  the manual test (M1)"; until then the person menu counts as checked only headless.
- Every moderation check goes through one function: `can_moderate(&User)` (backend) and `canModerate(u)` (app), both
  `is_admin` until roles exist.
- The UI's locks and red marks come from the `User` flags (`server_muted`, `server_deafened`); media actions come only from the
  local LiveKit permission (`ParticipantPermissionsChanged`). Mic blocked = muted or deafened, and it also drops share audio
  (token and `update_participant`); a running share does not get its audio back.
- After an undeafen the app never re-watches shares by itself (the person clicks "Assistir"); on deafen it unsubscribes
  watched shares explicitly, because LiveKit resubscribes whatever is still `desired`.
- Own mute/deafen marks beside names are grey (`--muted`); server marks are `--danger` with the class `server` (channel
  list, people column, perch badge).
- A move is asked of the person's app (`voice_move`); the backend removes them from the old room after 10 s if they
  are not in the target.
- The reconcile never restores permissions when the flags read fails: it skips the correction for that pass.
- Deployed 2026-11-14 (user ok): migration `0009`; backups `backend\data\main\app.db.2026-11-14-before-0009` and a
  `--backup-now` copy taken with the old binary. Only the backend was restarted. Binaries older than `93a95b8` do not start
  on a database with `0009` (rollback = restore the backup).

## New-friend kit (merged 2026-11-14 `ef1dd05`; app only)
- Design `docs/superpowers/specs/2026-11-14-friend-kit-design.md` (provisional decisions wait for the user's review); plan
  and results `docs/plans/2026-11-14-plan-friend-kit.md`, `docs/plans/2026-11-14-plan-friend-kit-results.md`.
- "Copiar convite" copies a pt-BR message (`ui/invite-message.ts`): the address comes from the current origin and goes only
  in that message, never on a public page. The public guide draft is `docs/releases-repo/README.md` (no IP, no `ts.net`
  name, no real names); the user publishes it.
- The account rules in `ui/auth-rules.ts` mirror `validate_username` / `validate_password` in `backend/src/auth/mod.rs`:
  change both together. The backend stays the authority; "Entrar" never judges a username.

## Audit run (2026-11-14; merged into `main`, not released)
- Audit `docs/plans/2026-11-14-ux-audit.md`; run report `docs/plans/2026-11-14-orchestrator-report.md`. Each item has its
  spec (`docs/superpowers/specs/2026-11-14-*-design.md`) and results; decisions not marked "user" are
  (orquestrador, provisional, 2026-11-14) and wait for the user's review.
- Backend deployed 2026-11-14 (user ok; no migration; `--backup-now` first): session renewal, admin password reset, login
  race fix. The app release stays with the user.
- Listen-only: a Mic start failure never fails a join (`voice/mic-problem.ts`, `ui/listen-only.ts`).
- `audio.v1` (global) holds the person's own mute/deafen. A rejoin happens only after a drop or a server restart, within
  120 s, never on app start, always with the saved mute (user, 2026-11-14) (`voice/rejoin.ts`).
- Sessions renew on use (one write a day); config refuses `session_ttl_days < 2`.
- `POST /api/users/{id}/reset-password`: admin only, never an admin or a disabled user; the temporary password is shown
  once. Login and change-password re-check the stored hash (and the session) inside their `BEGIN IMMEDIATE` write.
- Room rows use `textChannelDot` (the unread dot in the room's chat button); the tray keeps three states (user, 2026-11-14).
- `micNudge.v1` (global) decides the first-login "Testar microfone" nudge from `session.v1` / `settings.v1` at app start;
  `ui-shots.ps1` and `share-clients.ps1` seed it `done` (`-KeepMicNudge` keeps it).
- `open_mic_settings` opens only `ms-settings:privacy-microphone`; agent checks set `NIGHTJAR_MIC_SETTINGS_DRY_RUN=1`.
- Autostart (user, 2026-11-14: on by default, hidden in the tray, never taking the focus; `Win32_System_Registry`
  approved): `HKCU\...\Run\Nightjar` = `"<exe>" --autostart`, written only by the installed real identifier; the registry
  (with `StartupApproved\Run`) is the truth; marker `%LOCALAPPDATA%\dev.jpst.voiceapp\autostart.v1`. A hidden start is
  `visible(false).focused(false)`. Its live test needs the installed app, so it is the user's.
- Global mute/deafen hotkeys (`settings.v1.hotkeyMute` / `hotkeyDeafen`) are served by the PTT hook worker: only during a
  call, one key each, no modifiers, never shared with the PTT key; they call the buttons' own paths. Live-tested
  2026-11-14 with `ptt-input.ps1` (user ok).
- The first close-to-tray shows one silent toast (marker `tray-notice.v1` beside `autostart.v1`; installed builds only;
  `NIGHTJAR_NOTIFY_DRY_RUN=1` logs `notify (dry run): tray notice`).
- Mic return (D6): the saved choice (`settings.v1.inputDeviceId` + `inputDeviceLabel`) is never overwritten by a fallback;
  the chosen mic comes back by id, or by one same-named device not listed when it went missing (`voice/mic-return.ts`),
  never sooner than 5 s after its capture ended, through `createInputSwapper.toChosen` (a person's pick wins). Late
  setting steps read the store's current settings (`latest()`), never a click-time copy.
- `stop-local.ps1` also stops LiveKit: agent checks that only switch databases stop and start the backend process itself.
