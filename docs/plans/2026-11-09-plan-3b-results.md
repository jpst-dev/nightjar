# Plan 3b — results

## Task 1 — media-source probe

Measured in **WebView2** (Tauri dev, runtime 157.0.4341.42, Windows, AMD RX 9070 XT) through the
automation harness: `share-clients.ps1 -Start -Probe`, `pick-source.ps1` (UI Automation picks the source in
WebView2's native picker), `cdp.mjs` (CDP click on "capturar"). Probe = `app/src/dev/ShareProbe.tsx`
(`getDisplayMedia({video:{frameRate:30}})`, local pc1 -> pc2 loopback, one line per second from
`sender.getStats()`). Window source = "Patio share target" (`share-target.html`, 1482x890 capture);
screen source = "Tela 1" (pt-BR name; the other is "Tela 2"), 3840x2160. 20 s per scenario.

### Harness findings (WebView2 vs Edge)

- WebView2 does **not** honour `--auto-select-desktop-capture-source`; worse, with the flag present the
  native picker wedges (empty list, no input, CDP and UIA time out). Client A (Tauri) is therefore launched
  **without** it, and `pick-source.ps1` drives the picker via UIA (tab `Janela`/`Tela Inteira`, items are
  `DesktopMediaSourceView` buttons named by window title / `Tela N`, then `Compartilhar`). Edge (client B)
  honours the flag (value must be quoted: it contains spaces).
- `--use-fake-ui-for-media-stream` makes `getDisplayMedia` return Chromium's fake screen (`screen:-3:0`), in both
  WebView2 and Edge; it is opt-in (`-FakeUi`).
- Picker UIA names (pt-BR): tabs `Janela` / `Tela Inteira`; screens `Tela 1`, `Tela 2`; buttons
  `Compartilhar` / `Cancelar`. UIA `IsEnabled` of `Compartilhar` is not refreshed, so it is not checked.
- `getDisplayMedia({frameRate:30})` yields `getSettings()` width/height 3840x2160 for window sources too (the
  constraint is not met; actual frames are the window size).

### H.264 codec selection (round 3)

The first H.264 run let Chromium pick any H.264 profile and got the AMD **hardware** MF encoder (see the
separate observation below). The probe now filters `RTCRtpSender.getCapabilities('video')` to H.264 entries
with `profile-level-id=42e01f` and `packetization-mode=1` (plus rtx/red/ulpfec) before `setCodecPreferences`,
which is what maps to OpenH264 (software) on this build and what LiveKit uses in the product. The client was
restarted before the re-run. Negotiated fmtp in every scenario:
`level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f`, `encoderImplementation` = `OpenH264`.

### Answers

All deltas below are computed from the quoted lines (an 8-s window = the two quoted endpoint lines; AV1 and
the hardware run: t=13 -> t=21; OpenH264: t=12 -> t=20, because its first line of each block is the
`negotiated` line and the runs end at t=20).

- **Q1 — yes.** `sender.getStats()` has `media-source` (`kind: video`) with `frames`, `framesPerSecond`, `width`,
  `height` for a screen-capture track in WebView2 (no field was `MISSING`), for AV1 and H.264/OpenH264, window and screen.
- **Q2 — yes.** (a) animating window: `frames` +234 per 8 s (AV1 381 -> 615; OpenH264 +235) = 29-30/s, matching the
  30 fps capture rate; `framesEncoded` follows (AV1 +234, OpenH264 +234).
- **Q3 — steady state: a still source gives +8 frames per 8 s (~1 Hz refresh), below the 15 limit; but a
  start-up burst exists.**
  - Steady state (last 8 s of each run): AV1 (b) still window `frames` +8, `framesEncoded` +8; AV1 (c2) fullscreen
    still on "Tela 1" +8 / +8. OpenH264 (b) +8 / `framesEncoded` +7; OpenH264 (c2) +8 / +4 (the encoder may skip
    duplicate frames).
  - Start-up burst, (c2) only: `frames` per second is 12, 21, 13, 16 and then 1 from t=5 (AV1: 12 at t=1 -> 71 at
    t=13 although fps=1 at t=13), OpenH264 27, 10, 13 then 1 from t=4, hardware 25, 10, 20, 12, 19 then 1 from t=6.
    So an 8-s window inside the first ~3-6 s of a screen capture exceeds 15 frames. The still **window** (b) has no
    burst (1-3 frames per second from t=1). Cause is not isolated: it ends at t=3-6 in all three screen runs
    regardless of codec, so it is not the encoder; it is consistent with the screen content still changing right
    after the pick (the picker dialog closing and the windows underneath repainting, the fullscreen transition set
    up 2 s earlier) and with capture start-up. I did not re-run to separate those.
  - (c1): the real desktop is not still (live content), `frames` rose 12-29/s throughout (AV1 +179, OpenH264
    +104 per 8 s); it says nothing about stillness.
- **Q4 — yes for both codecs.** (d) paused 10 s: `frames` keeps rising ~29-30/s, `outbound-rtp.active` = false,
  `framesEncoded` flat (AV1 178, OpenH264 142) for the whole pause (quoted lines), and it resumes rising right
  after un-pausing.

### Gate verdict

Q1 yes; Q3 steady-state still source +8 frames per 8 s (< 15), also with OpenH264, **but only after a warm-up**:
the first ~3-6 s of a screen capture can exceed 15 frames per 8 s while the picked screen settles; Q4
`framesEncoded` flat while paused with `active=false`, both codecs. **Thresholds confirmed, on the condition that
the watchdog applies a warm-up grace (at least 6 s, suggest 10 s, after a share starts or the source changes)
before it evaluates the "source frames" threshold.** Task 5 uses its thresholds unchanged, plus that grace.

### Limitation for Task 5: a hardware-encoder stall can also freeze the source frames

Observation from the first H.264 run, **hardware MF encoder, not the product path** (default H.264 profile
negotiated `MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)`): `framesEncoded` stayed 0 in every
scenario while `media-source.frames` kept rising, and after un-pausing in (d) `media-source.frames` itself froze
(472, `framesPerSecond` 0 from t=18 on). So a stalled encoder is not always "`media-source.frames` rising while
`framesEncoded` flat": the backed-up pipeline can freeze the source frames as well, and the watchdog (Task 5)
must not assume source frames keep rising during a stall. This did not happen with OpenH264 or AV1.

### Raw lines

Verbatim lines from the run (every field kept, including `limit=`; only the lines needed are quoted: for each
scenario the two window endpoints, t=1, t=2 and, for (d), the pause transitions; for (c2) t=1..6 to show the
start-up burst). t = seconds since capture start.

### AV1 (a) animating
```
t=1.0 media-source frames=29 fps=29.743589743589745 size=1482x890 | outbound-rtp framesEncoded=28 active=true encoder=libaom limit=none
t=2.0 media-source frames=58 fps=29 size=1482x890 | outbound-rtp framesEncoded=57 active=true encoder=libaom limit=none
t=13.0 media-source frames=381 fps=29 size=1482x890 | outbound-rtp framesEncoded=380 active=true encoder=libaom limit=none
t=21.0 media-source frames=615 fps=29 size=1482x890 | outbound-rtp framesEncoded=614 active=true encoder=libaom limit=none
```

### AV1 (b) still window
```
t=1.0 media-source frames=2 fps=2.032520325203252 size=1482x890 | outbound-rtp framesEncoded=1 active=true encoder=libaom limit=none
t=2.0 media-source frames=3 fps=1 size=1482x890 | outbound-rtp framesEncoded=2 active=true encoder=libaom limit=none
t=13.0 media-source frames=14 fps=1 size=1482x890 | outbound-rtp framesEncoded=12 active=true encoder=libaom limit=none
t=21.0 media-source frames=22 fps=1 size=1482x890 | outbound-rtp framesEncoded=20 active=true encoder=libaom limit=none
```

### AV1 (c1) whole screen, real desktop (NOT still: live content)
```
t=1.0 media-source frames=28 fps=30.139935414424112 size=3840x2160 | outbound-rtp framesEncoded=22 active=true encoder=libaom limit=none
t=13.0 media-source frames=204 fps=12 size=3840x2160 | outbound-rtp framesEncoded=199 active=true encoder=libaom limit=none
t=21.0 media-source frames=383 fps=29 size=3840x2160 | outbound-rtp framesEncoded=374 active=true encoder=libaom limit=none
```

### AV1 (d) animating, paused t=5..15
```
t=5.0 media-source frames=146 fps=30 size=1482x890 | outbound-rtp framesEncoded=144 active=true encoder=libaom limit=none
t=6.0 media-source frames=174 fps=29 size=1482x890 | outbound-rtp framesEncoded=173 active=true encoder=libaom limit=none
-- pause on
t=7.0 media-source frames=204 fps=30 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom limit=none
t=8.0 media-source frames=233 fps=29 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom limit=none
t=13.0 media-source frames=380 fps=30 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom limit=none
t=15.0 media-source frames=438 fps=29 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom limit=none
t=16.0 media-source frames=467 fps=29 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom limit=none
-- pause off
t=17.0 media-source frames=496 fps=29 size=1482x890 | outbound-rtp framesEncoded=199 active=true encoder=libaom limit=none
t=18.0 media-source frames=526 fps=30 size=1482x890 | outbound-rtp framesEncoded=229 active=true encoder=libaom limit=none
t=21.0 media-source frames=614 fps=30 size=1482x890 | outbound-rtp framesEncoded=317 active=true encoder=libaom limit=none
```

### AV1 (c2) whole screen "Tela 1", fullscreen still target (truly still)
```
t=1.0 media-source frames=12 fps=12 size=3840x2160 | outbound-rtp framesEncoded=10 active=true encoder=libaom limit=none
t=2.0 media-source frames=33 fps=21 size=3840x2160 | outbound-rtp framesEncoded=31 active=true encoder=libaom limit=none
t=3.0 media-source frames=46 fps=13 size=3840x2160 | outbound-rtp framesEncoded=44 active=true encoder=libaom limit=none
t=4.0 media-source frames=62 fps=16 size=3840x2160 | outbound-rtp framesEncoded=60 active=true encoder=libaom limit=none
t=5.0 media-source frames=63 fps=1 size=3840x2160 | outbound-rtp framesEncoded=61 active=true encoder=libaom limit=none
t=6.0 media-source frames=64 fps=1 size=3840x2160 | outbound-rtp framesEncoded=62 active=true encoder=libaom limit=none
t=13.0 media-source frames=71 fps=1 size=3840x2160 | outbound-rtp framesEncoded=69 active=true encoder=libaom limit=none
t=21.0 media-source frames=79 fps=1 size=3840x2160 | outbound-rtp framesEncoded=77 active=true encoder=libaom limit=none
```
### H.264/OpenH264 (a) animating
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=1.0 media-source frames=29 fps=29.866117404737384 size=1482x890 | outbound-rtp framesEncoded=25 active=true encoder=OpenH264 limit=none
t=2.0 media-source frames=58 fps=29 size=1482x890 | outbound-rtp framesEncoded=54 active=true encoder=OpenH264 limit=none
t=12.0 media-source frames=352 fps=30 size=1482x890 | outbound-rtp framesEncoded=348 active=true encoder=OpenH264 limit=none
t=20.0 media-source frames=587 fps=30 size=1482x890 | outbound-rtp framesEncoded=582 active=true encoder=OpenH264 limit=none
```

### H.264/OpenH264 (b) still window
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=1.0 media-source frames=1 fps=1.0559662090813093 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MISSING limit=none
t=2.0 media-source frames=2 fps=1 size=1482x890 | outbound-rtp framesEncoded=1 active=true encoder=OpenH264 limit=none
t=12.0 media-source frames=12 fps=1 size=1482x890 | outbound-rtp framesEncoded=6 active=true encoder=OpenH264 limit=none
t=20.0 media-source frames=20 fps=1 size=1482x890 | outbound-rtp framesEncoded=13 active=true encoder=OpenH264 limit=none
```

### H.264/OpenH264 (c1) whole screen, real desktop (NOT still: live content)
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=1.0 media-source frames=28 fps=30.075187969924812 size=3840x2160 | outbound-rtp framesEncoded=1 active=true encoder=OpenH264 limit=none
t=12.0 media-source frames=188 fps=14 size=3840x2160 | outbound-rtp framesEncoded=58 active=true encoder=OpenH264 limit=none
t=20.0 media-source frames=292 fps=13 size=3840x2160 | outbound-rtp framesEncoded=148 active=true encoder=OpenH264 limit=none
```

### H.264/OpenH264 (d) animating, paused t=5..15
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=5.0 media-source frames=145 fps=29 size=1482x890 | outbound-rtp framesEncoded=138 active=true encoder=OpenH264 limit=none
-- pause on
t=6.0 media-source frames=174 fps=29 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264 limit=none
t=7.0 media-source frames=204 fps=30 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264 limit=none
t=8.0 media-source frames=233 fps=29 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264 limit=none
t=12.0 media-source frames=351 fps=30 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264 limit=none
t=15.0 media-source frames=439 fps=30 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264 limit=none
-- pause off
t=16.0 media-source frames=469 fps=31 size=1482x890 | outbound-rtp framesEncoded=164 active=true encoder=OpenH264 limit=none
t=17.0 media-source frames=498 fps=30 size=1482x890 | outbound-rtp framesEncoded=194 active=true encoder=OpenH264 limit=none
t=18.0 media-source frames=527 fps=29 size=1482x890 | outbound-rtp framesEncoded=223 active=true encoder=OpenH264 limit=none
t=20.0 media-source frames=586 fps=30 size=1482x890 | outbound-rtp framesEncoded=282 active=true encoder=OpenH264 limit=none
```

### H.264/OpenH264 (c2) whole screen "Tela 1", fullscreen still target (truly still)
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=1.0 media-source frames=27 fps=29.15766738660907 size=3840x2160 | outbound-rtp framesEncoded=1 active=true encoder=OpenH264 limit=none
t=2.0 media-source frames=37 fps=10 size=3840x2160 | outbound-rtp framesEncoded=6 active=true encoder=OpenH264 limit=none
t=3.0 media-source frames=50 fps=13 size=3840x2160 | outbound-rtp framesEncoded=12 active=true encoder=OpenH264 limit=none
t=4.0 media-source frames=51 fps=1 size=3840x2160 | outbound-rtp framesEncoded=13 active=true encoder=OpenH264 limit=none
t=5.0 media-source frames=52 fps=1 size=3840x2160 | outbound-rtp framesEncoded=13 active=true encoder=OpenH264 limit=none
t=6.0 media-source frames=53 fps=1 size=3840x2160 | outbound-rtp framesEncoded=14 active=true encoder=OpenH264 limit=none
t=12.0 media-source frames=59 fps=1 size=3840x2160 | outbound-rtp framesEncoded=17 active=true encoder=OpenH264 limit=none
t=20.0 media-source frames=67 fps=1 size=3840x2160 | outbound-rtp framesEncoded=21 active=true encoder=OpenH264 limit=none
```
## Observation: hardware MF encoder run (not the product path)

### H.264 hardware MF encoder (a) animating
```
t=1.0 media-source frames=26 fps=26.34245187436677 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=2.0 media-source frames=56 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=13.0 media-source frames=377 fps=29 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=21.0 media-source frames=610 fps=28 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
```

### H.264 hardware MF encoder (b) still window
```
t=1.0 media-source frames=3 fps=3.0395136778115504 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=2.0 media-source frames=4 fps=1 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=13.0 media-source frames=15 fps=1 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=21.0 media-source frames=23 fps=1 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
```

### H.264 hardware MF encoder (c1) whole screen, real desktop (NOT still: live content)
```
t=1.0 media-source frames=26 fps=26.44964394710071 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=13.0 media-source frames=267 fps=13 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=21.0 media-source frames=421 fps=22 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
```

### H.264 hardware MF encoder (d) animating, paused t=5..15
```
t=5.0 media-source frames=143 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=6.0 media-source frames=172 fps=29 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
-- pause on
t=7.0 media-source frames=202 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=8.0 media-source frames=231 fps=29 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=13.0 media-source frames=377 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=15.0 media-source frames=436 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=16.0 media-source frames=465 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=17.0 media-source frames=472 fps=7 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=18.0 media-source frames=472 fps=0 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=21.0 media-source frames=472 fps=0 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
```

### H.264 hardware MF encoder (c2) whole screen "Tela 1", fullscreen still target (truly still)
```
t=1.0 media-source frames=25 fps=26.968716289104638 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=2.0 media-source frames=35 fps=10 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=3.0 media-source frames=55 fps=20 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=4.0 media-source frames=67 fps=12 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=5.0 media-source frames=86 fps=19 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=6.0 media-source frames=87 fps=1 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=13.0 media-source frames=94 fps=1 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
t=21.0 media-source frames=102 fps=1 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder) limit=none
```

## Task 8 — Document PiP

- Needed a Rust change not in the plan: `documentPictureInPicture.requestWindow` in the Patio WebView2 window failed
  with `InvalidStateError: Internal error: no window` (same in Edge: works). Cause: Tauri/wry only forwards WebView2's
  new-window request to the app when the window has an `on_new_window` handler (the popout spike had one; the product did
  not). Fix: the main window is now built in `app/src-tauri/src/lib.rs` (`create: false` in `tauri.conf.json`,
  `WebviewWindowBuilder::from_config` + `on_new_window(... Allow)`). The handler allows only `about:blank` (the PiP popup) and denies everything else; future external links must use an external-open path.
- `copyStyles` copies rules as text: checked `src/**/*.css` and there is no `url()` in any stylesheet, so no relative asset breaks in the PiP document.
- Replace behavior (tested on the test stack, A = Tauri viewer, B and C sharing): detaching a second share closes the
  current PiP window first (our code, `pagehide` of the old one is ignored), then requests a new one. Result: one PiP
  target only, the first share returns to the grid, the second shows "Destacado" in the grid.
- Other checks: CDP click on "Destacar" works as the gesture (PiP target `about:blank` appears); `<video>` frames advance
  (301 -> 363 in 2 s); main minimized: PiP frames keep advancing; `window.close()` in the PiP returns the share to the
  grid; "Trazer de volta" closes it; the sharer stopping closes the PiP and the grid shows "parou de compartilhar".
- "On top of a game" remains for the user (M1).
- M1 user check (from Task 11, check 12): fullscreen of a watched share in the release app, with a real click.

## M1 (user, 2026-11-09) and Task 12 — video PiP replaces Document PiP

- **M1 test 1, window-audio isolation: ✅.** Window share of Brave with audio: only Brave reaches the viewer, clean,
  stereo, in sync; another app playing at the same time is not heard. Harness finding first: `share-clients.ps1`
  launched client A with `--use-fake-device-for-media-stream`, which in WebView2 replaces the getDisplayMedia loopback
  ("Application Audio") with the fake beep — the viewer received a 400 Hz pulse train, not the window. Client A
  relaunched without it; `-RealMedia` added to the script (`3d3d5be`) for share-audio checks.
- **M1 test 1b, full screen: ✅ (with a UX note).** Whole-PC audio reaches the viewer, as designed. `restrictOwnAudio`
  verified by measurement: the sharer app's own playback (the viewer's mic beeps played by client A) is **not** in the
  share audio, while a tone played by another process (Edge) is. The echo the user heard came only from the viewer
  running on the same PC. The full-screen warning is shown in the dialog (orange, under "Incluir áudio") but the user
  did not notice it → decision for the user (see the 3b closing summary).
- **M1 extra, fullscreen of a watched share (release exe, real click): ✅** — whole monitor, animation keeps running,
  Esc returns.
- **M1 test 2, Destacar over a game: ❌ → replaced.** Document PiP opened as a normal window (WebView2 default popup via
  `on_new_window` → `Allow`), and the Tauri `Create` window tried next (`e7afaa8`) was also a normal window and left a
  white window on "Voltar para o app". The user chose the browser's **video PiP** (spec amended, Task 12).
- **Task 12 harness checks (release exe built 18:53, test stack, A = Tauri viewer; B and C = Edge sharers): ✅**
  - "Destacar" (CDP real click) → `document.pictureInPictureElement` is that share's `<video>`; card shows
    "Destacado / Trazer de volta"; the element takes the PiP window size (`--pip-w/--pip-h` = 480×288 default).
  - Main window minimized and in front: received 57–58 fps both ways, sender 57 fps (`qualityLimitationReason=none`).
    An earlier 1 fps reading came from the **source**: the captured Edge window was occluded and Edge throttled it.
  - `document.exitPictureInPicture()` → card back to normal, "Destacar" back.
  - Detaching from the rail, then detaching the main share → only the second is in PiP, the first card is normal,
    stable after 6 s. (Layer change not observable here: the 986×592 source is below the simulcast/SVC thresholds.)
  - Sharer re-shares within 5 s ("Trocar" + pick) while detached → PiP stays open and plays the new track (59
    frames/2 s). Sharer stops → PiP stays 5 s (grace), then exits; the card shows "parou de compartilhar".
  - `window.open('https://example.com/')` → `null`, no new window or target (`on_new_window` denies everything).
- **M1 test 2 redo with the user (video PiP, release exe): ✅** — stays on top of a borderless game, sharp when
  large, resizes smoothly keeping the aspect ratio; "Trazer de volta" and the PiP's own back/close return the share to
  the grid. Share volume while detached: from the person's tile volume popover ("Som da tela"), not in the PiP.
- **M1 test 3a, 60 fps / AV1 / Movimento (window: a Battlefield 6 YouTube video in Brave; viewer = Edge): ✅** — user:
  fluid, no blocking or smearing noticed, sharp again as soon as motion stops, no stutter after the start. Sharer:
  libaom, 1920×1080, 32–33 fps (= the source: `media-source.framesPerSecond=33`, a ~30 fps video; window capture only
  gets the frames the window draws), `qualityLimitationReason=none` (cpu 0 s / bandwidth 0 s in 40 s), RTT 1 ms, 0 lost.
  Viewer: D3D11 hardware AV1 decode, 1920×1080, 0 dropped; `freezeCount=4` (3.2 s) all at the start, none after.
- **M1 test 3b, 30 fps / H.264 / Texto e detalhes (text page in Brave): ✅** — user: small text readable, scrolling fine,
  sharp again almost at once. Sharer: OpenH264 (CBP 42e01f), 1920×1080, 10–12 fps (static page produces few frames),
  `qualityLimitationReason=none`. Viewer: hardware H.264 decode, 0 lost / 0 dropped. `freezeCount=13` (7.8 s) is not
  a problem signal for static content: Chromium counts any long gap between frames, and a still page sends none.
- **Known limitation (not a bug):** a **minimized** shared window freezes on its last frame (Windows stops drawing it;
  share audio keeps going). A fully covered Chromium window may be throttled (seen: 1 fps). Workaround: don't minimize
  the shared window, or share the full screen. A "window minimized" notice for the sharer is a possible later feature.
- **User decision (2026-11-09): no extra notices.** Neither a more visible full-screen-audio warning nor a
  "window minimized" notice for the sharer: the Windows picker already asks about audio. The dialog text stays as is.
- **Carry into 3c:** check a **2560×1080 source** in the harness — in M2 the viewer stats read 1920×1080 for cri's
  ultrawide screen although the image looked normal (no stretching, no bars).
- **One PiP at a time, enforced (before the merge):** every share `<video>` (grid and self-preview) has
  `disablePictureInPicture` except while "Destacar" detaches it, so the browser's own PiP entry points cannot open a
  second PiP or leave a stale "Destacado" card (deferred Task 12 review minor, fixed at the user's request).
- **Minor findings (deferred):** the share log prints the stored content hint (`hint=detail`) even with AV1, where
  livekit forces motion → log the effective hint; the diagnostics panel shows `bitrateKbps=-` (single snapshot, no
  rate) → compute from two samples or drop the field.

## Task 11 — End-to-end

Run 2026-11-09 on the test stack (`backend/config.e2e.local.toml`, accounts `e2e-admin` / `e2e-member` / `e2e-third`), harness with client A =
**release exe** (`share-clients.ps1 -Start -App exe`; CDP on 9222 works on the release build through
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`), client B = Edge (9223), client C = Edge (9225, started by hand with the same flags for the
two-share checks), capture target `share-target.html?tone=440`. A and C reach the server through `https://host.tailnet.ts.net`
(the release CSP only allows https/wss). No product code changed. Harness tooling changed: `pick-source.ps1 -Audio` (ticks the picker's
"share audio" box; the share button is then named "Compartilhar com áudio", so the button match is now `^(Compartilhar|Share)`).

