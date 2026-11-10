# Plan 3c — results

## Task 2 — RNNoise "Forte" (commits `ea7bf4f`, `c1b03e5`)

**Measurement accepted by the user (2026-11-09):** `inbound-rtp` `audioLevel` reads 0 in this app (remote
audio plays through WebAudio), so levels come from an `AnalyserNode` on the received track. The noise
criterion (≥ 15 dB below "Padrão") is judged with the **automatic gate** (the real-use mode): **15.1–17.8 dB**
✅ (gate forced open: 13.1–15.9 dB, recorded only). Speech "within 6 dB" is judged by **mean and p75**
(≤ 1.3 dB / ≤ 0.9 dB) ✅; the median is unstable on speech with pauses. Synthetic audio
(`app/scripts/make-test-audio.ps1`); the real proof is M1 in Task 8 with a real voice and keyboard.

Raw numbers, as recorded by the implementer:

Setup: test stack (`deploy\start-local.ps1 -Config backend\config.e2e.local.toml`), A = release
`patio.exe` built from this code (e2e-member, harness WebView2 profile), B = Edge on vite
(e2e-admin) with `-MicFileB`. Both in "E2E voice". Mode switches were made by calling
`mic.setNoiseMode(...)` on the call's Mic through CDP (the UI for the three modes is Task 3).

**How the level was measured (deviation from the brief):** `inbound-rtp` `audioLevel` is **0** on the
receiver in every sample (`statAudioLevel: 0`), same cause as 3b's `totalAudioEnergy = 0` note (the
app plays remote audio through WebAudio). Levels below are from an `AnalyserNode` on the received mic
track on A: RMS of a 170 ms window every ~170 ms, in dBFS. Columns: **median / mean (RMS over the
window) / p75 / max**.

### Task 2 — Noise (`noise.wav`, 10 s windows, B's capture AGC on)

B's gate forced open (manual, −80 dB), after 12 s settling, three consecutive windows:

```
standard:  -40.8 / -36.3 / -33.5 / -29.6     (AGC still rising)
           -33.9 / -33.5 / -32.6 / -29.0
           -34.1 / -33.5 / -32.2 / -28.3
strong:    -49.1 / -46.2 / -43.9 / -38.1
           -47.2 / -45.4 / -43.8 / -39.3
           -49.8 / -47.7 / -45.6 / -40.4
```

B's gate on automatic (the default "P3" gate):

```
standard:  -55.6 / -40.6 / -42.3 / -31.1     (first window after the switch)
           -35.5 / -35.5 / -34.7 / -30.9
           -35.5 / -34.7 / -33.3 / -29.5
strong:    -53.3 / -47.9 / -46.8 / -40.7
           -50.7 / -47.6 / -45.7 / -39.6
           -50.6 / -48.1 / -46.0 / -40.7
```

Median difference strong vs standard (settled windows): gate automatic **15.1 to 17.8 dB**; gate
forced open **13.1 to 15.9 dB**. Reference from an earlier run (gate open, shorter settling):
standard −40.7 / −39.4 median, strong −43.2 then −51.4, "off" −33.5.

Criterion "≥ 15 dB below standard": met with the default gate, not consistently met with the gate
forced open.

### Task 2 — Speech (`speech.wav`, 21.7 s = one full loop, gate open)

Median is unstable for this file (about half the windows are pauses between words, so the median
sits on the speech/pause edge): within one mode it moved by up to 9 dB between identical runs.

```
run 1 (A release):  standard  -26.7 / -22.4 / n/a / -14.1      -24.0 / -23.4 / n/a / -16.4
                    strong    -33.4 / -22.9 / n/a / -14.0      -24.4 / -22.0 / n/a / -11.9
run 2 (A debug exe): standard -24.3 / -22.7 / -20.6 / -15.7    -30.9 / -23.2 / -20.8 / -15.3
                     strong   -31.3 / -22.5 / -20.2 / -14.1    -26.0 / -23.7 / -21.5 / -16.6
```

Mean: standard −22.4 to −23.4, strong −22.0 to −23.7 (difference ≤ 1.3 dB). p75: ≤ 0.9 dB apart.
Median: standard −24.0 to −30.9, strong −24.4 to −33.4 (ranges overlap; worst pair 9.4 dB apart,
which is the same spread seen inside one mode). By mean and p75 the "within 6 dB" criterion holds;
by the brief's literal median it is not shown either way.

### Task 2 — Switch mid-call (B, standard → strong → standard)

```
before:    trackSid TR_AMX2QzzuriiT9f  mediaTrackId a116d2bc-...  capture NS true   rnnoise false
strong:    trackSid TR_AMX2QzzuriiT9f  mediaTrackId a116d2bc-...  capture NS false  rnnoise true
standard:  trackSid TR_AMX2QzzuriiT9f  mediaTrackId a116d2bc-...  capture NS true   rnnoise false
```

`localTrackUnpublished` events counted on the room: 0. Repeated in every later run (about 10
switches on B, 4 on A release `TR_AMbhoBqjf85H9G`): trackSid never changed, 0 unpublished.
Release exe loaded `http://tauri.localhost/assets/rnnoise_simd-BsE3sPy6.wasm` (SIMD build, app
origin, `fellBack: false`), so the committed CSP works in the release build.

### Task 2 — CPU (`measure-call-load.ps1 -Seconds 30`, A release in the call, 16 logical cores)

```
standard: cpu min=0.0 median=0.6 max=1.0   ram median=231.2 MB
strong:   cpu min=0.0 median=0.0 max=2.3   ram median=246.9 MB
standard: cpu min=0.0 median=0.0 max=1.7   ram median=237.8 MB
strong:   cpu min=0.0 median=0.3 max=2.9   ram median=229.6 MB
```

Median delta strong − standard: −0.6 and +0.3 (% of the whole CPU): below what this script can
resolve. A's mic was the fake device (beep), so RNNoise was processing real samples. RAM numbers are
in-call, not the idle check (Task 8).

### Task 2 — Fallback

A = `tauri build --debug` exe built with the CSP temporarily back to `script-src 'self'` (edit
reverted before commit; the debug exe was rebuilt afterwards with the committed CSP). A saved
`noiseMode: "strong"`, joined the call:

```
console.warn: denoise: load failed CompileError: WebAssembly.compile(): Compiling or instantiating
  WebAssembly module violates the following Content Security policy directive because 'unsafe-eval'
  is not an allowed source of script ... "script-src 'self' 'sha256-...' ..."
debugInfo: noise { mode: "strong", rnnoise: false, fellBack: true }, capture noiseSuppression: true
onNoiseFallback listener registered after the join: called 1 time (the start-time fallback)
standard → strong again: listener called 2 times, 1 warn, trackSid TR_AMaDMtXwbZ9G7s unchanged, 0 unpublished
```

Received level from A on B (A's mic = fake device beeps): `-77.1 / -24.0 / -32.4 / -15.8` and
`-73.3 / -23.2 / -23.1 / -15.9` (median is between beeps; mean and max show the audio arrives).
"Notice shown" was **not** checked: there is no notice UI until Task 3; what was checked is that the
listener Task 3 will use is called.

