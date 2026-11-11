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

## Task 1 — Settings for 3c (commit `c18d29b`)

- `Settings` gains `noiseMode` (`off`/`standard`/`strong`), `pttEnabled`, `pttBinding`, `pttReleaseMs` (0–1000,
  default 200), `closeToTray` (default true); `noiseSuppression` is gone (derived by `captureNoiseSuppression`).
- Migration of a 3b `settings.v1`: legacy `noiseSuppression:false` → `"off"`, `true`/missing → `"standard"`; every
  other 3b field is read as before (test with every 3b field non-default). The first save drops the
  `noiseSuppression` key.
- Checks at the time: `npm run check` 377/377, build ok. Review clean.
- Deferred minors: an invalid `noiseMode` plus a legacy bool uses the bool (real data never has it); a
  downgrade to a 3b build after 3c saved shows NS on (the key is gone).

## Task 2b — RNNoise load timeout (commit `9af1119`)

- `DENOISE_LOAD_TIMEOUT_MS = 3000`: a load that has not resolved is a failure (same fallback path); a late load
  is discarded and never routed in. Joining on "Forte" never hangs on the wasm.
- `npm run check` 404/404, build ok. Review clean.

## Task 3 / 3b — Noise mode UI and fallback notice (commits `98b383c`, `f5f81bc`)

- "Supressão de ruído" is a three-option control `Desligada` / `Padrão` / `Forte` with the brief's hints; the
  fallback notice `Não foi possível ligar a supressão forte. Usando a padrão.` shows on the stage (call Mic) and
  in the settings dialog (preview Mic, ruling).
- User decisions after Task 3 (Task 3b): the notice is cleared on any mode change (only that notice, never another
  one in the same slot); in a call with settings open it shows in the dialog too; the selection stays "Forte"
  during a fallback. A fallback that happened before the dialog opens stays stage-only (user decision).
- Visual checks on the test stack (screenshots in the task reports); `npm run check` 410/410 then 415/415.

## Task 4 — Push-to-talk native hooks (commits `a773ba9`, `9fe14b3`; fix rounds `eac816c`, `dc4b552`, `fefecbd`)

- `ptt.rs` / `ptt_keys.rs`: `WH_KEYBOARD_LL` / `WH_MOUSE_LL` on a dedicated `ptt-hooks` thread that exists only
  while a binding is set or a capture waits; a `ptt-worker` thread owns all state. The callbacks only enqueue
  (`try_send` on a bounded queue + `unpark`) and always return `CallNextHookEx`: no lock, no allocation, no panic
  path (user requirement 1). Hooks are removed on binding removal, binding change, capture end, app exit
  (`RunEvent::Exit` only), hook-thread end and worker death; in release `panic = "abort"` lets Windows remove them
  with the process (user requirement 2).
- Commands `ptt_set_binding`, `ptt_capture_next`, `ptt_key_name`; event `ptt {pressed}`. Injected input is ignored
  unless the app was started with `NIGHTJAR_PTT_ALLOW_INJECTED=1` (harness only; ruling).
- Finding outside the brief, kept by the user's decision: `device_event_filter(DeviceEventFilter::Always)` in
  `lib.rs`. Without it the keyboard hook received nothing while Nightjar's own window was in front (13 injected
  key events → `events=0`; with the line `events=13`). Verified with injected input only; the user checks real keys
  with Nightjar in front in M1.
- Measured (debug build, injected input): `max_callback_us` 0–18 in 53 removal lines (outliers 88 and 318 µs);
  `SendInput` round trip median +40 µs per key event, +10 µs per mouse move with our hook; a key-up dropped by a
  full queue was released by the 100 ms `GetAsyncKeyState` poll (Review Focus 1); quit with a binding active:
  process gone in 27–41 ms with `ptt: hooks removed`.
- Fix round 1 (review): `ptt-input.ps1` refuses by default (allow-listed foreground `patio`/`notepad`, anti-cheat
  process/service list, 2 s user idle, `-UserConfirmedNoGame`); shutdown only on `RunEvent::Exit`; hook thread
  end clears the hooked state. Fix round 2 (controller): BF6's `EAAntiCheatService` /
  `EAAntiCheat.GameServiceLauncher` / installer and prefix match on the anti-cheat families.
- Checks: fmt ok, clippy clean, `cargo test` 54/54, `npm run check` 415/415, build ok.
- **Not verified:** real keys and mouse buttons as a planned check, games, elevated foreground windows (Windows does
  not give their input to a normal process's hooks), CPU-saturated load.

### Incident during Task 4 Step 5 (2026-11-09, recorded for the user)

- One injected F13 press (~60 ms) reached **Battlefield 6** while it was the foreground window, with EA anti-cheat
  running, before the agent knew a game was open.
- The hidden test window could take the keyboard focus when it started (16 starts, one of them during the game)
  until `"focus": false` was added; four captures resolved with keys the user was typing; Notepad restored three of
  the user's tabs (closed untouched).
- Consequence, **new rule in `CLAUDE.md`** (user, 2026-11-10): input injection on the user's PC (`SendInput`,
  `ptt-input.ps1`, starting a window that can take the focus) needs the user's explicit ok in chat for each run,
  never while a game or anti-cheat runs; check the processes and tell the user before each run. `ptt-input.ps1`
  refuses by default.

## Task 5 — Push-to-talk in the app (commits `c1d6377`, `563c671`; fix rounds `c961d1c`, `164f920`, `3841ffc`)