### Step 1 — `app/scripts/measure-call-load.ps1`

Samples app + `msedgewebview2.exe` descendants every 2 s with `Win32_PerfFormattedData_PerfProc_Process` (`PercentProcessorTime` summed and
divided by the logical core count, `WorkingSetPrivate`), prints min / median / max. Validated: a `node` busy loop (one core of 16) reads
`cpu min=5.8 median=6.2 max=6.6`; the idle release app reads `cpu 0.0 %`, `ram 109.2 MB` (7 processes, logged in as e2e-member, harness profile). The busy loop validates the CPU math only; WebView2 child-process discovery under load is first exercised in M2.

### Step 2 — release build

`npm run tauri build` only produces `patio.exe` (`bundle.active` is `false` in `tauri.conf.json`); the installer needs
`npm run tauri build -- --bundles nsis` (config not touched).

- Installer: `app/src-tauri/target/release/bundle/nsis/Patio_0.1.0_x64-setup.exe`, **1,581,695 bytes (1.51 MiB)**
- SHA-256: `38C4D84C73482A5D26407B830D7D94D92E2BD3E22D3765D91AC05623248C9140`
- `patio.exe`: 4,469,760 bytes. Built from commit `2cd2ca4`.
- **Superseded after M1** (rebuilt from `06374ec`, final code incl. Task 12 video PiP): `Patio_0.1.0_x64-setup.exe`
  **1,582,862 bytes (1.51 MiB)**, SHA-256 `2B91039E9154B50E046CCD6A8E902714FD51F03C106C9EBC31D5077C49248994`. This is
  the M2 installer. `measure-call-load.ps1` also runs under Windows PowerShell 5.1 (`powershell -ExecutionPolicy Bypass
  -File measure-call-load.ps1 -Seconds 60`), checked 2026-11-09.

