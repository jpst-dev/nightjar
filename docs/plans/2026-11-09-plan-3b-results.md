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

- **Q1 — yes.** `sender.getStats()` has `media-source` (`kind: video`) with `frames`, `framesPerSecond`, `width`,
  `height` for a screen-capture track in WebView2 (no field was `MISSING`), for AV1 and H.264/OpenH264, window and screen.
- **Q2 — yes.** (a) animating window: `frames` rises 29-30/s, 234-235 per 8 s (AV1 381 -> 615, OpenH264 t=13 -> 21);
  `framesEncoded` follows (AV1 +234, OpenH264 +234).
- **Q3 — still source = 8 frames per 8 s (~1 Hz refresh), below the 15 limit.**
  - AV1: (b) still window `frames` +8, `framesEncoded` +8; (c2) fullscreen still on "Tela 1" +8 / +8.
  - OpenH264: (b) +8 / `framesEncoded` +7; (c2) +8 / `framesEncoded` +4 (the encoder may skip duplicates).
  - (c1): the real desktop is not still (live content), `frames` rose 12-29/s; it says nothing about stillness.
- **Q4 — yes for both codecs.** (d) paused 10 s: `frames` keeps rising ~29-30/s, `outbound-rtp.active` = false,
  `framesEncoded` flat (AV1 178, OpenH264 142) for the whole pause, and it resumes rising right after un-pausing.

### Gate verdict

Q1 yes; Q3 max 8 frames per 8 s (< 15), also with OpenH264; Q4 `framesEncoded` flat while paused with
`active=false`, both codecs. **Gate passed: thresholds confirmed** (Task 5 uses its thresholds unchanged).

### Limitation for Task 5: a hardware-encoder stall can also freeze the source frames

Observation from the first H.264 run, **hardware MF encoder, not the product path** (default H.264 profile
negotiated `MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)`): `framesEncoded` stayed 0 in every
scenario while `media-source.frames` kept rising, and after un-pausing in (d) `media-source.frames` itself froze
(472, `framesPerSecond` 0 from t=18 on). So a stalled encoder is not always "`media-source.frames` rising while
`framesEncoded` flat": the backed-up pipeline can freeze the source frames as well, and the watchdog (Task 5)
must not assume source frames keep rising during a stall. This did not happen with OpenH264 or AV1.

### Raw lines (verbatim, trimmed per scenario; t = seconds since capture start)


### AV1 (a) animating
```
t=1.0 media-source frames=29 fps=29.743589743589745 size=1482x890 | outbound-rtp framesEncoded=28 active=true encoder=libaom
t=2.0 media-source frames=58 fps=29 size=1482x890 | outbound-rtp framesEncoded=57 active=true encoder=libaom
t=13.0 media-source frames=381 fps=29 size=1482x890 | outbound-rtp framesEncoded=380 active=true encoder=libaom
t=21.0 media-source frames=615 fps=29 size=1482x890 | outbound-rtp framesEncoded=614 active=true encoder=libaom

```
### AV1 (b) still window
```
t=1.0 media-source frames=2 fps=2.032520325203252 size=1482x890 | outbound-rtp framesEncoded=1 active=true encoder=libaom
t=2.0 media-source frames=3 fps=1 size=1482x890 | outbound-rtp framesEncoded=2 active=true encoder=libaom
t=13.0 media-source frames=14 fps=1 size=1482x890 | outbound-rtp framesEncoded=12 active=true encoder=libaom
t=21.0 media-source frames=22 fps=1 size=1482x890 | outbound-rtp framesEncoded=20 active=true encoder=libaom

```
### AV1 (c1) whole screen, user desktop (NOT still: live terminal content)
```
t=1.0 media-source frames=28 fps=30.139935414424112 size=3840x2160 | outbound-rtp framesEncoded=22 active=true encoder=libaom
t=13.0 media-source frames=204 fps=12 size=3840x2160 | outbound-rtp framesEncoded=199 active=true encoder=libaom
t=21.0 media-source frames=383 fps=29 size=3840x2160 | outbound-rtp framesEncoded=374 active=true encoder=libaom

```
### AV1 (d) animating, paused t=5..15
```
t=5.0 media-source frames=146 fps=30 size=1482x890 | outbound-rtp framesEncoded=144 active=true encoder=libaom
t=6.0 media-source frames=174 fps=29 size=1482x890 | outbound-rtp framesEncoded=173 active=true encoder=libaom
-- pause on
t=7.0 media-source frames=204 fps=30 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom
t=8.0 media-source frames=233 fps=29 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom
t=15.0 media-source frames=438 fps=29 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom
t=16.0 media-source frames=467 fps=29 size=1482x890 | outbound-rtp framesEncoded=178 active=false encoder=libaom
-- pause off
t=17.0 media-source frames=496 fps=29 size=1482x890 | outbound-rtp framesEncoded=199 active=true encoder=libaom
t=18.0 media-source frames=526 fps=30 size=1482x890 | outbound-rtp framesEncoded=229 active=true encoder=libaom
t=21.0 media-source frames=614 fps=30 size=1482x890 | outbound-rtp framesEncoded=317 active=true encoder=libaom

```

