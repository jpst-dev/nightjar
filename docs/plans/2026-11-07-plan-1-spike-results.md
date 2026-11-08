# Plan 1 — Media-Path Spike Results

Plan: `docs/plans/2026-11-07-plan-1-media-path-spike.md`
Host: Windows 11 pt-BR, AMD Radeon RX 9070 XT, WebView2 157.0.4341.42,
LiveKit 1.13.11, Tailscale 1.104.5, livekit-client 2.23.0.

Status legend: ✅ confirmed · ⚠️ partial / caveat · ❌ failed · ⏳ pending

## Task 6 — Report and decisions (2026-11-08, spike closed)

**The spike is closed without the measurement session (user decision, 2026-11-08):**
plan 2 is nearly done and plan 3 comes next; what was not measured is observed in
real use (list below). The runbook's remaining blocks (A, B, C, D2/D3) were not run.

### What worked
- **Stack:** LiveKit 1.13.11 native on Windows; `tailscale serve` HTTPS/WSS for the
  token server (443) and LiveKit signaling (8443), persists across reboots; media on
  Tailscale addresses only (after the firewall/bind fix). Friend on another network:
  voice and screen share both ways, over DERP and over a direct path.
- **Voice:** works both ways. Real-use feedback: mic too sensitive (keyboard,
  background noise and fan come through) → noise gate etc. for the plan 3 spec
  (roadmap, "Voice/volume additions").
- **Screen share in WebView2:** own dialog, then the system picker; full screen and
  window both work, no permission prompt (D1). Software encoding: OpenH264 (H.264)
  and libaom (AV1).
- **Real use, friend → host, AV1 movie, ~20 min:** smooth, ~3.2 Mbps at 24 fps,
  1920×1080, 2 keyframes in 14192 frames, no PLI/FIR; freezeCount 51 with no visible
  stutter (static scenes; see the freeze caveat).
- **Share audio:** works once the picker's own audio option is on (off by default).
  `restrictOwnAudio` keeps the call voices out. Without `windowAudio`, both full
  screen and window carry the whole system mix minus our app; with
  `windowAudio: 'window'` a window share carries only that window's sound (solo
  test). Raw share audio (no voice processing, stereo, 128 kbps) sounds better than
  the default (E6, solo).
- **Review Focus cases:** stop from the system bar, closing the shared window,
  cancelling the picker, server down + retry without restarting, late join — all ✅
  (F1–F5; F4 solo).

### What failed
- **Hardware H.264** on the host's RX 9070 XT: the AMD MF encoder stalls silently,
  Chromium doesn't fall back → software encoding in v1, encoder watchdog in plan 3.
  (On the friend's RX 9060 XT the hardware encoder worked.)
- **Mid-share 30↔60 switch:** works, but quality is worse → out of v1 (decided
  2026-11-07).
- **Connection errors** show the browser's generic `Failed to fetch` → readable pt-BR
  errors in plan 3.

### Measured numbers (what exists)
- Installer: NSIS 1.46 MiB (target < 15 MB).
- Solo S1 (H.264 60 fps, motion, host only): 5 keyframes in 1574 frames, no loss.
- Solo S2 (window resize): 167 keyframes in 1283 frames — every resolution change
  emits an IDR (H3′ mechanism shown).
- First two-machine session (host → friend, H.264): excess keyframes (29 decoded
  by the friend with 1 PLI); cause not separated (H2 vs H3′).
- AV1 movie above. Path check 2026-11-08: direct path both ways, 7–9 ms.
- **Not measured:** CPU/encoder cost with a game, game fps impact, viewer fps under
  game load (the Task 5 matrix).

### Decisions (user, 2026-11-08)
1. **Screen-share codec: configurable in plan 3; default AV1 (libaom), H.264
   (OpenH264) as the alternative in the settings.** Basis: real use (the 20-min AV1
   movie was smooth at ~3 Mbps with normal keyframes), not the game measurement,
   which was not run. Keep the backup codec on (roadmap carry-over) so a viewer that
   can't decode AV1 still gets video. For plan 2: its `[screen_share] codec` server
   default (`config.example.toml`, now `"h264"`) and the `PENDING-SPIKE` notes should
   follow this decision — a plan 2 change, for the plan 2 session.
2. **Share audio isolation: `windowAudio: 'window'` for window shares**, decided on
   the user's solo test (`window` isolates the window's sound, `system` takes
   everything, `exclude` blocks audio). WASAPI process loopback only as a fallback.
   Confirmation across two PCs → observe in use. (The user also recalls a two-PC movie
   window share with no notification leak — no log; see E5.)
3. **Share audio published raw** (E6): EC/NS/AGC off, `channelCount: 2`,
   `musicHighQualityStereo`, `forceStereo`, DTX/RED off. Voice keeps processing + DTX.