### Step 3 — checks

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Ceiling: `max_fps = 30` | ✅ | dialog radios `30 fps:true`, `60 fps:false:disabled`; hint `60 fps: o servidor permite até 30 fps`. `localStorage share-prefs.v1` = `{"2":{"fps":60,"contentHint":"detail","includeAudio":true}}` yet the dialog opened with 30 fps selected (remembered 60 opens as 30). |
| 2 | Ceiling: back to the normal config | ✅ | temp config deleted, stack restarted with `config.e2e.local.toml`: `60 fps:true` and checked (the remembered 60 applies again). |
| 3 | Codec change shows in Configurações → Compartilhamento | ✅ | dialog: click `H.264` gives `AV1 (padrão):false`, `H.264:true` (Texto e detalhes enabled); Configurações → Compartilhamento: `["AV1 (padrão):false","H.264:true"]`. |
| 4 | "(padrão)" follows the server codec | ✅ | temp config `codec = "h264"`: `AV1:false`, `H.264 (padrão):true`. Normal config again: `AV1 (padrão)`, `H.264`. |
| 5 | Window close ends the share | ✅ | killed the target window while A (release) shared video+audio: share log `live codec=av1` then `stop reason=ended` (7.5 s later), publications back to `["microphone"]`. |
| 6 | "Trocar…" | ✅ | click "Trocar o que estou compartilhando": publications `["microphone"]`, `.share-dialog` open again. |
| 7 | "Parar de compartilhar" | ✅ | log `stop reason=user`, dock back to "Compartilhar", viewer B logs `subscribe 2 video=false audio=false`. |
| 8 | Leave while sharing: capture tracks ended | ✅ | A (release): before `["video:live","audio:live"]`, after "Sair da chamada" `["video:ended","audio:ended"]`, log `stop reason=room-teardown`. C (Edge): `video:live` to `video:ended`. |
| 9 | Switch channel with the dialog open: nothing published | ✅ | A, dialog open, join "E2E voice 2" (created via API in the test DB): `.share-dialog` gone, publications `["microphone"]` in `voice-3`, no `share request` line. The click was programmatic (the scrim blocks a real click). |
| 10 | Watch / unwatch | ✅ | B "Parar de assistir": 0 `<video>`, `screen_share.isSubscribed=false`; "Assistir": `1482x890 t=3.0`, `isSubscribed=true`. |
| 11 | Focus | ✅ | B watching A and C: `["player | e2e-third","player compact | e2e-member"]`; click "Ver a tela de e2e-member em destaque": `["player | e2e-member","player compact | e2e-third"]`; the sound slider appears on the focused one. |
| 12 | Fullscreen | ⚠️ Edge only; release exe not verified | B (Edge), CDP click "Tela cheia": `document.fullscreenElement.className = "player full"`, controls kept (`Destacar, Estatísticas, Sair da tela cheia, Parar de assistir`); `exitFullscreen()` gives null. Not re-tried in the release exe (earlier finding: needs a real OS click there). |
| 13 | Destacar (PiP) | ✅ | B: CDP click, target `about:blank` appears, grid shows "Trazer de volta"; PiP `totalVideoFrames` 134 to 255 in 2 s. Same on A (release): PiP target appears, "Trazer de volta" returns it. |
| 14 | Minimize rule | ✅ | A (release) minimized through UIA `WindowPattern` (Win32 `ShowWindow` did not restore the Tauri window): `isDesired=false, isSubscribed=false, hidden=true, visibilityState="visible"`, videos `0 t=0`; restored: `isDesired=true, isSubscribed=true, hidden=false`, `1482 t=4.1`. |
| 15 | Detached share stays subscribed while minimized | ✅ | A with the share in PiP, main window minimized: `desired=true, sub=true, hidden=true`; PiP `totalVideoFrames` 168 to 229 in 2 s; restored + "Trazer de volta": `sub=true, hidden=false`. |
| 16 | Share-audio volume 0/100/200 % | ✅ | B watching A (release, window with sound, picker audio box on): slider 0 gives `getVolume('screen_share_audio')=0`, 100 gives `1`, 200 gives `2`, output `0 %`/`100 %`/`200 %`; mic volume stays `1`. Audio really arrives: an analyser on B's received track reads `max=1` (A's local capture track `max=1.13`). |
| 17 | Self-preview thumbnail | ✅ | A sharing: `video.self-preview` `videoWidth=1482`, `readyState=4`. |
| 18 | Watchdog: watched animated share, no false positive | ✅ | A (release, AV1, 60 fps requested) shared the animated target 09:40:30 to 09:43:28 (~3 min), B watching: `framesDecoded` 625, 2356, 4088, 5820, 7550 over 2 min (~57.7 fps), `framesDropped=0`, `decoderImplementation=ExternalDecoder (D3D11VideoDecoder)`. Share log of A and B: 0 lines with `watchdog` / `stall`. |
| 19 | Watchdog: still target, no false positive | ✅ | still target (`?still=1`), 09:44:33 to 09:47:40 (~3 min), B watching: `framesDecoded` 15, 55, 95, 135 (1 fps, samples 40 s apart), `framesDropped=0`. Share log of A: 0 `watchdog` / `stall` lines. |
| 20 | Diagnostics copied from both sides | ✅ | "copiar estatísticas" shows `Copiado` on A (`role=sharer`) and B (`role=viewer`); the text block was read (below). |
| 21 | Release idle RAM < 150 MB | ✅ | `measure-idle-ram.ps1`, release exe, 60 s warmup, harness profile (e2e-member, restored session, not in a call), 7 processes, 23 samples: **min 104.1 / median 104.2 / max 105.1 MB**, PASS (3a: median 98.2 MB). |