- Rust (user decisions after Task 4): a dropped hook is re-installed by itself (3 tries 500 ms apart, then
  `ptt_hook_lost`; 4 hook-thread endings within 10 s → given up); the hook thread runs at `THREAD_PRIORITY_HIGHEST`;
  a capture only takes a press while Nightjar's window is in front. Idle detection (fix round 1, ruling): the bound
  key is polled every 250 ms while idle; two "down" reads with no hook press = a silent drop → press + re-install.
  Fix round 2 (ruling): an idle-detected press that ends through the pressed poll turns idle detection off for that
  binding (injected input opens the mic at most once per binding, ~0.5 s in).
- Page: gate `setTalk(null|true|false)` (closed = silence in the worklet, never LiveKit mute; a press opens at once
  with 30 ms pre-roll; release = `pttReleaseMs` then the 80 ms ramp); `ptt.ts` controller (mute wins, deafen mutes,
  unmute starts closed); dock pill `Aperte <tecla> para falar` (muted: `Microfone`; failed: no hint); Voz e áudio
  section `Apertar para falar` / `Definir tecla` / `Soltar depois de` (0–1000 ms, integer); failed banner with
  `Tentar de novo`; `CaptureKeyGuard` (Enter/Space/Esc chosen as the key do not press the dialog's buttons).
- Callback bodies unchanged since Task 4 (83 lines, diff empty) in every round.
- Checks after fix round 2: fmt ok, clippy clean, `cargo test` 75/75, `npm run check` 452/452, build ok. Review clean
  after two rounds.
- Expected release timing (corrected in fix round 1): silence at A ≈ `pttReleaseMs` + 80 ms (+ ≤ 10 ms block):
  ~290 ms at 200, ~90 ms at 0. At B, (release-to-silence) − (press-to-rise) is compared with `pttReleaseMs` + 100 ms.
- **Step 5 (2026-11-10 03:52–04:08, test stack, release exe, F13): BLOCKED, no input injected.** The guard saw input
  that was not the agent's (04:02:12, 04:06:02). Run without input: closed by default ✅ (B's received level
  −109 dB median vs tone −10.5 dBFS; no positive control), mute/unmute half ✅, slider integer ✅, idle no false
  positive over 62 s (6 min bound, no `ptt` event) ✅, failed pill/banner/`Tentar de novo` ✅. Product bugs found:
  none. Harness `-MicFileA` committed afterwards (`940380f`).
