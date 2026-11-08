# Plan 1 — Media-Path Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove, on the real stack and with two machines, that voice and screen share work end to end (LiveKit on Windows + Tailscale + Tauri/WebView2), and collect the measurements and answers the spec's risk-1 checklist asks for.

**Architecture:** Throwaway code under `spikes/media-path/`. LiveKit server runs natively on the host PC. A tiny Node token + WebSocket-echo server stands in for the future Rust backend. `tailscale serve` provides HTTPS/WSS for both. A minimal Tauri 2 app (single page, no framework) uses `livekit-client` to join a room, publish the mic and share the screen, and shows WebRTC stats. Results go to a report that feeds the open decisions.

**Tech Stack:** LiveKit server 1.13.x (Windows amd64), Tailscale for Windows, Node 26 (`livekit-server-sdk`, `ws`), Tauri 2 + Vite + TypeScript, `livekit-client` 2.x.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` (section "Known risks", item 1)

## Global Constraints

- Spike code is **throwaway**: no tests beyond the verification steps below, not reused by later plans without going back through design (spec + brainstorming rule).
- Windows 10/11 only; commands are PowerShell.
- Code, identifiers and commits in English; the spike UI can be English (pt-BR applies to the real app).
- **Ask the user before:** installing any tool (Rust/rustup + MSVC Build Tools, Tailscale, LiveKit), adding npm packages, creating firewall rules, enabling HTTPS in the tailnet, `git init`, and every commit.
- LiveKit config values (from spec): `rtc.use_external_ip: false`, `rtc.node_ip: <host Tailscale 100.x IP>`, `rtc.tcp_port: 7881`, `rtc.udp_port: 7882` (UDP mux; no `port_range_*`), main port `7880` bound behind the proxy.
- `tailscale serve` layout (from spec): HTTPS 443 → token/WS server `http://127.0.0.1:3000`; HTTPS 8443 → LiveKit `http://127.0.0.1:7880`.
- Share quality: 1920×1080 at 30 or 60 fps, chosen in the app's own dialog **before** `getDisplayMedia`; codec H.264.
- Tauri origin stays the default `http://tauri.localhost` (`useHttpsScheme: false`).

## Review Focus

1. Second machine on a different network (not the same LAN) — media must still connect via the 100.x address; test it that way, not on the home Wi-Fi.
2. Sharer closes the shared window or uses the system "stop sharing" control — the app must unpublish cleanly and the viewer must not freeze on the last frame.
3. User cancels the system picker — no unhandled promise rejection, the app returns to idle (Task 4 step 6).
4. The app is opened before the server/tunnel is up — clear connection error, retry works without restarting the app.
5. Viewer joins after the share already started — they still see the share (late subscribe).

---

### Task 0: Prerequisites and workspace

**Files:**
- Create: `.gitignore` (root): `node_modules/`, `target/`, `dist/`, `spikes/**/livekit/bin/`, `*.local.*`, `.env*`

- [ ] **Step 1:** Ask the user to approve installing: rustup (stable, `x86_64-pc-windows-msvc`) + Visual Studio Build Tools "Desktop development with C++"; Tailscale for Windows; LiveKit `livekit_1.13.11_windows_amd64.zip` (or newer 1.13.x). Ask whether to `git init` the repo.
- [ ] **Step 2:** After approval, install them. Verify:
  Run: `rustc --version; cargo --version; tailscale version`
  Expected: three version lines, no errors.
- [ ] **Step 3:** Unzip LiveKit to `spikes/media-path/livekit/bin/`. Verify:
  Run: `& .\spikes\media-path\livekit\bin\livekit-server.exe --version`
  Expected: `livekit-server version 1.13.x` (if the executable has another name, use it and update this plan).