Tally: 20 ✅, 1 ⚠️ (check 12), 0 ❌. (Times above are the machine's local time as in the share logs, UTC-3 relative to the diagnostics header.)

Notes from the run (harness, not product issues):
- Share audio is silent when the target page's `AudioContext` is still suspended at capture time (first run: local track `max=0`,
  receiver `totalAudioEnergy=0`): click the target window once (`cdp.mjs 9224 click canvas`), then start the share. After that the track reads `max=1.13`.
- The receiver's `totalAudioEnergy` stays 0 even with audio arriving (share audio plays through WebAudio, so inbound stats see no playout);
  use an analyser on the track instead.
- Share log without opening the panel: the `Call` object (`window.__call.shareLog.lines()`), found through the React fiber of `#root`.
- A (release) and B decoded the AV1 window share with the hardware path (`D3D11VideoDecoder`) on this PC.

#### Diagnostics, sharer side (A, release exe, still target)

```
role=sharer  fps=1  freezeCount=-  qualityLimitationReason=none  encoderImplementation=libaom  powerEfficientEncoder=false
codec=video/AV1  sdpFmtpLine=level-idx=5;profile=0;tier=0  bitrateKbps=0.5  framesEncoded=186  keyFramesEncoded=2  framesSent=186
packetsSent=198  frameWidth=1482  frameHeight=890  pliCount=1  nackCount=0  qualityLimitationResolutionChanges=0
qualityLimitationDurations={"bandwidth":0,"cpu":0,"none":184.902,"other":0}  remote.packetsLost=0  remote.roundTripTime=0.001
media-source.frames=186  media-source.framesPerSecond=1
```