### H264/OpenH264 (a) animating
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=1.0 media-source frames=29 fps=29.866117404737384 size=1482x890 | outbound-rtp framesEncoded=25 active=true encoder=OpenH264
t=2.0 media-source frames=58 fps=29 size=1482x890 | outbound-rtp framesEncoded=54 active=true encoder=OpenH264
t=13.0 media-source frames=381 fps=29 size=1482x890 | outbound-rtp framesEncoded=377 active=true encoder=OpenH264
```

### H264/OpenH264 (b) still window
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=1.0 media-source frames=1 fps=1.0559662090813093 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MISSING
t=2.0 media-source frames=2 fps=1 size=1482x890 | outbound-rtp framesEncoded=1 active=true encoder=OpenH264
t=13.0 media-source frames=13 fps=1 size=1482x890 | outbound-rtp framesEncoded=6 active=true encoder=OpenH264
```

### H264 (c1) whole screen, user desktop (NOT still: live terminal content)
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=1.0 media-source frames=28 fps=30.075187969924812 size=3840x2160 | outbound-rtp framesEncoded=1 active=true encoder=OpenH264
t=13.0 media-source frames=201 fps=13 size=3840x2160 | outbound-rtp framesEncoded=65 active=true encoder=OpenH264
```

### H264/OpenH264 (d) animating, paused t=5..15
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=5.0 media-source frames=145 fps=29 size=1482x890 | outbound-rtp framesEncoded=138 active=true encoder=OpenH264
-- pause on
t=6.0 media-source frames=174 fps=29 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264
t=7.0 media-source frames=204 fps=30 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264
t=8.0 media-source frames=233 fps=29 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264
t=15.0 media-source frames=439 fps=30 size=1482x890 | outbound-rtp framesEncoded=142 active=false encoder=OpenH264
-- pause off
t=16.0 media-source frames=469 fps=31 size=1482x890 | outbound-rtp framesEncoded=164 active=true encoder=OpenH264
t=17.0 media-source frames=498 fps=30 size=1482x890 | outbound-rtp framesEncoded=194 active=true encoder=OpenH264
t=18.0 media-source frames=527 fps=29 size=1482x890 | outbound-rtp framesEncoded=223 active=true encoder=OpenH264
```

### H264 (c2) whole screen "Tela 1", fullscreen still target (truly still)
```
negotiated video/H264 fmtp=level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f
t=1.0 media-source frames=27 fps=29.15766738660907 size=3840x2160 | outbound-rtp framesEncoded=1 active=true encoder=OpenH264
t=13.0 media-source frames=60 fps=1 size=3840x2160 | outbound-rtp framesEncoded=17 active=true encoder=OpenH264
```

## Observation: hardware MF encoder run (not the product path)
### H264 hardware MF encoder (AMDh264Encoder) (a) animating
```
t=1.0 media-source frames=26 fps=26.34245187436677 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=2.0 media-source frames=56 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=13.0 media-source frames=377 fps=29 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=21.0 media-source frames=610 fps=28 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)

```
### H264 hardware MF encoder (AMDh264Encoder) (b) still window
```
t=1.0 media-source frames=3 fps=3.0395136778115504 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=2.0 media-source frames=4 fps=1 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=13.0 media-source frames=15 fps=1 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=21.0 media-source frames=23 fps=1 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)

```
### H264 hardware MF encoder (AMDh264Encoder) (c1) whole screen, user desktop (NOT still: live terminal content)
```
t=1.0 media-source frames=26 fps=26.44964394710071 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=13.0 media-source frames=267 fps=13 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=21.0 media-source frames=421 fps=22 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)

```
### H264 hardware MF encoder (AMDh264Encoder) (d) animating, paused t=5..15
```
t=5.0 media-source frames=143 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=6.0 media-source frames=172 fps=29 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
-- pause on
t=7.0 media-source frames=202 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=8.0 media-source frames=231 fps=29 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=15.0 media-source frames=436 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=16.0 media-source frames=465 fps=30 size=1482x890 | outbound-rtp framesEncoded=0 active=false encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=17.0 media-source frames=472 fps=7 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=18.0 media-source frames=472 fps=0 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=21.0 media-source frames=472 fps=0 size=1482x890 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)

```
### AV1 (c2) whole screen "Tela 1", fullscreen still target (truly still)
```
t=1.0 media-source frames=12 fps=12 size=3840x2160 | outbound-rtp framesEncoded=10 active=true encoder=libaom
t=13.0 media-source frames=71 fps=1 size=3840x2160 | outbound-rtp framesEncoded=69 active=true encoder=libaom
t=21.0 media-source frames=79 fps=1 size=3840x2160 | outbound-rtp framesEncoded=77 active=true encoder=libaom

```
### H264 hardware MF encoder (AMDh264Encoder) (c2) whole screen "Tela 1", fullscreen still target (truly still)
```
t=1.0 media-source frames=25 fps=26.968716289104638 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=13.0 media-source frames=94 fps=1 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
t=21.0 media-source frames=102 fps=1 size=3840x2160 | outbound-rtp framesEncoded=0 active=true encoder=MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)
```