- [ ] **Step 4:** Sign in to Tailscale on the host and on the second machine (a friend's PC on another network). Verify:
  Run: `tailscale status` on both
  Expected: both devices listed; note the host's 100.x IP and MagicDNS name (`<host>.<tailnet>.ts.net`).
- [ ] **Step 5 (if git approved):** `git init`, add `.gitignore`, `docs/`; ask, then commit `chore: initial docs and gitignore`.

### Task 1: LiveKit server on the host

**Files:**
- Create: `spikes/media-path/livekit/livekit.yaml`
- Create: `spikes/media-path/livekit/run.ps1` (starts the server with this config)

**Interfaces:**
- Produces: LiveKit at `http://127.0.0.1:7880`; API key `devkey`, secret from `livekit.local.yaml` override or env var `LIVEKIT_KEYS` (never committed).

- [ ] **Step 1:** Write `livekit.yaml`:
  ```yaml
  port: 7880
  rtc:
    tcp_port: 7881
    udp_port: 7882
    use_external_ip: false
    node_ip: 100.x.y.z   # host Tailscale IP from Task 0
  # keys supplied via LIVEKIT_KEYS="devkey: <secret>" in run.ps1's environment
  logging:
    level: info
  ```
- [ ] **Step 2:** Start it with `run.ps1`. Verify:
  Run: `curl.exe -s http://127.0.0.1:7880`
  Expected: `OK`
- [ ] **Step 3:** Ask the user, then add inbound Windows Firewall rules (Admin PowerShell), scoped to the LiveKit executable and the Tailscale interface:
  `New-NetFirewallRule -DisplayName "LiveKit RTC TCP" -Direction Inbound -Protocol TCP -LocalPort 7881 -Program <abs path>\livekit-server.exe -InterfaceAlias Tailscale -Action Allow`
  and the same for `UDP` / `7882` ("LiveKit RTC UDP"). No rule for 7880 (reached only via the proxy).
  Verify: `Get-NetFirewallRule -DisplayName "LiveKit RTC*" | Select DisplayName, Enabled` → both `True`.
  **Amended 2026-11-07:** Windows' first-run "allow access" prompt had added two broad rules for the same executable (any port/interface, Public profile), and LiveKit listened on LAN/public IPv6. Fix: `firewall.ps1` also removes every other rule for `livekit-server.exe` and lists what remains (expected: only the two rules above); `livekit.yaml` sets `bind_addresses: [127.0.0.1]` and `rtc.ips.includes: [100.64.0.0/10, fd7a:115c:a1e0::/48]`. Verify listeners: `Get-NetTCPConnection -State Listen -OwningProcess (Get-Process livekit-server).Id` → `127.0.0.1:7880`, `:::7881`; `Get-NetUDPEndpoint …` → 7882 only on the 100.x and `fd7a:` addresses.

### Task 2: Token + WebSocket echo server (stand-in backend)

**Files:**
- Create: `spikes/media-path/token-server/package.json` (deps: `livekit-server-sdk`, `ws` — ask before installing)
- Create: `spikes/media-path/token-server/server.mjs`
- Create: `spikes/media-path/token-server/ws-check.mjs` (CLI WS client for verification)

**Interfaces:**
- Produces: `GET /token?identity=<string>&room=<string>` → `200 {"token": "<jwt>"}`; `GET /ws` upgrades to a WebSocket that echoes every text frame; `GET /health` → `200 ok`. Listens on `127.0.0.1:3000`. Sends `Access-Control-Allow-Origin: http://tauri.localhost`.

- [ ] **Step 1:** Implement `server.mjs` with Node's `http` + `ws`. Token: `new AccessToken('devkey', secret, { identity, ttl: '10m' })`, grant `{ roomJoin: true, room, canPublish: true, canSubscribe: true, canPublishSources: [MICROPHONE, SCREEN_SHARE, SCREEN_SHARE_AUDIO] }`, return `await toJwt()`. Reject missing `identity`/`room` with `400`.
- [ ] **Step 2:** Verify locally:
  Run: `curl.exe -s "http://127.0.0.1:3000/token?identity=a&room=test"`
  Expected: JSON with a `token` string of three dot-separated parts.
  Run: `curl.exe -s -o NUL -w "%{http_code}" "http://127.0.0.1:3000/token?room=test"`
  Expected: `400`
- [ ] **Step 3:** `ws-check.mjs <url>` connects, sends `ping-<timestamp>`, exits 0 if the same text comes back within 3 s, else exits 1. Verify:
  Run: `node ws-check.mjs ws://127.0.0.1:3000/ws; $LASTEXITCODE`
  Expected: `0`

### Task 3: HTTPS/WSS through `tailscale serve`

**Files:**
- Create: `spikes/media-path/tailscale/serve.ps1` (the two serve commands)
- Create: `spikes/media-path/tailscale/cert-expiry.ps1` (prints the certificate's NotAfter for a host:port)

- [ ] **Step 1:** Ask the user to enable HTTPS certificates in the tailnet admin console (DNS → HTTPS). Then run:
  `tailscale serve --bg --https=443 http://127.0.0.1:3000`
  `tailscale serve --bg --https=8443 http://127.0.0.1:7880`
  Verify: `tailscale serve status` lists both. If 8443 is refused, use `--https=10000` and update `livekit` URL in Task 4.
- [ ] **Step 2:** From the **second machine**: `curl.exe -s https://<host>.<tailnet>.ts.net/health` → `ok`; `curl.exe -s https://<host>.<tailnet>.ts.net:8443` → `OK`.
- [ ] **Step 3 (checklist: WebSocket through serve):** From the second machine (copy `ws-check.mjs`):
  Run: `node ws-check.mjs wss://<host>.<tailnet>.ts.net/ws; $LASTEXITCODE`
  Expected: `0`. LiveKit signaling over WSS is proven in Task 5 (room join).
- [ ] **Step 4 (checklist: cert renewal):** `cert-expiry.ps1` opens a TLS connection with `System.Net.Security.SslStream` and prints `NotAfter`. Record issuer and expiry date in the results. Search Tailscale docs/changelog/GitHub issues for how `serve` renews; record the source. Restart the host and confirm `tailscale serve status` still lists both routes (persists with `--bg`).

### Task 4: Minimal Tauri spike app

**Files:**
- Create: `spikes/media-path/app/` via `npm create tauri-app@latest` (template: vanilla TypeScript, Vite) — ask before running
- Modify: `spikes/media-path/app/index.html`, `src/main.ts`
- Create: `spikes/media-path/app/src/share.ts`, `src/stats.ts`

**Interfaces:**
- Consumes: Task 2 `/token` via `https://<host>.<tailnet>.ts.net/token`; LiveKit at `wss://<host>.<tailnet>.ts.net:8443`.
- Produces (internal to the spike):
  - `startShare(opts: { fps: 30 | 60; contentHint: 'detail' | 'motion'; systemAudio: boolean }): Promise<void>`
  - `stopShare(): Promise<void>`
  - `switchFps(fps: 30 | 60): Promise<{ ok: boolean; error?: string }>`
  - `collectStats(): Promise<StatsSnapshot>` where `StatsSnapshot = { role: 'sharer' | 'viewer'; fps: number | null; freezeCount: number | null; qualityLimitationReason: string | null; encoderImplementation: string | null; powerEfficientEncoder: boolean | null; codec: string | null; bitrateKbps: number | null }`

- [ ] **Step 1:** UI: server host field, name field, room `test`, buttons Join / Leave / Share / Stop / Switch 30↔60, a stats panel refreshed every 1 s, a log area. Join: fetch token, `room.connect(livekitUrl, token)`, `setMicrophoneEnabled(true)` (mono, DTX default), auto-subscribe on.
- [ ] **Step 2:** Share dialog (own HTML dialog, shown **before** the picker): fps 30/60, contentHint detail/motion, "include system audio" checkbox.
- [ ] **Step 3:** `startShare` calls `navigator.mediaDevices.getDisplayMedia` directly with `video: { width: 1920, height: 1080, frameRate: fps }`, `audio: systemAudio ? { restrictOwnAudio: true } : false`, `systemAudio: 'include'`; sets `videoTrack.contentHint`; publishes with `localParticipant.publishTrack(track, { source: Track.Source.ScreenShare, videoCodec: 'h264', simulcast: false, screenShareEncoding: { maxFramerate: fps, maxBitrate: fps === 60 ? 8_000_000 : 5_000_000 } })`; publishes audio (if any) as `ScreenShareAudio`. Listens for the track's `ended` event → `stopShare()`.
- [ ] **Step 4:** `switchFps` = `mediaStreamTrack.applyConstraints({ frameRate: fps })` then `sender.getParameters()` → set `encodings[0].maxFramerate` and `maxBitrate` → `sender.setParameters()`. Returns `{ ok: false, error }` on any rejection. Log the published track SID before and after (must be unchanged = no republish).
- [ ] **Step 5:** `collectStats` reads `localTrack.sender.getStats()` (outbound-rtp: `framesPerSecond`, `qualityLimitationReason`, `encoderImplementation`, `powerEfficientEncoder`, bytes → kbps) for the sharer and `remoteTrack.receiver.getStats()` (inbound-rtp: `framesPerSecond`, `freezeCount`) for viewers; codec from the linked `codec` stats entry.
- [ ] **Step 6:** Error paths (Review Focus 3, 4): picker cancelled (`NotAllowedError`) → log "share cancelled", stay idle; connect failure → show error, Join stays clickable.
- [ ] **Step 7:** Build and run on the host: `npm run tauri dev`. Verify: the window opens at `http://tauri.localhost` (log `location.origin`), Join connects to room `test`, log shows "connected".
- [ ] **Step 8:** Build an installer for the second machine: `npm run tauri build`; copy the NSIS installer from `src-tauri/target/release/bundle/nsis/`.

### Task 5: Two-machine test session

**Files:**
- Create: `docs/plans/2026-11-07-plan-1-spike-results.md` (one section per checklist item: result ✅/❌, evidence, notes)
- Create: `spikes/media-path/measure.ps1` (param `-Label`; CIM sampling described in step 5)

- [ ] **Step 0 (solo encoder check, host only — added 2026-11-07):** Install both variants (`app` = default, `app-flags` = `WebRtcAV1HWEncode` + `PlatformH264CbpEncoding`). In each, press **Diagnose encoders** and save the log (codecs, fmtp lines, `supported/smooth/powerEfficient` at 1080p30/60). Then open **both variants at once**, join `test` with different names; one shares, the other watches (so dynacast keeps the layer on). For each variant as sharer and each codec (H.264, AV1, H.265), record from the sharer stats: `codec` + fmtp, `encoderImplementation`, `powerEfficientEncoder`, `fps`, `bitrateKbps`, `qualityLimitationReason`; and whether sharer fps/bitrate stay non-null while the other window watches (dynacast confirmation; compare with watcher closed/unsubscribed).
  **Purpose:** identify the encoder per variant/codec and confirm dynacast only. **Not valid for CPU/encoder load** (both decode and encode run on the same machine, plus a second WebView2) — CPU and `measure.ps1` stay in step 5 with the friend.
- [ ] **Step 1 (voice):** Both machines join `test`. Expected: each hears the other; LiveKit log shows ICE candidates with the 100.x address (checklist: `node_ip`); speaking with the mic open, then silent → sharer's audio bitrate drops (DTX).
  **Echo cancellation:** one side uses **speakers** (no headset) at normal volume, the other a headset. The headset side talks for 30 s, including overlapping speech (both talking at once). Expected: the headset side does **not** hear their own voice coming back. Record: echo none / faint / clear, whether double-talk cuts the speaker side's voice, and repeat with the roles swapped if the friend has speakers too.
- [ ] **Step 2 (picker):** Host shares a **window**, then the **whole screen**. Record: does WebView2 show a picker, a permission prompt, or nothing? Does window share work?
- [ ] **Step 3 (codec/encoder):** During share record `codec` (expect H.264) and `encoderImplementation` / `powerEfficientEncoder` (hardware vs software). Set contentHint `detail` then `motion` and note visible difference.
- [ ] **Step 4 (system audio):** Whole-screen share with system audio on, a video playing on the host, and the second machine talking. Record: does the viewer hear the host's video audio? Does the viewer hear **their own voice echoed back** (i.e., did `restrictOwnAudio` fail)? Repeat with a window share and record whether any audio is offered.
- [ ] **Step 5 (30 vs 60 with a game):** Host runs a game, shares at 30 then at 60 fps, 2 minutes each. On the host run `spikes/media-path/measure.ps1 -Label 30fps` (then `-Label 60fps`), which writes `measure-<label>.csv`.
  `Get-Counter` is **not** used: its counter paths are localized and fail on this pt-BR Windows ("O objeto especificado não foi encontrado"). `measure.ps1` uses CIM classes, whose names don't depend on locale (verified on the host):
  - CPU: `Win32_PerfFormattedData_PerfOS_Processor` where `Name='_Total'` → `PercentProcessorTime`.
  - GPU video encode: `Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine`, sum `UtilizationPercentage` over instances whose `Name` matches `engtype_Video` but not `Decode` (this GPU exposes `Video Codec 0` / `Video Codec Engine`, not `VideoEncode`; vendor naming varies). Also log the `3D` engine total (game load).
  - Sample every 10 s, 12 samples; columns: `timestamp,cpu_pct,gpu_video_pct,gpu_3d_pct`.
  Plus the game's own fps (in-game counter or overlay). On the viewer record `fps`, `freezeCount`, `qualityLimitationReason` from the stats panel. Write a table: fps setting × host CPU% × encoder% × game fps × viewer fps × freezes.
- [ ] **Step 6 (mid-share switch):** While sharing at 30, press Switch → 60 and back. Record: `ok`, whether viewer fps changes, whether the track SID stayed the same, whether the viewer saw a freeze or blank. Note how much of `switchFps` bypassed `livekit-client` APIs (the cost to report).
- [ ] **Step 7 (Review Focus):** stop sharing from the system "stop sharing" control; viewer joins after share already running; start the app with `token-server` stopped, then start it and retry. Record each.
- [ ] **Step 8:** Fill every section of the results file. Ask, then commit spike code + results: `spike: media path proof and measurements`.

### Task 6: Report and decision inputs

**Files:**
- Modify: `docs/plans/2026-11-07-plan-1-spike-results.md` (add "Decisions needed" section)
- Modify: `docs/plans/2026-11-07-roadmap.md` (status of plan 1)

- [ ] **Step 1:** Summarize for the user, item by item: what worked, what failed, measured numbers.
- [ ] **Step 2:** Present the decision on mid-share fps switching with its measured cost (works? SDK-supported or bypass? visible glitch?) — the user decides.
- [ ] **Step 3:** Recommend spec changes required by failures (e.g. system audio off by default, different HTTPS port, fallback codec). Do not edit the spec without the user's approval.
- [ ] **Step 4:** Mark plan 1 done in the roadmap; ask, then commit `docs: spike results and roadmap update`.