#### Diagnostics, viewer side (B, Edge dev; same moment)

```
role=viewer  fps=1  freezeCount=0  codec=video/AV1  framesReceived=189  framesDecoded=189  keyFramesDecoded=1  framesDropped=0
packetsReceived=196  packetsLost=0  jitter=0  totalFreezesDuration=0  decoderImplementation=ExternalDecoder (D3D11VideoDecoder)
frameWidth=1482  frameHeight=890  audio.packetsLost=0  audio.concealedSamples=0
```

Both blocks also carry the share log (`share request fps=60 hint=detail audio=true codec=av1`, `captured 1920x1080@60 surface=window ... + audio`,
`audio getSettings channelCount=2 restrictOwnAudio=true`, `published video`, `published audio`, `live codec=av1`, `stop reason=user|ended|room-teardown`,
`subscribe <id> video=.. audio=..`). First run without the picker audio box: `captured ... (audio missing)` and the "sem som" notice appeared, as designed.

### Step 6 — commands

- App `npm run check`: `tsc --noEmit` clean; vitest `Test Files 28 passed (28)`, `Tests 346 passed (346)`.
- App `npm run build`: `tsc --noEmit && vite build`, `built in 203ms` (only the usual >500 kB chunk warning).
- Backend `cargo fmt --check`: exit 0 (no output).
- Backend `cargo clippy --all-targets -- -D warnings`: `Finished dev profile`, exit 0.
- Backend `cargo test`: 14 suites, 157 passed, 0 failed (lib 58, api_types 6, auth 15, channels 9, health 4, invites 9, migrations 3, rate_limit 7, ...).
- `app/src/dev/` does not exist (`ls: cannot access 'app/src/dev'`).
- Stack at the end: harness stopped (`share-clients.ps1 -Stop`, client C included), temp configs `config.e2e-cap30.local.toml` / `config.e2e-h264.local.toml`
  deleted (git-ignored by `*.local.*`; only `config.e2e.local.toml` and `config.local.toml` remain), definitive stack running
  (`backend.exe --config backend\config.local.toml`; ports 3100 and 7880 LISTENING; `tailscale serve` untouched).