- For the user (fix rounds' concerns): a key held by `SendInput` (macro tools, some remote-desktop clients) still
  opens the mic once per binding; a lost hook is shown only in Voz e áudio and the dock (no stage banner).

## Task 6 — Tray, close-to-tray, single instance (commits `8beda09`, `74ef434`)

- `tray.rs`: icon with menu `Abrir Nightjar` / `Silenciar microfone`↔`Ligar microfone` / `Sair`; left click opens;
  tooltip `Nightjar` / `Nightjar — em chamada`. X hides when `Fechar a janela deixa o Nightjar na bandeja` is on
  (default, in Voz e áudio), otherwise it leaves the call and exits. `Sair` → page leaves the call (cap 2 s) →
  `quit_now` → `RunEvent::Exit` → PTT shutdown; 5 s Rust fallback exit if the page is dead. Tray build failure → X
  quits. `tauri-plugin-single-instance` first on the builder: a second launch shows the running window.
- Fix round 1 (review Important): Rust emits `window-visibility` after every `hide()`/`show()`, so closing from the
  taskbar thumbnail or jump list on an unfocused window also unsubscribes watched share video; the tray mute item is
  disabled outside a call (created disabled, so the login screen has it greyed).
- Checks: fmt ok, clippy clean, `cargo test` 79/79, `npm run check` 457/457, build ok.
- **Step 5 not run** (needs app windows, tray clicks and a second launch: user's ok).

## Task 7 — 2560×1080 check (plan only) and 3b minors (commits `36937c7`, `5f7da88`)

- Share log `share request` line shows the effective hint (`motion` for AV1, as livekit forces it); the diagnostics
  `bitrateKbps` is omitted with a single sample (the 3b `-` was the panel's first refresh; the formula was right).
- `share-clients.ps1 -TargetSize <WxH>` sizes the capture target and prints its real size (parse-checked only).
- `npm run check` 459/459, build ok.
- **Step 1 not run** (opens windows and drives the picker: user's ok). Plan and hypotheses in `task-7-report.md`;
  first place to look: `share/capture.ts:11` sets only `height.max` (no width), and the `captured` log reads
  `getSettings()` once, so compare sender `media-source` width with `captured`, then `outbound-rtp` and the viewer's
  `inbound-rtp`. cri's own-share `outbound-rtp frameWidth` from M2 (in the 2026-11-09 transcript, not in the table)
  would localize it too.

## Task 8 — Checks and installer

Run 2026-11-10 on `plan-3/extras` at `5f7da88`. Backend unchanged on the branch (`git diff --stat main -- backend`:
empty).

| Check | Result |
|---|---|
| `app`: `npm run check` | `Test Files 33 passed (33)`, `Tests 459 passed (459)` |
| `app`: `npm run build` | `✓ built in 222ms` (only the usual > 500 kB chunk warning) |
| `app/src-tauri`: `cargo fmt --check` | exit 0, no output |
| `app/src-tauri`: `cargo clippy --all-targets -- -D warnings` | `Finished dev profile`, no warnings, exit 0 |
| `app/src-tauri`: `cargo test` | `test result: ok. 79 passed; 0 failed` |
| `backend`: `cargo test` | 157 passed, 0 failed (lib 58 + 6 + 15 + 9 + 4 + 9 + 3 + 7 + 21 + 6 + 11 + 8) |

Installer (`npm run tauri build -- --bundles nsis`, rebuilt after the speaking ring, from `509dcae`; vitest 504/504,
`npm run build` ok just before):

- `app/src-tauri/target/release/bundle/nsis/Nightjar_0.1.0_x64-setup.exe`, **1,903,104 bytes (1.81 MiB)**, 2026-11-10 21:00
- SHA-256: `CFD109F1E9FF388E8197C509875029980C0E217CA51C803CBAC09B6B42F27160` (the `e401b55` build was 1,902,082 bytes,
  `6C340E50…6728`; the `3ae17dc` build was 1,901,476 bytes,
  `AE4A633A…9A53`; the `6d512a3` build was 1,901,764 bytes, `86F5EEBC…BA7F`; the first Task 8 build from `5f7da88` was 1,900,685 bytes, `68CE9378…DA15`, and is replaced)
- `patio.exe`: 4,955,648 bytes (`Finished release profile in 1m 58s`). No window was started.
- This replaces the 3b Nightjar installer at the same path (built 2026-11-09 21:11 from `bcd7f2c`, 1,581,727 bytes,
  SHA-256 `730C9C8A8983E4DF60341D59F7037EE1131C3E00BD4E4D26424C4D2D8993566B`). The user had not sent it yet: the
  friend gets the 3c installer after M1.

**Step 2 not run** (idle RAM and call load start the app window logged in: user's ok). See the pending list.

## Final review fixes (2026-11-10)

From the whole-branch review (ruling in the ledger; I2, when the PTT hooks are installed, is left for the user).

- **I2 — decided by the user (2026-11-10): PTT hooks only during a call.** Before, with PTT on, the binding (low-level
  hooks + the 250 ms idle read) stayed installed whenever the user was logged in, also outside a call (e.g. gaming
  with a kernel anti-cheat, Nightjar in the tray). Now `ptt.ts` sends the binding only while `setInCall(true)`
  (Shell: call status not `idle`, so connecting included) and `ptt_set_binding(null)` outside a call; leaving,
  disconnecting, logout and quit remove it. The talk state does not depend on the call (closed with PTT on), so the
  gate is still closed before the Mic publishes. `Definir tecla` is unchanged (its hooks only for the capture, in or
  out of a call; afterwards the native side keeps no binding outside a call). Presses outside a call are ignored and
  a lost-hook notice is cleared on leaving. Rust untouched. Commit `fix(app): push-to-talk hooks only during a call`.

- **I1 — single instance vs the harness.** The plugin keys on the identifier, so with the installed Nightjar running
  (tray) a dev/harness start exits and brings the user's real window to the front. `share-clients.ps1 -Start` now
  refuses while any `patio` process exists (same check as `measure-idle-ram.ps1`); while the harness pid file
  (`%TEMP%\patio-share-harness\pids.json`) exists, `ptt-input.ps1` sends to a `patio` window only if it is a recorded
  harness process or a descendant of one (notepad unchanged). **Quit the installed Nightjar from the tray (`Sair`)
  before any harness run.**
- **I3 — smoke tests without hooks** (`ptt.rs`): `Ptt::start` → unbind (what `ptt_set_binding(null)` sends) → `Ok`;
  after `shutdown` both commands answer `"closed"`; and `Worker::run` on its own thread with `Send` fakes handles a
  queued binding and press, parks between polls (≤ 10 loop rounds in 500 ms), and on close releases and removes the
  hooks. No test reaches `SetWindowsHookExW`.
- **I4 — a waiting `Definir tecla` never ended while hidden** (X to the tray keeps the dialog mounted, both hooks
  installed): the capture is now abandoned when the window gets hidden or after 30 s (`ui/capture-limit.ts`).
- **M1:** `Win32_Foundation` added to the `windows-sys` features (`ptt.rs` imports it). **M2:** `ptt-input.ps1` reads
  the foreground last (after the anti-cheat scan and the idle check), right before `SendInput`; `-Down` only takes
  F13–F24. Parse-checked (0 errors) and its C# compiled with `Add-Type` in a separate `pwsh`; not run.
- **M4 (behaviour, for the user):** a key sent by software (Stream Deck, AutoHotkey, mouse/keyboard vendor tools) is
  injected input, which push-to-talk ignores: held, it opens the mic once, ~0.5 s in, once per binding, then never.
- **M8:** stale comments fixed (`ptt.rs` `on_poll` said no poll opens the mic; `stop_running` assumed WM_QUIT was
  always queued on timeout; `Shell.tsx` "one listener per call Mic").
- **Capabilities deviation (Tasks 4–6, accepted in review):** no entry was added to `capabilities/default.json` for
  the `ptt_*`, tray or `quit_now` commands. The app has no app ACL manifest, so Tauri allows its own commands to the
  local origin only (checked in Tauri's `webview/mod.rs`); remote pages cannot call them.
- Checks: `cargo fmt --check` ok, clippy clean, `cargo test` 81/81, `npm run check` 465/465, build ok. Hook callback
  bodies unchanged (diff vs `65681cf` empty).
- The installer was rebuilt from `3ae17dc` after these fixes; size and SHA-256 are updated in Task 8.

## Speaking ring computed in the app (addendum, 2026-11-10; commits `7f9ef07`, `509dcae`)

Plan: `docs/plans/2026-11-10-plan-3c-speaking-ring.md`. **Root cause** (investigation without changes, report
`.superpowers/sdd/2026-11-09-plan-3c-extras/speaking-border-report.md`): the ring came only from livekit-server
1.13.11's speaker updates, which use its defaults (no `audio:` block). Those add two stages:
- a 400 ms level window that needs 160 ms ≥ −35 dBov;
- a 400 ms update loop.

Result: the ring lit 505–534 ms after the speech started (median; p90 764–887 ms, up to 1.1 s), while the audio
arrived in 82–131 ms. A simulation of `update_interval` 150 predicted ~300 ms with more flicker. The user chose the
app-side option, with a 500 ms hangover and **no LiveKit config change**.

**What changed:**
- **My ring:** follows the gate's open/close events (new change message from the gate worklet; no input counts as
  closed). Mute still hides it, and push-to-talk still uses the talk state.
- **The others' rings:** a worklet detector reads each received **microphone** track: on at ≥ −45 dBFS on 10 ms
  blocks, off after 500 ms.
  - It sees the audio before volume and deafen, and share audio never counts.
  - One shared AudioContext with `sinkId: {type: "none"}` (no output stream) closes 5 s after the last detector goes.
  - A context that stops running logs, turns the rings off and is resumed once.
- **Server signal removed:** the server's `isSpeaking` and the `ActiveSpeakersChanged` listener are gone.
- **Sidebar:** it never showed speaking in rooms I am not in (it reads only the room I'm in); a test pins it.

**Tests:** vitest 504/504, `npm run build` ok. Task review: spec ✅, approved. Fix round 1 handled I1 (the gate
froze without input) and M1–M4; its re-review approved it. Parked (controller ruling, small and short-lived): **N1**.
After an input gap that started while I was talking (a same-device mic swap), `GateWindow.idle()` keeps the gate's
hold, gain and 30 ms delay line, so when input returns my ring comes back for ~330 ms even on silence. The 30 ms
replay already happened before this change. Possible fix: close the gate on the first idle quantum, keep its floor,
and clear the delay line.

**Live check** (2026-11-10, 20:36–20:54, release exe from `509dcae`, test stack, `-MicFileA`/`-MicFileB`, no input
injection). 35 phrases each way; ms, median / p90:

| | A→B new | A→B server | B→A new | B→A server |
|---|---|---|---|---|
| own ring on − t0 | 41 / 58 | 505 / 885 | 23 / 40 | 534 / 764 |
| remote ring on − t0 | 134 / 146 | 506 / 887 | 129 / 139 | 533 / 763 |
| remote ring − audio arrival | 3 / 8 | 380 / 756 | 9 / 18 | 446 / 676 |
| own off − speech end | 302 / 320 | 539 / 1153 | 283 / 304 | 543 / 990 |
| remote off − speech end | 627 / 637 | 539 / 1153 | 615 / 624 | 543 / 990 |
| flicker per phrase (own / remote) | 0.23 / 0.17 | 0.97 | 0.20 / 0.17 | 0.91 |

**User cases:**
- **Deafened on B:** A's ring lit 5/5 (138 ms after t0, 16 ms after arrival).
- **A at 0 % on B:** lit 5/5 (137 / 10 ms).
- **Share audio:** never lit the ring, with B sharing a continuous −20 dBFS tone and the release exe receiving (direction
  reversed and synthetic audio, because A's share needs the picker driven by UI Automation).

**Other checks:**
- **Under the real CSP** (no CDP bypass): no violations, and the rings toggle.
- **Gate and detector events:** ring changes follow them 1:1 within 0–2 ms (88/88, 86/86, 84/84).
- **Input meter:** still moves.
- **Receiver CPU** (clean run): 0.0 / 0.6 / 1.6 % against the baseline's 0.3 / 0.9 / 1.9 and 0.0 / 0.6 / 3.3. RAM
  249.7 MB median.

**Not checked live:** the no-input gate close and a context that stops running (unit tests only). With a manual gate
set below the room noise, my own ring stays on while the others' detector shows me off; this follows the decision.
Raw tables: `rows3.md`, `res3.json` in the session scratchpad (`sb`).

## Rulings and user decisions (plan 3c)

From the ledger (`.superpowers/sdd/2026-11-09-plan-3c-extras/progress.md`):

- Approval gate (user, 2026-11-09): dependencies table approved; X hides to the tray (can be turned off); "Forte"
  turns the browser's suppression off; PTT releases after 200 ms (0–1000); mute wins over PTT; autostart later.
  `serde =1.0.229` (derive) approved before Task 4.
- Ruling T4: `ptt_capture_next` installs the hooks only for the capture's duration ("no hook while PTT is off" = no
  standing hook). User approved.
- Task 1 (user): the old toggle stays until Task 3.
- Task 2 (user): noise criterion judged with the automatic gate; speech by mean/p75 (median unstable).
- Ruling T3: the fallback notice also shows on the settings preview Mic. User decisions → Task 3b (clear on mode
  change, show in the dialog in a call, selection stays Forte, fallback-before-dialog stays stage-only).
- User requirements for Task 4: callback only enqueues + `CallNextHookEx`; hooks always removed (exit / thread
  death).
- Ruling T4/T5: injected input is ignored; `NIGHTJAR_PTT_ALLOW_INJECTED=1` (read at hook install) lets the harness
  inject.
- Ruling (after the incident): no agent starts the app window, sends input or moves focus without the user's
  go-ahead. The user made it a `CLAUDE.md` rule (per-run ok, never with a game/anti-cheat).
- Ruling: fix round 2 of Task 4 done by the controller inline (script list only).
- User decisions after Task 4: re-install a dropped hook; raise the hook-thread priority; capture only with
  Nightjar in front; keep `device_event_filter` (user checks real keys in M1).
- Ruling T5 fix round 1: also the idle poll (a dropped hook is re-installed in the idle case too). Fix round 2:
  `idle_suspect`/`idle_off` mitigation, and the capture guard waits for a key-up after its cap.
- Ruling: Task 5 complete for code; the injected Step 5 checks wait for the user's next ok.
- Models (user, 2026-11-10): Opus 5.5 everywhere because of the 5 h limit (high for Task 5 and its reviewer);
  final whole-branch review Fable xhigh (ask if the limit is tight).
- User (2026-11-10, overnight): injection allowed while away, each run after a process check; merge and push not
  authorized. The guard then saw someone at the PC and stopped (no input sent).

## Open harness issues

- ~~`backend/scripts/e2e.ps1` fails against the test DB with `{"code":"not_found"}`~~ — fixed in `fe06308`
  (PowerShell 7 piped the whole channel array into `Where-Object`; the result is now assigned first).
- `deploy/stop-local.ps1` prints a pre-existing `Identificador inválido` line (stop still works).
- **For plan 3d (user, 2026-11-10):** `app/scripts/share-clients.ps1 -Start` never returns to the calling shell, even
  with its output redirected to a file (the harness itself comes up fine; agents run it in the background).
- **For plan 3d (user, 2026-11-10):** the harness `taskkill` on client A once lost a `localStorage` write made just
  before `-Stop` (WebView2 had not flushed it); `-Stop` should close A gracefully, or checks should wait before
  stopping.

## Pending checks that need the user's ok

Agent checks 5–8 ran on 2026-11-10 (results below the list); items 1–4 are for M1. Agent checks run on the **test stack** only, after a process check (no game, no
anti-cheat) and the user's ok **for that run** (`CLAUDE.md`); the definitive stack is left running afterwards.

**Only a human can do (M1, below):**

1. Task 4/5 — real keys and mouse buttons: PTT on a keyboard key and on a mouse side button, **with Nightjar in
   front** (the `device_event_filter` condition) and **with a game in front** (spec risk 2: elevated or anti-cheat
   games may block the hook; record which games work).
2. Task 2 — Forte vs Padrão with a real voice and keyboard (cri's typing leak); by ear, the ~27 ms stale RNNoise
   buffer when switching to Forte mid-speech.
3. Task 6 — real tray clicks (X, Abrir, Silenciar, Sair), second launch, toggle off.
4. Task 7 — cri's 2560×1080 screen share, read on both sides (can be done in M1 with "copiar estatísticas").

**Agent checks (harness, each needs the user's ok):** before any of them, the user **quits the installed Nightjar from
the tray (`Sair`)**: it is single instance, so a harness start would exit and show the user's window instead
(`share-clients.ps1 -Start` refuses while a `patio` runs).

5. Task 5 Step 5, injected (release exe with `NIGHTJAR_PTT_ALLOW_INJECTED=1`, `ptt-input.ps1 -UserConfirmedNoGame`,
   F13; setup and meters as in `task-5-step5-report.md`):
   - hold: B's level rises, one `ptt {pressed:true}` (no second one ~500 ms later), ring on while held;
   - release timing: (release-to-silence) − (press-to-rise) at B vs `pttReleaseMs` + 100 ms, at 200 and at 0;
   - 20 quick taps (`-Hold F13 -Ms 30`): one true + one false each, no extra `ptt: hooks removed` (debug build);
   - mute + hold: B stays silent, ring off, pill `Microfone`;
   - capture focus: `Definir tecla`, Notepad in front, inject there → capture keeps waiting; back to A, F13 → `F13`;
   - Alt+Tab guard: during `Definir tecla`, Alt+Tab away and back → the dialog keyboard works again within ~2 s;
   - `ptt-hooks` priority (debug build): no `ptt: hook thread priority not raised`, thread at Highest;
   - optional: injected without the env var → first hold opens ~0.5 s in, second hold nothing.
6. Task 6 Step 5 (release exe, A watches B's share): X hides (tooltip `Nightjar — em chamada`, B still lists A) and
   the watched share is unsubscribed (CDP); close from the **taskbar thumbnail** and the **jump list** with A
   unfocused → unsubscribed; `Abrir` / left click → resubscribed and playing; tray `Silenciar` → B sees the mute
   mark, item `Ligar microfone`, dock muted, and with PTT held the mic stays closed; second `patio.exe` → the first
   window shows, still one process; `Sair` in a call → B sees A leave in < 3 s, process gone, `ptt: hooks removed`;
   toggle off + X in a call → leaves and exits, toggle still off after restart; tray mute greyed on the login screen
   (start-up and after logout).
7. Task 7 Step 1: `share-clients.ps1 -Start -App exe -TargetSize 2560x1080`, AV1 1080p; record `Capture target:`,
   sender `media-source` and `outbound-rtp` size, viewer `inbound-rtp` size, share log `captured`; hypotheses in
   `task-7-report.md` (first: `share/capture.ts:11` sets only `height.max`). If the monitor is narrower than 2560,
   record "not reproducible here".
8. Task 8 Step 2: release build, `measure-idle-ram.ps1` logged in (e2e-member, harness profile), not in a call, tray
   active, **Forte selected** → < 150 MB (3b: median 104.2 MB); then in a call on Forte
   `measure-call-load.ps1 -Seconds 30`.

### Agent checks — results (2026-11-10, 05:36–06:12, HEAD `fe06308`, release exe)

User's ok at ~05:35 (no game, installed Nightjar quit from the tray). Test stack, A = e2e-member (release exe),
B = e2e-admin (Edge). 61 process/service checks before injections, all clean (no anti-cheat or game process,
nothing from `steamapps\common`, `EAAntiCheatService` stopped); input only to the harness A (`-Foreground patio`),
never to the user's Notepad (unsaved text), so the capture-focus and Alt+Tab checks moved to M1. 19 runs were
refused by the 2 s idle guard right after the previous run's own key-up and passed on retry. Full report:
`.superpowers/sdd/2026-11-09-plan-3c-extras/live-checks-report.md`.

- **5 (PTT, injected F13): pass.** One `ptt {pressed:true}` per hold (also with key repeat), ring on; B's level
  rises 108–124 ms after the press (incl. network and jitter buffer). Release timing (release-to-silence) −
  (press-to-rise): 284 / 288 / 295 ms at 200 ms (bound 300), 80 / 83 / 85 ms at 0 (bound 100). 20 taps: 40 events
  strictly alternating, no `ptt_hook_lost`. Mute + hold silent, ring off, pill `Microfone`; unmute without pressing
  stays closed. After leaving the call a hold emits nothing. Not run: capture focus and Alt+Tab (→ M1), debug-build
  priority (optional), extra hook swap (needs a debug build's stderr).
- **6 (tray): pass, partly by equivalents.** `WM_CLOSE` with A focused and unfocused → hidden, still in the call,
  watched share unsubscribed. Second launch → first window shown and focused, one process, share resubscribed (same
  `show_main` as `Abrir`). Tray mute and `Sair` driven by emitting `tray-mute` / `quit-requested` from A's page (the
  Rust menu handler was not exercised): B sees the mute mark, dock muted, PTT held stays silent; `Sair` in a call →
  B sees A leave at +103 ms, process gone at +189 ms. `closeToTray` off + X → leave at +504 ms, exit at +573 ms,
  setting kept after restart. Left for M1: real tray clicks, tooltip, greyed mute item, taskbar thumbnail and jump
  list.
- **7 (2560×1080): fail — capped at 1920 wide; root cause found, not fixed.** Harness window 2560×1080 css
  (devicePixelRatio 1.5). Capture settings, sender `media-source`, sender `outbound-rtp` and viewer `inbound-rtp`
  all **1920×808**; share log says `captured 1920x1080@30`. Encoder not limiting (libaom, quality limitation `none`,
  0 resolution changes, `scaleResolutionDownBy 1`). `applyConstraints` on the live track: + `width.max 2560` →
  2560×1078 end to end; `height.max 720` → 1280×540; no size constraint → native 3822×1610. **Cause:**
  `share/capture.ts:11` sets only `height.max`, and WebView2 fits the capture into a 16:9 box from the height
  (1080 → width ≤ 1920). Second finding: the share log's `captured WxH` is not the real frame size.
- **7 — fix (user, 2026-11-10; commits `6109a0f`, `e401b55`): pass.** `width.max 2560` (`MAX_CAPTURE_WIDTH`) next to
  `height.max` in `share/capture.ts`. The `captured` line now reads the track's `getSettings()` only once frames have
  arrived (first watchdog sample with `media-source` frames > 0, or at stop): until the first frame `getSettings()`
  reports the constraint box (a first attempt that logged at publish printed `captured 2560x1080` for a 1918×1080
  share). The line now appears ~2 s after `live`. Live, release exe, ~62.8 s steady state with moving content, AV1:

  | | 16:9 control (harness 1920×1080) | 2560×1080 |
  |---|---|---|
  | capture / media-source / outbound-rtp / viewer | 1918×1080 everywhere | 2560×1078 everywhere |
  | sent fps / viewer fps, dropped | 29.29 / 29.29, 0 | 29.26 / 29.26, 0 |
  | `qualityLimitationReason`, cpu / bw durations, resolution changes | none, 0 / 0, 0 | none, 0 / 0, 0 |
  | target bitrate / sent | 4.94–5.0 Mbps / 4973 kbps | 4.79–5.0 Mbps / 4953 kbps |
  | encoder (libaom) time per frame | 5.76 ms | 6.79 ms |
  | `captured` line | `captured 1918x1080@30` | `captured 2560x1078@30` |
  | sharer CPU, % of whole CPU (min / median / max) | 5.5 / 9.1 / 11.2 | 6.9 / 9.6 / 14.2 |
  | sharer private RAM (median) | 417 MB | 475 MB |

  No CPU limitation, so no stop. The control is 1918 wide because the harness window's content has aspect 1.776 (not a
  regression). Not changed, for the user: the bitrate stays 5 Mbps for 33 % more pixels, and the AV1 SDP still says
  `level-idx=5`. Known edge: a share stopped before any frame was sampled logs the constraint box at stop.
- **8 (RAM/CPU): pass.** Idle, logged in, not in a call, Forte from launch: median 104.9 MB (104.0–105.5), bound 150
  (a run with Forte set during warm-up: median 108.1 MB). In a call on Forte, 30 s: CPU median 0.6 % of the whole
  CPU (max 1.9), private RAM median 230.3 MB (219.8–239.9); A used the fake media device and CDP flags.

Harness quirks seen, not fixed: `share-clients.ps1 -Start` does not return to the calling shell; the harness
`taskkill` on A once lost a `localStorage` write made just before `-Stop`. The harness profile was left with Forte,
AGC/EC on, PTT off, AV1. The definitive stack was restored (backend on 3100 with `config.local.toml`, LiveKit on
7880) and orphan launcher shells were closed.

## M1 (user + cri)

### M1 results (2026-11-10) — approved by the user

The user and cri ran the guide below with the installer from `509dcae` (SHA-256 `CFD109F1…7160`) on the definitive
server. Per the user, every test passed:

- **Teste 0:** the settings carried over from Patio.
- **Teste 1:** Forte with typing, including step 7 (speaking ring with voice, deafened, volume 0 %, share audio).
- **Teste 2:** push-to-talk with a real key, with Nightjar focused, with another app focused and in a game; Alt+Tab
  during `Definir tecla`.
- **Teste 3:** real tray clicks.
- **Teste 4 (2560×1080): not applicable.** cri's monitor is Full HD, and neither of them uses an ultrawide. The wide
  source stays checked in the harness only (Task 7 fix, above).

Viewer stats from a share during M1, recorded as an observation:
- 1920×1080, AV1, 33 fps, 6.5 Mbps, 0 packets lost, decoder D3D11;
- 8 freezes totalling 1.9 s in about 19 s.

With no packet loss, the probable cause is a still screen (few frames to show), not the network. Not investigated.

Installer: `Nightjar_0.1.0_x64-setup.exe` (SHA-256 above). Definitive server. One test at a time; write ✅/❌ and what
was seen after each one. If something fails, stop at that test and report.

**Avise os amigos antes:** neste Nightjar o **X da janela não fecha mais o app**: ele esconde a janela na bandeja (perto
do relógio) e **continua na chamada** (os outros ainda te ouvem). Para sair de verdade: ícone da bandeja → **Sair**
(ou desligar `Fechar a janela deixa o Nightjar na bandeja` em Configurações → Voz e áudio).

**Roteiro (quem faz o quê):**

| Teste | Você | cri |
|-------|------|-----|
| 0 — Instalar: anotar as configurações, desinstalar o Patio, instalar e conferir | ✔ | ✔ |
| 1 — Forte vs Padrão, falando e digitando | ouve e compara | fala e digita |
| 2 — Apertar para falar: teclas e botões reais, Nightjar em foco, outro app, **dentro de um jogo**, `Definir tecla` com outro app na frente, Alt+Tab | ✔ (o outro diz se ouviu) | ✔ |
| 3 — Bandeja com cliques reais: X, miniatura e lista de atalhos da barra, Abrir, Silenciar, Sair, segunda abertura, opção desligada, item cinza no login | ✔ | ✔ |
| 4 — Tela 2560×1080 | assiste e copia as estatísticas | compartilha e copia as estatísticas |
| 5 — Uso normal | ✔ | ✔ |

Antes de abrir qualquer jogo com anti-cheat, nenhum script do agente está rodando: o M1 é só com teclas e cliques
de verdade.

### Teste 0 — Instalar e conferir que nada se perdeu

Quem tem o **Patio** instalado (o instalador do 3b antes do nome novo) faz os passos 1–5. Quem já tem o **Nightjar**
do 3b instalado (o instalador que já foi enviado para um amigo) **não precisa desinstalar**: faz o passo 1, fecha o
Nightjar (Sair) e roda o instalador novo **por cima** (passo 4), depois o passo 5.

1. Antes de tudo, anote no Patio o que está configurado (uma foto da tela basta):
   - Configurações → Voz e áudio: microfone, modo do gate e limiar, ganho, supressão de ruído (ligada/desligada),
     cancelamento de eco, ganho automático;
   - Configurações → Compartilhamento: codec;
   - um volume por pessoa que você mudou.
2. Feche o Patio (Sair pela janela; se não fechar, pelo Gerenciador de Tarefas).
3. Desinstale o antigo: Configurações do Windows → Aplicativos → Aplicativos instalados → **Patio** → Desinstalar.
   **Não** marque "apagar os dados do aplicativo" se o desinstalador perguntar: é a mesma pasta de dados
   (`dev.jpst.voiceapp`) que o Nightjar usa.
4. Rode `Nightjar_0.1.0_x64-setup.exe` e abra o Nightjar. Por cima do Nightjar do 3b (mesma versão 0.1.0), o
   instalador pode mostrar a página **Already Installed** ("Nightjar 0.1.0 is already installed"): escolha
   **Add/Reinstall components** (a primeira opção, já marcada) e Next. **Não** escolha `Uninstall Nightjar`: isso só
   desinstala e não instala o novo.
5. Confira: **já está logado** no mesmo servidor, e as configurações do passo 1 são as mesmas. A supressão de ruído
   agora tem três opções: se estava ligada → **Padrão**; se estava desligada → **Desligada**. Se algo não bater:
   **pare e avise antes de fazer login de novo**, para dar para olhar a pasta de dados.

### Teste 1 — Forte vs Padrão digitando enquanto fala (cri)

1. Os dois na mesma sala. cri em Configurações → Voz e áudio → Supressão de ruído **Padrão**.
2. cri fala e digita ao mesmo tempo por uns 20 s. Você anota quanto do teclado passa.
3. cri troca para **Forte** (pode ser no meio da chamada) e repete. Você compara: teclado e ruído de fundo devem
   sumir bem mais; a voz deve soar igual (sem ficar robótica nem cortada).
4. Na troca para Forte no meio da fala, repare se ouve um estalo ou um pedacinho repetido (o RNNoise pode soltar
   ~27 ms antigos). Anote se ouvir.
5. Se aparecer `Não foi possível ligar a supressão forte. Usando a padrão.`, anote e mande uma foto.
6. Opcional: você faz o mesmo e cri compara.
7. **Borda verde:** enquanto cada um fala, repare na borda verde de quem fala, na sua tela e na do outro. Ela deve
   acender **junto com a voz**: antes demorava cerca de meio segundo. Depois da fala, ela apaga cerca de meio segundo
   depois. Teste também:
   - **Você ensurdecido** (dock → Áudio): a borda do cri continua acendendo quando ele fala.
   - **Volume do cri em 0 %:** a borda dele continua acendendo.
   - **cri compartilhando uma janela com som** (um vídeo, sem ele falar): o som do compartilhamento não acende a borda
     dele.
   Anote se a borda pisca demais nas pausas entre palavras ou se fica acesa sem ninguém falar.

### Teste 2 — Apertar para falar (cada um no seu PC)

1. Configurações → Voz e áudio → ligue **Apertar para falar**. Ele já pede a tecla: com a janela do Nightjar na
   frente, aperte a tecla que quer usar (ex.: V ou uma tecla F). O campo mostra o nome dela.
2. Com o **Nightjar na frente**: a pílula do microfone diz `Aperte <tecla> para falar`. Sem apertar, o outro não te
   ouve. Segurando, ele te ouve e seu anel de fala acende; soltando, a voz para pouco depois (~0,3 s).
3. Com **outro app na frente** (navegador): mesma coisa.
4. **Com um jogo na frente** (em tela cheia, se possível): segure a tecla e fale; o outro diz se ouviu. Anote o nome
   do jogo e se funcionou. Repita com os jogos que vocês usam (jogos com anti-cheat ou rodando como administrador
   podem bloquear).
5. Troque para um **botão lateral do mouse**: `Definir tecla` → aperte o botão lateral. Repita 2–4.
6. Toques rápidos: dê 10 toques curtos; o outro deve ouvir pedacinhos, e nada deve ficar "preso" aberto.
7. **Silenciar ganha**: silencie o microfone pelo dock e segure a tecla: o outro não te ouve, a pílula diz
   `Microfone`. Tire o silêncio sem apertar: continua fechado até apertar.
8. `Soltar depois de`: mude para 0 ms e depois para 500 ms; repare a diferença no fim das frases. Volte para o que
   preferir (padrão 200 ms).
9. Durante `Definir tecla`, aperte uma tecla com **outro app na frente**: o Nightjar não deve pegá-la (continua
   esperando). Volte ao Nightjar e aperte a tecla: aí ele pega.
10. Durante `Definir tecla`, use Alt+Tab para outro app e volte: em até ~2 s o teclado no diálogo volta ao normal
    (Esc fecha, Tab anda).
11. No fim, desligue **Apertar para falar** se não quiser usar no dia a dia.

Teclas enviadas por programa (Stream Deck, AutoHotkey, software do mouse/teclado) **não servem** como tecla do apertar
para falar: segurando, o microfone abre uma vez, ~0,5 s depois, uma vez por tecla escolhida, e depois nunca mais. Use
uma tecla ou um botão de verdade. Se `Definir tecla` ficar esperando, ele desiste sozinho em 30 s ou ao esconder a
janela (X).

### Teste 3 — Bandeja (cada um no seu PC, de preferência numa chamada)

1. Em chamada, clique no **X** da janela: ela some e o ícone do Nightjar fica na bandeja (perto do relógio; pode
   estar no "^"). Passando o mouse: `Nightjar — em chamada`. O outro ainda te vê na sala e te ouve.
2. Se o outro estiver compartilhando a tela e você assistindo: depois do X, clique com o botão esquerdo no ícone
   (ou menu → **Abrir Nightjar**): a janela volta e o vídeo volta a tocar.
3. Repita fechando pelo **X da miniatura na barra de tarefas** (passe o mouse sobre o ícone na barra) com a janela
   sem foco (clique antes em outro app); depois por **clique direito no ícone da barra de tarefas → Fechar janela**.
   Nos dois casos a janela vai para a bandeja e, ao abrir, o vídeo volta.
4. Menu da bandeja → **Silenciar microfone**: o outro vê você silenciado, o botão do dock também fica silenciado e o
   item passa a dizer **Ligar microfone**. Clique de novo para voltar.
5. Com a janela escondida, abra o Nightjar de novo pelo atalho do menu Iniciar: a janela que já estava aberta
   aparece (não abre um segundo Nightjar).
6. Em chamada, menu da bandeja → **Sair**: o outro te vê sair em menos de 3 s, e o Nightjar fecha.
7. Configurações → Voz e áudio → desligue `Fechar a janela deixa o Nightjar na bandeja`. Em chamada, clique no X:
   você sai da chamada (o outro vê em < 3 s) e o app fecha. Abra de novo: a opção continua desligada. Ligue de novo
   se preferir a bandeja.
8. Na tela de login (se aparecer, ex.: depois de sair da conta), o item Silenciar do menu da bandeja fica cinza.

### Teste 4 — Tela 2560×1080 do cri (opcional)

Antes da correção, uma tela 2560×1080 saía em **1920×808**. Este instalador já tem a correção: no harness, 2560×1080
sai em 2560×1078 do começo ao fim, sem limite de CPU. Este teste confere isso no monitor de verdade do cri, a 60 fps.
A linha `captured` agora aparece uns 2 s depois de começar a transmissão e mostra o tamanho real.

1. cri compartilha a **tela inteira** (o monitor ultrawide), AV1, 60 fps; você assiste.
2. cri: na própria transmissão → Estatísticas → **copiar estatísticas** e manda o texto (`frameWidth`,
   `frameHeight` e a linha `captured`).
3. Você: na tela dele → Estatísticas → **copiar estatísticas** e manda o texto (`frameWidth` / `frameHeight`).
4. Anote se a imagem parece normal (sem esticar, sem faixas pretas).
5. cri: nas estatísticas copiadas, veja também `qualityLimitationReason` (deve ser `none`) e o fps enviado (perto de
   60). Se aparecer `cpu` ou o fps cair, mande o texto: em 60 fps e no PC do cri o custo é maior que no teste do
   agente (30 fps).
6. Para comparar, repita os passos 1–3 compartilhando uma **janela** comum (16:9 ou menor): deve continuar como antes.

### Teste 5 — Uso normal

Uma chamada normal com jogo e compartilhamento por um tempo. Anote qualquer coisa estranha (voz cortando, PTT
parando — se parar, Configurações → Voz e áudio mostra `O apertar para falar parou de funcionar...` com
`Tentar de novo`; tire uma foto antes de clicar).

