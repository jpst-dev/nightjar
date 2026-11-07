# Plan 1 — Media-Path Spike Results

Plan: `docs/plans/2026-11-07-plan-1-media-path-spike.md`
Host: Windows 11 pt-BR, AMD Radeon RX 9070 XT, WebView2 157.0.4341.42,
LiveKit 1.13.11, Tailscale 1.104.5, livekit-client 2.23.0.

Status legend: ✅ confirmed · ⚠️ partial / caveat · ❌ failed · ⏳ pending

## Current state (paused 2026-11-07, resume here)

> **Update (2026-11-07, later):** steps 1–3 below are done (reboot persistence ✅,
> servers restarted, Task 5 app in two variants) and Task 5 step 0 is done. The
> hardware-encoder investigation is **closed** (cause: the AMD driver's MF H.264
> encoder on the RX 9070 XT; see "Root cause"). **Task 5 decision (user):** software
> encoding — H.264 CBP → OpenH264 on the default build (no flags) is the baseline;
> AV1/libaom is the alternative to measure; the game measurement decides.
> Encoder-lab run with the iGPU disabled: **not recorded** (iGPU was already
> re-enabled when asked; see results). Next: step 4 (friend on the tailnet), then
> Task 6.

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
| `tailscale serve` HTTPS → backend + LiveKit | ⚠️ host only | `https://host.tailnet.ts.net/health` → `ok`; `:8443` → `OK`. Second machine ⏳. |
| WebSocket through `tailscale serve` | ⚠️ host only | `ws-check.mjs wss://host.tailnet.ts.net/ws` → echo, exit 0; LiveKit signaling over WSS worked (app connected). Second machine ⏳. |
| Cert auto-renewal | ⚠️ | Let's Encrypt (YE1), CN `host.tailnet.ts.net`, NotAfter **2027-02-05**, 90 days. Official KB covers only `tailscale cert` (user renews). GitHub [tailscale#21693](https://github.com/tailscale/tailscale/issues/21693) references a background cert refresh loop for serve (#19915); [tailscale#18008](https://github.com/tailscale/tailscale/issues/18008) shows renewal failures are silent → keep the < 14-day expiry warning (spec). |
| Serve persists after reboot | ✅ | After reboot (2026-11-07), `tailscale serve status` still lists `/ → 127.0.0.1:3000` (443) and `:8443 / → 127.0.0.1:7880`; `/health` and `:8443` answer through the tailnet name. |
| `node_ip` = 100.x, firewall | ✅ (host) | Log: `nodeIP 100.64.0.10`, `using explicit node IP for NAT1To1Ips`; rules TCP 7881 / UDP 7882 on interface Tailscale, program-scoped. Remote ICE ⏳. |
| `getDisplayMedia` in WebView2 + app dialog first | ✅ | User test: own dialog, then system picker; capture 1920×1080@60. Window vs screen detail ⏳ (Task 5 step 2). |
| H.264 + GPU encoder | ❌ software | Sharer stats: `codec` H.264, `encoderImplementation` **"OpenH264"**, `powerEfficientEncoder` **false** → software encoding. Options below. With `PlatformH264CbpEncoding` the AMD MF encoder is selected but **stalls (0 frames, black screen)** — cause: AMD driver 32.0.32015.7029 MF encoder; closed, software for v1 (see "Root cause"). |
| System audio + `restrictOwnAudio` | ⏳ | Task 5 step 4. |
| 30 vs 60 fps with a game | ⏳ | Task 5 step 5 — **must run with the friend watching** (see dynacast note). |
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