- Test DB leftover: voice channel "E2E voice 2" (id 3) was created in the test database for check 9.

### M2 (user + cri)

Run by the user and cri; the agent measured the user PC. Definitive database, release installer on both PCs
(`Patio_0.1.0_x64-setup.exe`, SHA-256 above; rebuild with `npm run tauri build -- --bundles nsis` if the code changes). Both share at the same time
(one screen each, **AV1, 1080p**, the dialog's default content hint), **each watching the other's share**. To collect, on **each** PC:

1. `pwsh app/scripts/measure-call-load.ps1 -Seconds 60` while both shares run and are watched: CPU % (of the whole CPU) and private RAM MB, min/median/max.
2. "copiar estatísticas" for the **watched** share (viewer: `decoderImplementation`, fps, `framesDropped`, `totalFreezesDuration`).
3. "copiar estatísticas" for the **own** share (`encoderImplementation`, `qualityLimitationReason`).

cri only runs the script and clicks "copiar" once; the user sends the outputs. Step 5 (observe in real use: game share CPU cost and
`qualityLimitationReason`, detail x motion impression, raw share audio across two PCs, any watchdog switch log line) is also pending.

**Run 2026-11-09 ~20:20–20:40 (local time), definitive database, release installer `2B91039E…` (from `06374ec`) on both
PCs, over Tailscale.** The user shares a **window with audio** (a YouTube game video in Brave, ~30 fps source); cri shares
his **full screen with audio** (2560×1080 ultrawide monitor). AV1, 60 fps requested, each watching the other.

| | user PC (16 logical cores) | cri PC |
|---|---|---|
| CPU % of whole CPU, min / median / max (60 s, 25 samples) | 3.4 / **11.0** / 17.8 | not measured (user: hardware nearly the same as the user's) |
| private RAM MB, min / median / max | 486.2 / **487.8** / 489.1 | not measured |
| viewer (watching the other) | `decoderImplementation=ExternalDecoder (D3D11VideoDecoder)`, AV1 1920×1080, fps 33, `framesDropped=28` / 2669 received, `packetsLost=0`, `freezeCount=37`, `totalFreezesDuration=26.055` (cri's screen: a still terminal) | `decoderImplementation=ExternalDecoder (D3D11VideoDecoder)`, AV1 1920×1080, fps 33, `framesDropped=0`, `packetsLost=0`, `freezeCount=0` |
| sharer (own share) | `libaom`, 1920×1080, fps 33 (= `media-source` 33), 3524.7 kbps, `qualityLimitationReason=none` (cpu 0 / bandwidth 0 of 43 s), RTT 1 ms, 0 lost | `libaom`, captured 2560×1080, fps 14 (= `media-source` 14, mostly still screen), `qualityLimitationReason=none` (cpu 0 / bandwidth 0 of 188 s), RTT 24 ms, `nackCount=160`, 0 lost after retransmission |

- **Mandatory check (two-PC version): ✅** — AV1 decoded in hardware on both PCs while both encode AV1 in software;
  neither encoder was ever limited by CPU or bandwidth. An earlier 10 s sample on the user PC read median 20.3 % CPU /
  481 MB (state not recorded; not used).
- The user's freeze counter while watching cri's still terminal (37 / 26 s, 1 % frames dropped) matches the static-content
  pattern of M1 test 3b (irregular 14–33 fps source); the user saw a normal image. Kept as a thing to observe.
- cri's 2560×1080 screen: the viewer stats read 1920×1080, but the user saw a **normal image, no stretching, no black
  bars**.
- **Full reconnect (Tailscale off ~10 s, then on) while both share and watch: works as expected** (user).
- Raw stats text (both sides) is in the session transcript of 2026-11-09; the fields above are copied verbatim.

Note: the spec's three-PC scenario (two sharers + one viewer of both) stays **pending until a third person joins** (user, 2026-11-09); M2 measures the two-PC version.