4. **Plan 3 gets a diagnostics panel with "copiar estatísticas"** (same fields as the
   spike's Stats, see below), so problems in real use come with numbers.
5. Earlier: fps only at share start (no mid-share switch); software encoding in v1.

### Observe in real use (not measured)
Each item: what to look at, with the plan 3 diagnostics panel ("copiar estatísticas").

| Item | What to look at |
|---|---|
| **CPU cost with a game** (Task 5 matrix not run) | While sharing a game: game fps with and without the share; Task Manager CPU %; sharer `qualityLimitationReason` (`cpu` = encoder can't keep up) and `qualityLimitationDurations.cpu`; sharer `fps` vs the chosen fps; `frameWidth`/`frameHeight` dropping (resolution adaptation). If AV1 costs too much in a game, switch that user to H.264 in the settings and compare the same fields. |
| **Excess keyframes in the host's H.264 send** (H2 vs H3′ open) | Sharer `keyFramesEncoded` over time against `pliCount`/`nackCount` (rising together → H2, loss on the way) and `qualityLimitationResolutionChanges` (rising together → H3′, resolution changes); viewer `packetsLost`, `keyFramesDecoded`, `pliCount`. Neither rising → encoder by itself. Visible symptom: periodic blur/quality pumping. Also check whether AV1 (the new default) shows it at all. |
| **Echo with speakers** (block C not run) | One person on speakers at normal volume, the other on headset: does the headset side hear their own voice back (none/faint/clear)? Does double-talk cut the speaker side's voice? |
| **detail × motion** (D2/D3 not run) | Same game share with each hint: viewer's sharpness/fluidity impression; sharer `keyFramesEncoded`, `frameWidth`/`frameHeight`, `qualityLimitationReason`, `bitrateKbps`. |
| **Raw share audio across two PCs** (E6 was solo, same PC) | Music/movie shared from one PC to another: muffled? volume pumping? cuts in quiet parts? stereo? Over a real network, also listen for dropouts (no audio stats in the spike panel; plan 3's panel could add audio `packetsLost`/`concealedSamples`). |
| **Friend sharing a game** (block B not run) | Same as "CPU cost with a game", on the friend's PC (RX 9060 XT; there the hardware H.264 encoder worked — check `encoderImplementation`). |
| **`windowAudio: 'window'` across two PCs** | Window share with a notification (e.g. Discord) arriving on the sharer's PC: the viewer must not hear it. If it leaks, check the sharer log (`share request`, `audio getSettings`). |

**Reading caveat (freezes):** in a window share or with static content, `freezeCount`
rises without a problem (the capture only produces frames on change). Read it together
with `packetsLost`, `framesDropped` and what was on screen.

### Diagnostics panel fields (for the plan 3 "copiar estatísticas")
Same as the spike's `stats.ts`: `role`, `fps`, `freezeCount`, `qualityLimitationReason`,
`encoderImplementation`, `powerEfficientEncoder`, `codec` (+ fmtp), `bitrateKbps`;
sharer counters `framesEncoded`, `keyFramesEncoded`, `framesSent`, `packetsSent`,
`frameWidth`, `frameHeight`, `pliCount`, `firCount`, `nackCount`,
`qualityLimitationResolutionChanges`, `qualityLimitationDurations`, and from
`remote-inbound-rtp` `remote.packetsLost`, `remote.fractionLost`, `remote.roundTripTime`
(SFU hop only — the viewer's loss shows only in the viewer's stats); viewer counters
`framesReceived`, `framesDecoded`, `keyFramesDecoded`, `framesDropped`,
`packetsReceived`, `packetsLost`, `jitter`, `totalFreezesDuration`,
`decoderImplementation`, `frameWidth`, `frameHeight`, `pliCount`, `firCount`. Plus the
share log lines (`share request`, `captured …`, `audio getSettings`, `published …`).

### Recommended spec changes (for plan 3, with the user's review; spec not edited)
- Screen-share codec: AV1 default, H.264 alternative in the settings; backup codec on;
  encoder watchdog.
- Share audio: hint for the picker's audio option + message when no audio track came;
  `windowAudio: 'window'` for window shares; full-screen warning that it carries all PC
  sound; share audio published raw.
- Voice/volume additions (noise gate, RNNoise evaluation — new dependency, needs
  approval —, per-participant volume 0–200 %, separate share-audio volume, mic gain).
- Viewer fits any aspect ratio; readable pt-BR connection errors; diagnostics panel.
(All already listed in the roadmap's plan 3 carry-overs.)

### Spike infrastructure: what plan 2 inherits and what can go
Plan 2's backend listens on `127.0.0.1:3100` (not 3000) and its `deploy/livekit/livekit.yaml`
reuses the spike's LiveKit settings plus a webhook to `http://127.0.0.1:3100/livekit/webhook`
(plan 2, Task 10 is gated on stopping the spike servers).

| Piece | Plan 2 | Notes |
|---|---|---|
| LiveKit binary `spikes/media-path/livekit/bin/livekit-server.exe` (1.13.11, git-ignored) | **Inherits** (plan 2 runs it by full path) | Don't delete the folder until the binary moves to a product location (plan 5 / service decision). Moving it breaks the firewall rules (they are tied to the executable path) → rerun the firewall script for the new path (needs approval). |
| `spikes/media-path/livekit/livekit.yaml` | **Replaced** by `deploy/livekit/livekit.yaml` | Same `port 7880`, `bind_addresses: [127.0.0.1]`, `tcp_port 7881`, `udp_port 7882`, `use_external_ip: false`, `rtc.ips.includes` (Tailscale ranges), plus `webhook`. The spike file can go once plan 2's LiveKit runs. |
| `run.ps1` (`--node-ip` from `tailscale ip -4`) | Pattern inherited (plan 2 README has the same command) | Spike script can go. |
| Firewall rules `LiveKit RTC TCP 7881` / `LiveKit RTC UDP 7882` (interface Tailscale, program = the binary above) and `firewall.ps1` | **Inherits the rules** | Keep; the script is the way to recreate them if the binary moves. |
| `tailscale serve` 8443 → `127.0.0.1:7880` | **Inherits unchanged** | — |
| `tailscale serve` 443 → `127.0.0.1:3000` | **Repointed to `127.0.0.1:3100`** (plan 2 Task 10, step 2) | Ask before changing. Once repointed, the spike app stops working (it fetches `/token`). |
| Token server (`token-server/`, port 3000) | **Can be shut down** | Replaced by the backend's voice-token route. |
| LiveKit key pair (`LIVEKIT_KEYS` in `secrets.local.ps1`, `devkey`) | **Inherits the pair** | Backend `livekit.api_key/api_secret` must be the same pair (plan 2 README); keep `secrets.local.ps1` (or move the secret to the backend's `*.local.toml`). |
| HTTPS cert (Let's Encrypt via serve, NotAfter 2027-02-05) | Inherits | Expiry warning < 14 days is in the spec (plan 5). |
| Spike app installers (`app`, `app-flags`) on both PCs | Not used | Can be uninstalled after plan 3's app exists (the spike app is the only client until then). |
| `measure.ps1`, `friend-check.ps1`, `cert-expiry.ps1`, `serve.ps1` | Not used by plan 2 | `measure.ps1` may help the "observe in use" CPU checks; `cert-expiry.ps1` is a reference for plan 5. |

## History — state as of 2026-11-07 (superseded by the Task 6 report above)

> **Update (2026-11-07, later):** steps 1–3 below are done (reboot persistence ✅,
> servers restarted, Task 5 app in two variants) and Task 5 step 0 is done. The
> hardware-encoder investigation is **closed** (cause: the AMD driver's MF H.264
> encoder on the RX 9070 XT; see "Root cause"). **Task 5 decision (user):** software
> encoding — H.264 CBP → OpenH264 on the default build (no flags) is the baseline;
> AV1/libaom is the alternative to measure; the game measurement decides.
> Encoder-lab run with the iGPU disabled: **not recorded** (iGPU was already
> re-enabled when asked; see results). Next: step 4 (friend on the tailnet), then
> Task 6.
>
> **Update (2026-11-07, evening):** friend on the tailnet; voice + share both ways
> OK over a DERP relay (see "Two-machine session"). Since then: Task 3 checks
> from the friend's PC ✅; firewall exposure fixed ✅; second session on a direct
> path OK. Open: excess keyframes host → friend (needs counters); then the Task 5
> game measurement on a **direct** path (or marked "via DERP").

**Git:** branch `spike/media-path` (from `main` @ `9eae8d1`). Commits: `d0171ba`
(token server + LiveKit config), `d215fa7` (Tauri app, firewall/serve/cert/measure
scripts). This results file is **not committed yet**.
Execution ledger: `.superpowers/sdd/2026-11-07-plan-1-media-path-spike/progress.md`
(git-ignored).

**Done**
- Task 0: Rust 1.99.1, VS Build Tools (C++), Tailscale 1.104.5, LiveKit 1.13.11
  (checksum verified) installed; repo initialized. Host on tailnet as `jpst`
  (100.64.0.10), MagicDNS `host.tailnet.ts.net`, HTTPS enabled.
- Task 1: LiveKit config + `run.ps1` (node IP from `tailscale ip -4`); firewall
  rules TCP 7881 / UDP 7882 on interface Tailscale.
- Task 2: token + WS echo server; verified.
- Task 3: `tailscale serve --bg` 443 → :3000, 8443 → :7880; verified **from the
  host only**.
- Task 4: spike app built (NSIS 1.46 MiB); user smoke test OK (connected, mic,
  share 1080p60); found software encoder (OpenH264) and the dynacast pause.

**Open / next steps, in order**
1. **First thing after boot:** `tailscale serve status` must still list both
   routes (443 and 8443) — last item of Task 3 (reboot persistence).
2. Restart the servers (they are not services):
   - `spikes/media-path/livekit/run.ps1` (in its own terminal)
   - `. spikes/media-path/secrets.local.ps1; node spikes/media-path/token-server/server.mjs`
   - Check: `curl.exe -s http://127.0.0.1:7880` → `OK`; `curl.exe -s http://127.0.0.1:3000/health` → `ok`.
3. **Approved, to do next session:** extend the spike app for Task 5 —
   option 0 diagnostics (`RTCRtpSender.getCapabilities('video')`,
   `mediaCapabilities.encodingInfo` per codec), codec selector
   (h264 / av1 / h265), and a second build with
   `additionalBrowserArgs = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --enable-features=WebRtcAV1HWEncode"`
   (needs its own WebView2 data directory).
4. When the friend joins the tailnet: redo Task 3 checks from their machine
   (`/health`, `:8443`, `ws-check.mjs wss://…/ws`), then Task 5 two-machine
   session (voice + echo test with speakers, picker, codec/encoder per codec,
   system audio, 30 vs 60 with a game **while the friend watches**, mid-share
   switch, Review Focus cases).
5. Task 6: report and decision inputs (spec changes; encoder: OpenH264 vs AV1/libaom
   from the game measurement) — user decides. Mid-share switch already decided
   (out of v1); H.264 hardware closed for v1.

**Known gotchas**
- New shells need PATH refresh after the installs:
  `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`.
- `Get-Counter` fails on this pt-BR Windows; use `measure.ps1` (CIM).
- Every commit needs the user's approval.

## Checklist (spec risk 1)

| Item | Status | Evidence / notes |
|---|---|---|
| LiveKit native Windows binary | ✅ | `livekit-server version 1.13.11`; `curl 127.0.0.1:7880` → `OK`. Logs "CPU monitoring unsupported on current platform" → capacity management disabled on Windows (irrelevant for 3–5 users). |
| `tailscale serve` HTTPS → backend + LiveKit | ✅ | Host: `https://host.tailnet.ts.net/health` → `ok`; `:8443` → `OK`. Friend (friend-pc, `tailscale/friend-check.ps1`, direct path): `health ok`, `livekit OK`. |
| WebSocket through `tailscale serve` | ✅ | Host: `ws-check.mjs` → echo. Friend: `friend-check.ps1` → `ws echo ok`; LiveKit signaling over WSS joined both ways. |
| Cert auto-renewal | ⚠️ | Let's Encrypt (YE1), CN `host.tailnet.ts.net`, NotAfter **2027-02-05**, 90 days. Official KB covers only `tailscale cert` (user renews). GitHub [tailscale#21693](https://github.com/tailscale/tailscale/issues/21693) references a background cert refresh loop for serve (#19915); [tailscale#18008](https://github.com/tailscale/tailscale/issues/18008) shows renewal failures are silent → keep the < 14-day expiry warning (spec). |
| Serve persists after reboot | ✅ | After reboot (2026-11-07), `tailscale serve status` still lists `/ → 127.0.0.1:3000` (443) and `:8443 / → 127.0.0.1:7880`; `/health` and `:8443` answer through the tailnet name. |
| `node_ip` = 100.x, firewall | ✅ (after fix) | Log: `nodeIP 100.64.0.10`. Friend's ICE pairs on tailnet addresses (first `100.64.0.x`; after the fix `fd7a:…:354a:ff44` ↔ `fd7a:…:384a:ac17`, Tailscale IPv6). Exposure found and fixed 2026-11-07 — see "Firewall exposure": only `LiveKit RTC TCP 7881` / `UDP 7882` on interface Tailscale remain; 7880 on loopback. |
| `getDisplayMedia` in WebView2 + app dialog first | ✅ | User test: own dialog, then system picker; capture 1920×1080@60. Window and full screen both work, no permission prompt (D1). |
| H.264 + GPU encoder | ❌ software | Sharer stats: `codec` H.264, `encoderImplementation` **"OpenH264"**, `powerEfficientEncoder` **false** → software encoding. Options below. With `PlatformH264CbpEncoding` the AMD MF encoder is selected but **stalls (0 frames, black screen)** — cause: AMD driver 32.0.32015.7029 MF encoder; closed, software for v1 (see "Root cause"). |
| System audio + `restrictOwnAudio` | ✅ | Works once the picker's audio option is on; no call voices echoed back. Isolation per window via `windowAudio: 'window'` (solo). See block E results. |
| 30 vs 60 fps with a game | ⏳ not measured | Spike closed without it (user, 2026-11-08) → "Observe in real use" (Task 6 report). |
| Mid-share 30↔60 switch | ✅ works, ❌ quality | User solo test: switch works, but quality is worse than choosing the fps before sharing → **out of v1** (user decision 2026-11-07; spec updated). |
| Installer size | ✅ early data | NSIS `app_0.1.0_x64-setup.exe` **1.46 MiB**, MSI 2.11 MiB (target < 15 MB). |

## Task 5 step 0 (solo, two variants) and H.264 hardware investigation — 2026-11-07

### User solo test (both variants open, one shares, the other watches; 60 fps, motion; detail behaved the same)

| Sharer | Codec | Sharer stats | Viewer | Result |
|---|---|---|---|---|
| default | H.264 | OpenH264, 57 fps, ~7000–8000 kbps with video playing (~70 kbps paused), freezeCount 0 | flags: 57 fps, `42e01f` | ✅ very good (BF6 gameplay from YouTube) |
| flags | H.264 | `MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)`, powerEfficient true, **fps null, bitrate 0**, qLR none, `42e01f` | default: all null | ❌ black screen |
| default | AV1 | `libaom`, 58 fps, 7830 kbps | flags: 53 fps, 8568 kbps, freezes 0 | ✅ |
| flags | AV1 | (works, per user) | default | ✅ |
| default | H.265 | fell back to **VP8** (`libvpx`), 57 fps, 7976 kbps — H.265 not negotiated | | ⚠️ not H.265 |
| flags | H.265 | nothing shown, as if not sharing | | ❌ (not investigated; H.265 discarded by user) |

Diagnose (both variants, 1080p30 and 60): H.264 `42e01f` pm=1 `powerEfficient` **false in default, true in flags**; `42001f`, `4d001f`, `640032` pm=1 true in both; AV1, VP8, VP9 false in both; no H.265 entry in `getCapabilities`.
**Dynacast: confirmed** (user) — with no viewer the sharer drops to null/0; with a viewer it stays stable.

### Encoder lab (loopback pc1→pc2, canvas 1920×1080 / 1280×720, no LiveKit, no picker; run by Claude via autorun)

`framesEncoded` after 6 s (`framesSent`/`packetsSent` identical; viewer side `{}` when 0):

| Codec (forced via `setCodecPreferences`) | default 1080p60 | default 720p30 | flags 1080p60 | flags 720p30 |
|---|---|---|---|---|
| VP8 | 330 | 173 | 330 | 174 |
| H.264 `42e01f` (CBP) | 303 (6 key) | 173 | **0** | **0** |
| H.264 `42001f` (Baseline) | **0** | **0** | **0** | **0** |
| H.264 `4d001f` (Main) | **0** | **0** | **0** | **0** |
| H.264 `640032`→negotiated `64001f` (High) | **0** | **0** | **0** | **0** |
| AV1 | 342 | 177 | 346 | 177 |

WebCodecs `VideoEncoder` (outside WebRTC), 60 frames 1080p60, both variants:
`avc1.640028 prefer-hardware → 0 chunks, flush() never resolves (5 s timeout)` ·
`avc1.42e028 prefer-hardware → 0 chunks, flush timeout` · `avc1.42e028 prefer-software → 60 chunks (2 key)`.
`isConfigSupported(prefer-hardware)`: AV1 **false**, H.264 CBP/High true, HEVC false, VP9 false.

Chromium log (`--enable-logging`, GPU process) during a hardware H.264 case:
```
ERROR:media\gpu\windows\mf_video_encoder_util.cc:524] Set output type failed, Parâmetro incorreto. (0x80070057)
WARNING:...video_encoder_software_fallback_wrapper.cc:184] Trying to access encoder in uninitialized fallback wrapper.  (x9)
INFO:...rtc_video_encoder_media_log.cc:21] MediaLog: {"info":"Preferred DXGI device 0:64475"}
```
(line 524 is the capability probe `GetMaxFramerateAndResolutionsFromMFT`, not `Initialize`; no `NotifyErrorStatus`/init error logged afterwards.)

Probes (one variable each, via `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, default exe), all still **0 frames** on hardware H.264:
`--disable-features=MediaFoundationD3D11VideoCapture` · `--enable-features=MediaFoundationSWBRCForH264ForceAMDGPU` · `--use-adapter-luid=0,73860`.
GPU video engines (all adapters, CIM per-engine utilization) during a 20 s hardware H.264 attempt: **no sample > 0**.

Hardware: two AMD adapters — RX 9070 XT (driver 32.0.32015.7029, 2026-10-17, CurrentHorizontalResolution 1920) and **AMD Radeon(TM) Graphics** iGPU (driver 32.0.21045.16010, CurrentHorizontalResolution **3840**). LUIDs from GPU engine counters: `0x0000FBDB` (3D, Copy, Video Codec Engine, Video JPEG — fewer engines), `0x00012084` (full set incl. High Priority Compute, Video Codec 0, Video Decode 1), `0x00012010` (3D only). WebView2 GPU process uses **`0xFBDB`** (= Chromium's "Preferred DXGI device 0:64475"). Flags confirmed applied in browser and GPU process command lines.

### Root cause (as far as established)

On this PC, **Chromium's Media Foundation hardware H.264 encoder (AMD MFT) initializes but never processes a frame** — no output, no work on any video engine, `flush()` never completes — for every H.264 profile and resolution, in WebRTC and in WebCodecs, in both variants. The failure is silent (no init/encode error), so WebRTC never falls back to OpenH264 → black screen.
- `PlatformH264CbpEncoding` is not broken by itself: it only routes CBP (the profile LiveKit negotiates) onto this stalled hardware path. Without it, CBP goes to OpenH264, which works — that is why the default variant shares fine.
- Ruled out: LiveKit (fails in local loopback), the H.264 level (720p30 fails too), the profile (Main/High fail too → **option 2 does not help on this machine**), the flags build itself (VP8/AV1 software work in it), the D3D11 texture input path, SW bitrate control, ANGLE adapter choice.
- AV1 hardware: the flag reached the GPU process, but Chromium reports **no hardware AV1 encoder** (`isConfigSupported` false, `powerEfficient` false), so `WebRtcAV1HWEncode` has nothing to enable.
- ~~Hypothesis: the GPU process is bound to the integrated GPU.~~ **Ruled out (user test, 2026-11-07):** with the iGPU disabled in Device Manager, Edge `edge://gpu` lists only `GPU0 AMD Radeon RX 9070 XT … DRIVER_VERSION=32.0.32015.7029 *ACTIVE*` and `GPU1 Microsoft Basic Render Driver`, GL renderer `ANGLE (AMD, AMD Radeon RX 9070 XT … D3D11-32.0.32015.7029)`, and the log still shows `mf_video_encoder_util.cc:524 Set output type failed, Parâmetro incorreto. (0x80070057)`. So the rejecting MFT is the RX 9070 XT's own, and the same happens in **Edge**, not only WebView2. No monitor is connected to the motherboard. Windows renumbers LUIDs when an adapter is disabled (RX became `{0,132661893}`), so the LUIDs above are not stable identifiers; `Win32_VideoController.CurrentHorizontalResolution` also swapped between the two adapters across readings, so the "3840 = iGPU" inference was unreliable.
- `edge://gpu` "Video Acceleration Information" (iGPU disabled): encode **H.264 baseline/main/high only** (128×128–1920×1080 @172 fps and up to 3840×2160 @60 fps); **no AV1 or HEVC encode** profile exposed.

**Cause (closed 2026-11-07):** the AMD driver **32.0.32015.7029** Media Foundation H.264 encoder on the RX 9070 XT rejects Chromium's MF output-type configuration (`0x80070057`) and, once selected, produces no frames; Chromium does not detect this and does **not fall back to software**. The investigation stops here (user decision, time box). Note: the logged `0x80070057` is in the capability probe; the stall itself is silent — both point to the AMD MFT/driver, and no driver other than this one was tried.

**Decision for Task 5 (user, 2026-11-07):** software encoding. Baseline = H.264 CBP → **OpenH264** on the default build (no flags); **AV1/libaom** is the alternative to measure; the game measurement (friend watching) decides. The flags build and H.264 hardware are out of the Task 5 matrix.

**Post-v1 improvement (not scheduled):** retry hardware H.264 after updating or rolling back the AMD driver (re-run the encoder lab: `framesEncoded` > 0 on `42001f`/`64001f` in the default build, then `42e01f` with `PlatformH264CbpEncoding`).

## Two-machine session with the friend — 2026-11-07

Friend: `friend-pc` (100.64.0.20), Windows, **AMD Radeon RX 9060 XT**.

### Network path (Tailscale underlay)

| When | Path | Evidence |
|---|---|---|
| During the tests below (voice, share both ways, friend's diagnose/lab) | **relay DERP(sao)** | User: `tailscale ping` → "via DERP(sao) in 25ms, direct connection not established" |
| ~19:30, after the tests | **direct** | `tailscale status` → `active; direct 203.0.113.20:41641`; `tailscale ping` → "via 203.0.113.20:41641 in 22ms" |

Host `tailscale netcheck` (user): UDP ok, public IPv4, IPv6 ok, MappingVariesByDestIP false, **PortMapping empty (no UPnP)**. A direct path formed later without router changes, but it is not guaranteed at the start of a session. Per test it was not recorded which path was active (only the ping before the tests) — treat all results below as **relayed**.
**Rule for Task 5 step 5 (user):** the 30/60 fps game measurement must run on a **direct** path (user will try UPnP or forwarding UDP 41641). If that is not possible, measure over the relay and mark every number "via DERP". Record `tailscale status` for the friend's node right before and after each measurement.

### Results

- Friend joined, watched the user's share (`subscribed screen_share from JP`), and shared his screen: all OK (relayed).
- LiveKit log: friend's sessions `cri` (18:55), `cri` (19:07, 19:12) — selected ICE pair `udp host 100.64.0.10:7882` ↔ `100.64.0.x` (prflx/host). LiveKit only sees tailnet addresses; it cannot tell DERP from direct.
- Friend's diagnose + encoder lab (raw log not in this repo — only the user's summary):
  - H.264 `42001f` 1080p60 via **`MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)`: 91 frames encoded, all received** → the MF hardware H.264 encoder **works on his RX 9060 XT**.
  - Every later case gave 0 frames, including VP8 720p30 (software) → **invalid**; the lab appears to stall after using the hardware encoder (same pattern as the one-off hang seen on the host at `42e01f`).
  - Viewer decoder fell from `D3D11VideoDecoder` to `FFmpeg` (software) during the run.
  - VP8/OpenH264 stayed at 640×360 — the 6 s lab is shorter than the BWE ramp-up; resolution numbers from the lab are not meaningful.

**Conclusion (encoder):** the hardware H.264 failure looks **specific to the host's machine**, not to AMD MF in general. The friend runs the **same driver version, 32.0.32015.7029** (user, 2026-11-07), on an RX 9060 XT — so the driver version alone does not explain it; the remaining suspects are the RX 9070 XT with this driver, or the host's setup (e.g. the second AMD adapter/iGPU driver 32.0.21045.16010 installed alongside). The "update/roll back the driver" retry stays post-v1 but is less likely to be the whole answer. Together with the lab stalling after hardware use, this strengthens the plan 3 **watchdog** and keeps hardware encoding as a **post-v1 improvement**, possibly "hardware when it works, software as fallback".

### Second session (after the LiveKit/firewall fix, ~23:06) — path **direct**

`friend-check.ps1` on the friend's PC: `health ok`, `livekit OK`, `ws echo ok`, path `pong from jpst (100.64.0.10) via 203.0.113.10:41641 in 5ms` (direct). Voice OK both ways. Stats copied by hand while pausing the video.

Raw counters (user, 2026-11-07):
- Friend viewing host (H.264 `42e01f`, D3D11VideoDecoder): `framesReceived 768, framesDecoded 753, keyFramesDecoded 29, packetsReceived 11789, pliCount 1, firCount 0`, 51 fps, 6483 kbps, freezeCount 0.
- Friend sharing (OpenH264, 1920×1080, 56 fps): `framesEncoded 505, keyFramesEncoded 3, framesSent 505, packetsSent 1630, pliCount 2, firCount 0, nackCount 0`, qLR none.
- Host viewing friend (D3D11VideoDecoder): `framesReceived 1791, framesDecoded 1790, keyFramesDecoded 2, pliCount 0, firCount 0`, 25 fps, freezeCount 9, 2532 kbps (pauses).
- Host sharer counters for that share: **not captured**.
- Friend's app log: `23:13:55 subscribed screen_share from JP` · `23:14:56 unsubscribed` · `23:15:12 captured 1920x1080@60 surface=monitor audio=no` / `published screen share … codec=h264` · `23:16:34 encoder lab … source=canvas — running…` (**no completion line** → the lab hung again) · `23:16:38 … source=screen` → `23:16:40 lab failed: NotAllowedError: Permission denied by user`.

| Direction | Sharer | Viewer | Notes |
|---|---|---|---|
| host → friend | OpenH264 | 51 fps, freezeCount 0, ~6.5 Mbps, 1080p, decoder **D3D11** (hardware) | **keyFramesDecoded 29 / 768 frames** (~1 keyframe per 26 frames, ~0.5 s at 51 fps) — **open, see below** |
| friend → host | OpenH264, 56 fps, keyFramesEncoded 3, nackCount 0; bitrate ~5000–8500+ kbps with video playing (348 kbps paused) | 25 fps, freezeCount 9, ~2.5 Mbps | viewer numbers distorted by the pauses (freezeCount is cumulative); image good overall |

**Update with the raw counters:** the friend's viewer sent only **1 PLI, 0 FIR** while decoding 29 keyframes → **H1 ruled out** (the keyframes were not requested by the viewer). The friend's own OpenH264 share is normal (3 keyframes / 505 frames, 2 PLIs), so OpenH264 in general is not the cause; the difference is on the **host's sending side**. Remaining: H2 (LiveKit sends PLIs to the host publisher) vs H3' (the host's encoder emits IDRs by itself — e.g. resolution adaptation: with `contentHint: 'motion'` WebRTC may downscale under load, and every resolution change in OpenH264 starts with an IDR). Discriminator: host sharer `keyFramesEncoded` vs `pliCount`, plus whether `frameWidth`/`qualityLimitationReason` change during the share — captured in the measurement session (runbook step M-check).

**Solo check S1 (2026-11-08, host PC only; two app instances, `default` sharing, other variant watching over the tailnet).** Share 60 fps, H.264, `motion`, full screen, gameplay video playing without pauses. Raw sharer counters (OpenH264, `42e01f`, qLR `none`, 1920×1080 in all three):

| Sample | fps | kbps | framesEncoded | keyFramesEncoded | pliCount | firCount | nackCount |
|---|---|---|---|---|---|---|---|
| @15s | 21 | 1221 | 184 | 7 | 2 | 0 | 0 |
| @30s | 57 | 3387 | 636 | 7 | 2 | 0 | 0 |
| @60s | 51 | 7582 | 2210 | 12 | 2 | 0 | 0 |

Viewer @60s (copied after the sharer @60s, so counts are a little ahead): 57 fps, 8025 kbps, `framesReceived 2447`, `framesDecoded 2447`, `keyFramesDecoded 12`, `packetsReceived 30598`, ExternalDecoder (D3D11VideoDecoder), 1920×1080, `pliCount 0`, `firCount 0`, **freezeCount 7**.

Reading (user, checked against the numbers):
- Steady state (@30s → @60s): 5 keyframes in 1574 frames (~1 every 5–6 s), `pliCount` flat at 2, `nackCount` 0, no `frameWidth` change, qLR `none`. These keyframes come from the encoder itself (likely OpenH264 scene-change detection, not verified) and the rate is normal.
- Start-up: 7 keyframes in the first 184 frames, only 2 of them requested (PLI). The other 5 are probably start-up/ramp-up keyframes (not investigated). This happens once per share, so it's a minor cost.
- **The excess from the 2nd session (~1 keyframe every 0.5 s) did not reproduce without a real network.** The resolution-change cause (H3′) is unlikely: resolution stayed fixed and there was no quality limitation. Main hypothesis now: **H2 driven by network loss** (LiveKit sending PLIs to the publisher). To confirm in A2, compare the sharer's `keyFramesEncoded` with `pliCount`/`nackCount` @30s and @1:45. Caveat: there was no loss locally, and the two instances shared one PC's CPU.
- **Caveat, freezeCount 7 on the local viewer in ~1 min:** possibly from switching windows to copy stats, or from CPU shared by the two instances. **Not a reference** for the session with the friend.

**Solo check S2 = runbook D1 (2026-11-08, host PC only).** Window share (Notepad), 30 fps, H.264: no permission prompt; the other instance (`JP2`) saw it normally. Log: `02:29:17 published screen share sid=TR_VSY39LPsWD6jSU codec=h264` · `02:29:17 captured 1920x1080@30 surface=window audio=no`. Extra tests on the same window (sharer counters, OpenH264 `42e01f`, qLR `none`, nackCount 0, firCount 0):

| Moment | fps | kbps | framesEncoded | keyFramesEncoded | pliCount | frame size |
|---|---|---|---|---|---|---|
| during resizing | 1 | 65 | 1283 | 167 | 2 | 1010×944 |
| after making it larger | 1 | 78 | 1518 | 219 | 3 | 1698×1080 |
| minimized | 1 | 0 | 1692 | 219 | 3 | 1698×1080 |

- **Resize:** the shared image follows the window; `frameWidth`/`frameHeight` follow the window size (aspect ratio changes). Keyframes arrive in bursts: 167 in 1283 frames while resizing, then +52 in 235 frames while enlarging, with `pliCount` only 2→3 → **every resolution change produces a keyframe (H3′ mechanism demonstrated)**.
- **Minimize:** capture keeps going (`framesEncoded` still rising, bitrate 0 — unchanged frames), `JP2` keeps showing the window; after restoring, it continues normally.
- **Consequence for the A2 check:** the 2nd-session excess can be H2 (PLIs from loss) **or** H3′ through WebRTC's own resolution adaptation under bandwidth/CPU limits. The adaptation can go down and back up between two Stats copies, so a fixed `frameWidth` in the samples doesn't rule it out. So the sharer stats now also carry `qualityLimitationResolutionChanges` and `qualityLimitationDurations` (app `default` rebuilt 2026-11-08).

**Solo check S3 = runbook F1, F2, F3, F5 (2026-11-08, host PC only; `JP` shares, the other instance watches) — all ✅:**
- **F1** (stop from the system "stop sharing" bar, window share): sharer `02:40:17 captured 1920x1080@30 surface=window audio=no` · `published screen share sid=TR_VSWvaybRTtQ4dV codec=h264` · `02:40:23 capture ended by system` · `share stopped`; viewer `02:40:17 subscribed screen_share from JP sid=TR_VSWvaybRTtQ4dV` · `02:40:23 unsubscribed screen_share` → app back to joined, the viewer isn't left with a frozen last frame.
- **F2** (close Notepad with the X while sharing it): same path as F1 — `02:45:42 captured 1920x1080@30 surface=window` · `published … sid=TR_VSMJeBjbW8QP2v` · `02:45:45 capture ended by system` · `share stopped`.
- **F3** (cancel the picker): `02:44:18 share cancelled`; the Share button works again.
- **F5** (token server down, then back): `02:47:59 join failed: Failed to fetch`; after restart, Join without closing the app → `02:48:54 connected as TEST (origin http://tauri.localhost)` · `mic published` · `subscribed microphone from JP sid=TR_AMwvCS6ihtkCFy`. Retry works. But the error text is the generic browser one ("Failed to fetch"): server down, Tailscale off and host off all look the same → plan 3 item (roadmap).

**Solo check = runbook F4, late join (2026-11-08, host PC only, two instances) — ✅ (user's report, no logs sent):** with a share already running, the instance that does Leave → Join (without closing the app) sees the share; it worked with roles swapped too (either instance as the one re-joining while the other shares). Not seen across two PCs; the path is the same (subscribe to an existing track on join), so the network should not change it.

**System audio in the share = runbook E1–E3 (2026-11-08, friend sharing, host listening and talking).**
- **Reported bug:** the friend shared the full screen with "Include system audio" checked → `03:21:04 captured 1920x1080@30 surface=monitor audio=no` (no `audio settings` line); same with a window.
- **Root cause (confirmed by the user):** not a code bug. The app requests audio correctly (`share.ts`: `audio: { restrictOwnAudio: true }` + `systemAudio: 'include'` when the box is checked). The system picker (WebView2 runtime 157.0.4341.42) has **its own audio option, off by default**; without turning it on, `getDisplayMedia` returns video only. With it on, audio works end to end.
- **E3 result:** `restrictOwnAudio=true`. The host's voice did not come back through the share, there was no echo or doubled voice, and the video sound was ok.
- **E4 ✅ (2026-11-08, friend sharing a browser window playing a video, picker audio option on):** audio works, but it is **not isolated to the window**. With `surface=window`, the captured audio is the **whole system mix minus our own app** (`restrictOwnAudio=true` is why the call voices don't come back). Confirmed later the same night: while the friend shared only one window, the host heard his Discord notifications. (First reading — "only that window's sound" — was wrong; corrected 2026-11-08.) Friend's log: `03:46:56 captured 1920x1080@60 surface=window audio=yes` · `audio settings: restrictOwnAudio=true` · `published screen share sid=TR_VSXeNQF6kY8vfd codec=av1` · `published screen audio sid=TR_As9AdVBK9Szv4H`. Block E complete. → plan 3 open question (roadmap): share audio carries everything the PC plays. Next: runbook **E5**. The default build now has a diagnostic "Window audio" selector (default = not sent, i.e. previous behavior; `exclude` / `system` / `window`) and logs `share request: …` and `audio getSettings: {…}`. Windows build (user, 2026-11-08): host and friend both on **Windows 11** (host 10.0.26300).

**Solo test of `windowAudio` (2026-11-08, host PC, two instances, AV1, window share; user's report):** `window` → **only the shared window's sound** (option (c) works); `system` → everything the PC plays; `exclude` → the picker doesn't let you turn audio on. Still to confirm between two PCs with a Discord notification (E5). **E5 closed by the user (2026-11-08):** across two PCs, the friend shared a movie in window mode and Discord notifications did not leak (user's report; no log, so the `windowAudio` value and build used are not recorded). If the leak comes back, the user reports it and we investigate. Pasted share = `windowAudio: window` (user). The pasted log has no `share request: …` line, so the value sent isn't confirmed by the log (probably just not copied).
- Sharer: libaom (AV1 `level-idx=5;profile=0;tier=0`), 37 fps, 9852 kbps, 1920×1044 (window size), `framesEncoded 1517`, `keyFramesEncoded 2`, `pliCount 1`, `firCount 0`, `nackCount 0`, `qualityLimitationResolutionChanges 0`, `qualityLimitationDurations {bandwidth 0, cpu 0, none 73.118, other 0}`, `remote.packetsLost 0`, `remote.fractionLost 0`, `remote.roundTripTime 0.001`.
- Sharer log: `05:18:28 captured 1920x1080@60 surface=window audio=yes` · `audio settings: restrictOwnAudio=true` · `audio getSettings: {"autoGainControl":true,"channelCount":1,"deviceId":"20e7c8df…","echoCancellation":true,"latency":0.01,"noiseSuppression":true,"restrictOwnAudio":true,"sampleRate":48000,"sampleSize":16,"voiceIsolation":false}` · `published screen share sid=TR_VSDerTtoLwaQ4z codec=av1` · `published screen audio sid=TR_AsK4NuyxajRNKn` · `05:20:58 share stopped`.
- Viewer: 50 fps, 9300 kbps, 1920×1044, ExternalDecoder (D3D11VideoDecoder), `framesReceived 2613`, `framesDecoded 2612`, `keyFramesDecoded 1`, `framesDropped 0`, `packetsReceived 43667`, `packetsLost 0`, `jitter 0.003`, `freezeCount 36`, `totalFreezesDuration 27.647`, `pliCount 0`, `firCount 0`. Viewer log: `05:18:28 subscribed screen_share from JP sid=TR_VSDerTtoLwaQ4z` · `05:18:29 subscribed screen_share_audio from JP sid=TR_AsK4NuyxajRNKn` · `05:20:58 unsubscribed screen_share` · `05:20:59 unsubscribed screen_share_audio`.
- `audio getSettings` (user's reading): `echoCancellation`, `noiseSuppression`, `autoGainControl` = **true** and `channelCount` **1** → voice processing applied to movie/game audio. Diagnostic "Raw audio" option added (EC/NS/AGC off, `channelCount: 2`; published with `AudioPresets.musicHighQualityStereo` 128 kbps, `forceStereo`, DTX/RED off; default publish = livekit-client defaults: music preset 48 kbps, mono, DTX/RED on for mono). Runbook E6 compares the two by ear. Build 2026-11-08 05:34.
- **Viewer freezes on the same PC:** `freezeCount 36`, `totalFreezesDuration 27.6 s`, with `packetsLost 0`, `jitter` 3 ms, `framesDropped 0`. Hypothesis (user): window capture only produces a frame when the content changes, and the viewer counts static content as a freeze. The window was static at some moments: **yes** (user), consistent with the hypothesis (0 loss, 0 dropped, no PLI from the viewer). **Reading caveat:** freezes in a window share / static content do not indicate a problem; read them together with `packetsLost`/`framesDropped` and what was on screen.
- **New stat fields checked by the user and working:** `remote.*` (RTT 1 ms, local) and `qualityLimitationDurations` is readable.
- → plan 3 item: guide the user to the picker's audio option (roadmap).

**Solo check = runbook E6, share audio default vs raw (2026-11-08, host PC, two instances; user's report).** Setup: the app's instances play on the headphones (Windows volume mixer), the browser on the default device; mics muted. Self-check passed: with the share running the music is heard on the headphones, and it goes away on Stop → what was heard came only through the app. Window share of a browser with music, 30 fps, H.264, `windowAudio: window`. (An earlier attempt had no audio option in the picker: user error, not the app.)
- **E6a/E6b default:** `17:56:23 share request: audio=true windowAudio=window rawAudio=false` · `17:56:32 captured 1920x1080@30 surface=window audio=yes` · `audio settings: restrictOwnAudio=true` · `audio getSettings: {"autoGainControl":true,"channelCount":1,"deviceId":"cfa1fd74…","echoCancellation":true,"latency":0.01,"noiseSuppression":true,"restrictOwnAudio":true,"sampleRate":48000,"sampleSize":16,"voiceIsolation":false}` · `published screen share sid=TR_VSAgf4iAjDC2gA codec=h264` · `published screen audio sid=TR_AsPFcZxYqDQA5M preset=default`. Heard: **a bit muffled, volume oscillating**, otherwise ok.
- **E6c raw:** `18:09:52 share request: audio=true windowAudio=window rawAudio=true` · `18:09:54 captured 1920x1080@30 surface=window audio=yes` · `audio settings: restrictOwnAudio=true` · `audio getSettings: {"autoGainControl":false,"channelCount":2,"deviceId":"cfa1fd74…","echoCancellation":false,"latency":0.01,"noiseSuppression":false,"restrictOwnAudio":true,"sampleRate":48000,"sampleSize":16,"voiceIsolation":false}` · `published screen share sid=TR_VSAGSuNBun8Tit codec=h264` · `published screen audio sid=TR_AsUyoQLXeyqB5w preset=musicHighQualityStereo stereo dtx=off red=off`. Valid run (all three processing flags false, `channelCount` 2). Heard: **no oscillation; quieter, closer to the source's volume and quality** → raw is better.
- Reading: the oscillation fits auto gain control pumping on music, and the lower level fits AGC no longer boosting. Stereo was not judged separately. Same PC, no network loss, so this compares processing/preset only — which is what E6 asks.
- → plan 3: share audio uses raw (roadmap item updated).

**Real use, friend → host, movie (2026-11-08, ~20 min; friend sharing with AV1, host watching).** Host viewer stats: `video/AV1 [level-idx=5;profile=0;tier=0]`, 24 fps, 3206 kbps, 1920×1080, ExternalDecoder (D3D11VideoDecoder), `framesReceived 14192`, `framesDecoded 14192`, `keyFramesDecoded 2`, `packetsReceived 262323`, `pliCount 0`, `firCount 0`, **freezeCount 51**.
- Reading (user): keyframes are normal in this direction (2 in 14192 frames, no PLI). The 2nd-session excess (29/768) was in the other direction (host sharing, H.264). So the cause is either the host's sending direction or H.264 vs AV1; A2 (H.264 from the host) and A4 (AV1 from the host) tell them apart.
- `freezeCount 51`, but the user noticed no stutter. Likely from the friend moving the window/movie at the start and from capturing 24 fps content irregularly. **`freezeCount` alone is misleading** → viewer stats now also carry `totalFreezesDuration`, `packetsLost`, `jitter` and `framesDropped`.
- Sharer stats now also carry the `remote-inbound-rtp` report (`remote.packetsLost`, `remote.fractionLost`, `remote.roundTripTime`). Caveat: with an SFU, that report comes from **LiveKit**, the publisher's next hop. Here LiveKit runs on the host PC, so for the host as sharer it measures a local leg and should stay ≈ 0. It does **not** show the friend's loss: that is only on the friend's viewer `packetsLost`/`jitter`, which needs the new build on his PC. App `default` rebuilt 2026-11-08 04:03.

Original note:
**Open: excess keyframes host → friend.** Known: in the encoder lab (loopback, no SFU) OpenH264 produced **1** keyframe in ~330 frames with `pliCount` 0 → the encoder does not emit periodic keyframes by itself in that window; `simulcast: false`, so no layer switches. Candidates: (H1) the friend's viewer requests keyframes (PLI) — e.g. D3D11 decode errors (his lab showed a D3D11 → FFmpeg decoder fallback) or loss; (H2) LiveKit generates PLIs itself; (H3) OpenH264 periodic keyframes over a longer window. Discriminating data (not yet available): host outbound `keyFramesEncoded`, `pliCount`, `firCount` and the friend's inbound `pliCount`, `firCount` at the same moment. Viewer `pliCount` ≈ keyframes → H1; host `pliCount` ≫ viewer `pliCount` → H2; host `pliCount` ≈ 0 with many `keyFramesEncoded` → H3. LiveKit logs PLIs only at debug level.

### Firewall exposure (found 2026-11-07; fix approved by user)

**Fix status:** `livekit.yaml` now has `bind_addresses: [127.0.0.1]` and `rtc.ips.includes: [100.64.0.0/10, fd7a:115c:a1e0::/48]` (option names checked in LiveKit source: `Config.BindAddresses yaml:"bind_addresses"`, `rtcconfig.IPsConfig includes/excludes`). After restart (21:54): TCP `127.0.0.1:7880`, `:::7881`; UDP 7882 only on `100.64.0.10` and `fd7a:115c:a1e0::384a:ac17`; log `"bindAddresses": ["127.0.0.1"]`; `http://100.64.0.10:7880` refused (curl exit 7); `https://…:8443` → `OK`. `rtc.tcp_port` uses `net.ListenTCP` without an address (all interfaces, not configurable) → for 7881 the Tailscale-scoped firewall rule is the only restriction. Firewall rule removal: **done** (user ran `livekit/firewall.ps1` elevated) — the two auto-created rules ("Query User" rules named `livekit-server.exe`) were removed; remaining rules for the executable: `LiveKit RTC UDP 7882` and `LiveKit RTC TCP 7881`, Allow, profile Any, interface **Tailscale**. Friend reconnected afterwards (second session below).

Finding as originally observed:

LiveKit is reachable **outside the tailnet**:
- Listening: TCP `:: 7880`, `:: 7881` (all interfaces); UDP 7882 on `100.64.0.10`, `fd7a:…:ac17`, LAN `192.168.15.131`, `172.20.0.1`, and **two public IPv6 addresses** `2804:1b3:6643:fb15:…`. ICE advertises those IPv6 host candidates too (seen in a host-only session, `bella` 15:43, which switched to a public-IPv6 pair).
- Windows Firewall: besides the spike's rules (TCP 7881 / UDP 7882, interface **Tailscale**), there are two **auto-created** rules named `livekit-server.exe` (TCP and UDP, **any port, any interface, Private + Public profiles, Allow**) — from the "allow access" prompt on first run. The Ethernet profile is **Public**.
- So whether the internet can reach 7880/7881/7882 depends only on the router's IPv6 inbound filtering (not tested — would require probing from outside). Signaling still requires a valid token.
- This contradicts the spec ("scoped to the Tailscale interface"; services on `127.0.0.1` behind `tailscale serve`).

## Observation: share fps/bitrate drop to null/0 with nobody watching

Right after starting a share, sharer-side fps and bitrate fluctuate, then go to
`null`/0 within a few seconds. Hypothesis: the room uses `dynacast: true`, so
LiveKit pauses the publisher's video layers when no subscriber needs them.
**To confirm in Task 5:** with the friend watching, sharer fps and bitrate must
stay stable for the whole session. **Consequence:** CPU/encoder measurements
(Task 5 step 5) are only valid with a viewer subscribed; without one they are
optimistic.

## Hardware encoding on the RX 9070 XT — options (not yet applied)

Findings from Chromium source (main branch, fetched 2026-11-07) and public reports:

- `kMediaFoundationVideoEncodeAccelerator` and `kD3D12VideoEncodeAccelerator` are
  enabled by default (`media/base/media_switches.cc`).
- GPU driver bug list entry **461 (Windows, AMD 0x1002): "D3D12 video encoder
  produces video streams with artifacts on AMD GPUs" → `disable_d3d12_video_encoder`**.
  So on this GPU, hardware encoding has to go through the Media Foundation (MFT)
  path from the AMD driver, not D3D12. Entry 449 also disables software bitrate
  control for H.264 on AMD.
- `kWebRtcAV1HWEncode` ("allows AV1 HW encoding to be used for WebRTC streams")
  is **disabled by default on Windows only** (`media/webrtc/webrtc_features.cc`).
- LiveKit publishes H.264 as Constrained Baseline by default; a discuss-webrtc
  reply says Windows uses MF "if supported unless you use CBP" — a plausible
  reason for the OpenH264 fallback (unconfirmed).
- **Found the switch for that (2026-11-07):** `kPlatformH264CbpEncoding`
  ("Enables H.264 CBP encode acceleration"), defined in
  `third_party/blink/renderer/platform/peerconnection/webrtc_util.cc` (not in
  `media_switches.cc`), is **`FEATURE_DISABLED_BY_DEFAULT` on Windows** and enabled on
  Linux/ChromeOS/Android. When off, `RTCVideoEncoderFactory` does not advertise a
  hardware CBP format (`AddH264ConstrainedBaselineProfileToSupportedFormats` returns
  early), so a CBP negotiation can only be served by OpenH264. This matches what we
  saw. Enabling it via `--enable-features=PlatformH264CbpEncoding` keeps H.264/CBP
  with no SDP munging → option **1b** below.
- livekit-client 2.23.0 accepts `videoCodec`: `vp8 | h264 | vp9 | av1 | h265`.

| # | Option | How | Expected | Risks / unknowns |
|---|---|---|---|---|
| 0 | **Diagnose first** | Log `RTCRtpSender.getCapabilities('video')` (which H.264 profile-level-ids, AV1, H.265 appear) and `navigator.mediaCapabilities.encodingInfo({type: 'webrtc', ...})` → `powerEfficient` per codec at 1080p60; check `edge://gpu` → "Video Acceleration Information" encode profiles for this GPU | Tells which codecs the GPU can encode in this engine before changing anything | Edge's engine version may differ from WebView2's |
| 1 | **AV1 hardware** | WebView2 flag via Tauri `additionalBrowserArgs`: `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --enable-features=WebRtcAV1HWEncode` (must repeat wry's defaults) + `videoCodec: 'av1'` | Hardware AV1 via AMD's MF AV1 encoder; best quality per bit for screen content | Flag is off by default on Windows for a reason (unknown); D3D12 path disabled on AMD so MF must work; viewer needs AV1 decode (Chromium has software fallback); changing browser args requires a separate WebView2 data directory |
| 1b | **H.264 CBP hardware** | Same flags build: `--enable-features=...,PlatformH264CbpEncoding` + `videoCodec: 'h264'` (unchanged) | MF H.264 hardware encoder for the CBP stream LiveKit already negotiates; no client changes, viewers decode H.264 as today | Off by default on Windows for an unknown reason (driver quality? artifacts?); entry 449 disables software bitrate control for H.264 on AMD → watch bitrate/quality behavior |
| 2 | **H.264 non-CBP profile** (Main/High) | Make the sender negotiate a non-Constrained-Baseline profile (`setCodecPreferences` on the transceiver, or SDP munging) | MF H.264 hardware encoder instead of OpenH264 | livekit-client may not expose profile choice → bypass/munging cost; LiveKit forwarding must accept the profile |
| 3 | **H.265/HEVC hardware** | `videoCodec: 'h265'` (Chromium: `kWebRtcAllowH265Send` and `kPlatformHEVCEncoderSupport` enabled by default) | Hardware HEVC via MF | Needs LiveKit server and every viewer to support H.265 in WebRTC; unverified for this LiveKit version |
| 4 | VP9 | `videoCodec: 'vp9'` | — | Discarded as a hardware path: AMD's video engine has no VP9 encoder as far as I know (VP9 would be software libvpx, heavier than OpenH264). Can be confirmed by option 0 |
| 5 | **Accept software** | Keep OpenH264 | Works everywhere | CPU cost while gaming — decided by Task 5 step 5 numbers |

**Proposal for Task 5:** add option 0 diagnostics to the spike app plus a codec
selector (h264 / av1 / h265) and a build with the AV1 flag, then measure CPU,
encoder load and viewer quality per codec, with the friend watching.

### Task 5 app (prepared 2026-11-07)

- **Diagnose encoders** button: logs, for 1080p30 and 1080p60, every video codec
  from `RTCRtpSender.getCapabilities('video')` (with its fmtp line, e.g. H.264
  `profile-level-id`) and `mediaCapabilities.encodingInfo({type:'webrtc'})` →
  `supported / smooth / powerEfficient`. Runs without a second machine.
- Share dialog has a **codec** choice (H.264 / AV1 / H.265). `backupCodec: false`
  so only the chosen codec is encoded (a backup would add a VP8 encode and skew CPU
  numbers; if the viewer can't decode the codec, that shows up as a failure).
- Stats show the codec with its fmtp line (confirms CBP `42e0..` vs other profiles).
- Header shows the build **variant**.
- Two builds, installable side by side (different identifier → separate
  WebView2 data directory):

| Variant | Installer | Identifier | WebView2 args |
|---|---|---|---|
| default | `app_0.1.0_x64-setup.exe` | `dev.jpst.mediaspike` | wry defaults |
| flags | `app-flags_0.1.0_x64-setup.exe` | `dev.jpst.mediaspike.flags` | `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --enable-features=WebRtcAV1HWEncode,PlatformH264CbpEncoding` |

  Build: `$env:VITE_VARIANT='default'; npm run tauri build` and
  `$env:VITE_VARIANT='flags'; npm run tauri build -- --config src-tauri/tauri.flags.conf.json`
  (in `spikes/media-path/app`). wry 0.57.1 default args checked in source:
  only the `--disable-features` string (autoplay/proxy unused here).

**Measurement matrix (Task 5, friend watching) — revised 2026-11-07 after the
hardware investigation:** default/h264 (OpenH264, baseline) · default/av1
(libaom, alternative). Dropped: flags/h264 (stalls), flags/av1 (no HW AV1 encoder,
same libaom as default), h265 (discarded by user). Each at 30 and 60 fps with a game, recording
`encoderImplementation`, `powerEfficientEncoder`, fps, `qualityLimitationReason`,
viewer fps/freezes and `measure.ps1` CPU / Video Codec load.

Sources: [media_switches.cc](https://chromium.googlesource.com/chromium/src/+/main/media/base/media_switches.cc),
[webrtc_features.cc](https://chromium.googlesource.com/chromium/src/+/main/media/webrtc/webrtc_features.cc),
[gpu_driver_bug_list.json](https://chromium.googlesource.com/chromium/src/+/main/gpu/config/gpu_driver_bug_list.json),
[discuss-webrtc: MF unless CBP](https://groups.google.com/g/discuss-webrtc/c/6IUPY4a7nIo),
[webrtc-java #314 (MF AV1 on RX 9070 XT)](https://github.com/devopvoid/webrtc-java/pull/314),
[Sharkord #942](https://github.com/Sharkord/sharkord/issues/942),
[Tauri config: additionalBrowserArgs](https://v2.tauri.app/reference/config/).
