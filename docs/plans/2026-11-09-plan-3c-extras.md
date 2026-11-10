# Plan 3c — Extras (RNNoise "forte", push-to-talk, tray) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship milestone (c): a stronger noise suppression ("Forte", RNNoise in an AudioWorklet), opt-in push-to-talk on a global key or mouse side button, and a system tray — plus the carry-overs registered for 3c.

**Architecture:** RNNoise runs as a second AudioWorklet node in the existing mic chain (`capture → gain → rnnoise? → gate → destination`); the published track never changes. Push-to-talk uses Windows low-level keyboard/mouse hooks on a dedicated Rust thread that only reports press/release to the page; the page drives the gate worklet (closed = silence, so DTX saves bandwidth), never LiveKit mute. The tray, close-to-tray and single-instance live in the Rust shell; hiding the window reuses the 3b "hidden → unsubscribe share video" path.

**Tech Stack:** Tauri 2.12.5 (+ `tray-icon` feature), Rust, `windows-sys` 0.61.2, `tauri-plugin-single-instance` 2.5.5, React 19 + TypeScript, livekit-client 2.23.0, `@sapphi-red/web-noise-suppressor` 0.4.1 (RNNoise worklet + wasm).

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` (Voice: "Better noise suppression", "Push-to-talk"; Desktop app: "Native (Rust side)"; Risks 2). Base: `main` at `bcd7f2c`. Branch: `plan-3/extras`.

## Approval gate (before Task 1 — user)

New dependencies and one security-config change; nothing is added until the user approves this table. **Approved by the user (2026-11-09)**, together with the decisions: X hides to the tray (can be turned off), "Forte" turns the browser's suppression off, PTT releases after 200 ms (adjustable 0–1000), mute wins over PTT. Autostart with Windows is left for later.

| What | Version (exact pin) | Why | Alternative |
|---|---|---|---|
| `@sapphi-red/web-noise-suppressor` (npm, MIT) | `0.4.1` | RNNoise worklet + `rnnoise.wasm` / `rnnoise_simd.wasm`, loads wasm into an AudioWorklet; only the rnnoise files are bundled | `@jitsi/rnnoise-wasm` 0.2.1 + our own 128→480 frame worklet (more code) |
| `tauri` feature `tray-icon` | (same 2.12.5) | system tray icon + menu | — |
| `windows-sys` (crate) | `=0.61.2` (already in the tree via tauri) | `SetWindowsHookExW` `WH_KEYBOARD_LL`/`WH_MOUSE_LL`, `GetAsyncKeyState` | `windows` 0.62.2 (heavier) |
| `tauri-plugin-single-instance` | `=2.5.5` | a second launch focuses the running app (with close-to-tray, a double-click would otherwise start a second client in the call) | own named mutex + `FindWindowW` |
| CSP in `tauri.conf.json` | `script-src 'self' 'wasm-unsafe-eval'` | WebAssembly compile is blocked by the current `script-src 'self'` | — |
| `serde` (crate, direct, feature `derive`) | `=1.0.229` (already in `Cargo.lock` via tauri; approved by the user 2026-11-09 before Task 4) | `Serialize`/`Deserialize` for the PTT `Binding` and the `ptt` event payload in Tauri commands (tauri does not re-export serde) | primitive command arguments + hand-built payloads |

## Model per task

User rule (2026-11-09, revised after Task 2): **Fable** (`model: "fable"`, always `effort: "xhigh"`) only for the main and most important work: Tasks 4 and 5 (PTT), their reviewers and the final whole-branch review. **Everything else uses Opus 5.5** (`model: "opus"`, default effort), implementers and reviewers. Fable may be used elsewhere for something hard on the way (e.g. a bug without a clear root cause), and the review summary then says where and why. Tasks 1 and 2 ran before this rule (Task 1 Opus; Task 2 and its review Fable, default effort).

| Task | Model |
|---|---|
| 1 Settings (+ migration of saved settings) | Opus (done) |
| 2 RNNoise in the mic chain | Fable (done, before the rule) |
| 2b RNNoise load timeout | Opus |
| 3 Voice settings UI (noise mode) | Opus |
| 3b Fallback notice follows the mode / shows in settings | Opus |
| 4 PTT native hooks | **Fable, xhigh** (+ reviewer) |
| 5 PTT in the app (gate + settings + dock) | **Fable, xhigh** (+ reviewer) |
| 6 Tray, close-to-tray, single instance | Opus |
| 7 2560×1080 source check + 3b minors | Opus |
| 8 End-to-end, RAM, installer + M1 guide | Opus |
| Final whole-branch review | **Fable, xhigh** |

User rule (2026-11-10, usage limit): from Task 4's review on, **Opus 5.5** everywhere. Task 5 and its reviewer: Opus, effort high. Tasks 6, 7, 8 and fix rounds: Opus, default effort. The final whole-branch review stays **Fable, xhigh**; if the user's usage limit is tight at that point, ask the user first. Task 4's review and both fix rounds ran on Opus.

## Carry-overs checked (before Task 1)

Checked against `docs/plans/2026-11-08-plan-3a-results.md` ("Carry into 3b") and `docs/plans/2026-11-09-plan-3b-results.md`:

- **Closed in 3b Task 10** (`2cd2ca4`, plus `b303df4`): mic recovery race (recovery and user swap serialized in `input-swap.ts`, a newer queued swap drops the recovery, one recovery per 5 s per device, integrated swapper+recovery tests `recovery_and_swap_are_serialized` / `recovery_rate_limited`); settings preview mic handles `ended` (`VoiceSettings.tsx`, `onInputLost`); call drop reason on the Stage (`dropReason` in `call-state.ts`, incl. duplicate identity); `muteFailedDeafen` copy; invite expiry 48–71 h → "N dias e N h".
- **Stays in plan 4** (not 3c): password change and `--reset-password` close the user's other WebSocket sessions.
- **Already in this plan:** RNNoise (Tasks 2–3); 2560×1080 source check and the two 3b minors (share log effective hint, diagnostics bitrate) (Task 7).
- **Not in this plan** (later improvement / waits for people): faster speaking halo; the spec's three-PC M2 scenario (waits for a third person); M2 step 5 observation in real use (user).
- Nothing else open → no task added.

## Global Constraints

- UI text pt-BR; code, identifiers, logs, commits in English. Product name **Nightjar**; identifier `dev.jpst.voiceapp` unchanged.
- The published mic track never changes (`mic.ts`: same `MediaStreamTrack` for the life of the Mic). Capture swaps go through `voice/input-swap.ts` (same device → close old first).
- The gate is never done by muting the LiveKit track; push-to-talk follows the same rule (closed = silence in the worklet).
- PTT hooks never swallow input: every hook callback returns `CallNextHookEx`.
- Styling: `ui/shell.css` class-based on the tokens; no inline style / CSS-in-JS.
- Agents use test accounts and the test stack only; definitive stack running at the end of each block; never touch `tailscale serve`.
- No new dependency beyond the approval table. Exact version pins (`=` in Cargo, no `^` in npm).
- Idle RAM on a release build stays < 150 MB (RNNoise is loaded only while "Forte" is active).
- Every check: `npm run check` + `npm run build` (app), `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (tauri crate).

## Review Focus

1. **PTT key stuck "pressed"** after a missed key-up (Windows silently removes a low-level hook whose callback exceeds `LowLevelHooksTimeout`; a release while the hook was gone never arrives) → the mic must close within 500 ms of the key really being up. Test in Task 4 (watchdog).
2. **RNNoise fails to load** (CSP, wasm compile error, no SIMD) → the app falls back to "Padrão" with a notice; the call keeps working and the mic is never silent. Test in Task 2.
3. **Switching Forte ↔ Padrão mid-call** → the published track and LiveKit publication stay the same object; no gap longer than one capture swap. Test in Task 2.
4. **PTT enabled while muted / deafened** → muted always wins (pressing the key does not open the mic); unmuting with PTT enabled starts closed. Test in Task 5.
5. **Quit from the tray during a call** → the app leaves the room before exiting (presence updates now, not after the 30 s reconcile); exit still happens within 2 s if the leave hangs. Test in Task 6.

---

### Task 1: Settings for 3c (Opus)

Real settings already exist in `settings.v1` (WebView2 `localStorage`, data folder `dev.jpst.voiceapp`) on the user's and cri's PCs, written by the 3b build (`Settings` as in `settings.ts` at `bcd7f2c`). The migration must keep every one of them and only derive the new fields; nothing else (`session.v1`, `share-prefs.v1`, per-person volumes) is touched.

**Files:**
- Modify: `app/src/settings/settings.ts`, `app/src/voice/mic.ts`, `app/src/voice/apply-settings.ts` (+ test), `app/src/ui/VoiceSettings.tsx` (keep the existing toggle compiling; see Step 3)
- Test: `app/src/settings/settings.test.ts`

**Interfaces:**
- Produces:
  - `type NoiseMode = "off" | "standard" | "strong"`
  - `type PttBinding = { kind: "key"; vk: number } | { kind: "mouse"; button: "x1" | "x2" | "middle" }`
  - `Settings` gains `noiseMode: NoiseMode`, `pttEnabled: boolean`, `pttBinding: PttBinding | null`, `pttReleaseMs: number`, `closeToTray: boolean`; **`noiseSuppression` is removed** (derived: `noiseMode === "standard"`).
  - `export function captureNoiseSuppression(s: Settings): boolean` (= `s.noiseMode === "standard"`).
  - Defaults: `noiseMode: "standard"`, `pttEnabled: false`, `pttBinding: null`, `pttReleaseMs: 200` (clamp 0–1000), `closeToTray: true`.

- [ ] **Step 1: Failing tests** in `settings.test.ts`:
  - `old settings.v1 with noiseSuppression:false reads noiseMode "off"`; `...true` → `"standard"`; missing → `"standard"`.
  - `invalid noiseMode falls back to "standard"`; `pttReleaseMs 5000 clamps to 1000, -3 to 0`.
  - `pttBinding accepts {kind:"key",vk:0x56} and {kind:"mouse",button:"x2"}; rejects {kind:"key",vk:0}, vk 256, button "x3", strings → null`.
  - `round-trip keeps every new field`.
  - `a full settings.v1 saved by 3b keeps every old value` — a stored object with every 3b field set to a non-default value (`serverUrl`, `inputDeviceId`, `outputDeviceId`, `gateMode:"manual"`, `manualThresholdDb:-42`, `micGainPct:130`, `autoGainControl:false`, `echoCancellation:false`, `noiseSuppression:false`, `shareCodec:"h264"`) loads with each of those values unchanged, `noiseMode:"off"`, and the new PTT/tray fields at their defaults; saving it again writes no `noiseSuppression` key.
  - `apply-settings.test.ts`: the existing NS-change row now changes `noiseMode` (`standard → off` swaps capture with `noiseSuppression:false`).
- [ ] **Step 2:** `npm run check` → the new tests FAIL (2–3 RED lines verbatim in the report).
- [ ] **Step 3:** Implement; replace every `noiseSuppression` use of `Settings` (`input-swap.ts` `CaptureSettings` keeps its own `noiseSuppression` field, filled from `captureNoiseSuppression(s)` in `mic.ts`/`apply-settings.ts`; `share/capture.ts` is a separate constraint object and is not touched). Until Task 3 replaces it, the existing "Supressão de ruído" toggle in `VoiceSettings.tsx` stays as is for the user: on = `noiseMode !== "off"`, turning it on sets `"standard"`, off sets `"off"` (no copy change).
- [ ] **Step 4:** `npm run check` → all pass; `npm run build` ok.
- [ ] **Step 5:** Commit `feat(app): settings for noise mode, push-to-talk and tray`.

### Task 2: RNNoise in the mic chain (Fable, before the model rule)

**Files:**
- Create: `app/src/voice/denoise.ts` (load + node), `app/src/voice/noise-chain.ts` (pure decisions), `app/src/voice/noise-chain.test.ts`
- Modify: `app/src/voice/mic.ts`, `app/src/voice/apply-settings.ts` (+ test), `app/src-tauri/tauri.conf.json` (CSP), `app/package.json`

**Interfaces:**
- Consumes: Task 1 `NoiseMode`, `captureNoiseSuppression`.
- Produces:
  - `noise-chain.ts`: `export function noisePlan(mode: NoiseMode, strongAvailable: boolean): { captureNs: boolean; rnnoise: boolean; fellBack: boolean }` — `strong` + available → `{false, true, false}`; `strong` + unavailable → `{true, false, true}`; `standard` → `{true, false, false}`; `off` → `{false, false, false}`.
  - `denoise.ts`: `export async function createDenoiser(ctx: AudioContext): Promise<AudioNode>` (throws on any load failure); the wasm binary is fetched once per app run (module cache), SIMD build when `WebAssembly.validate` of a SIMD probe passes.
  - `Mic` gains `setNoiseMode(m: NoiseMode): Promise<void>` and `onNoiseFallback(fn: () => void): () => void`; `apply-settings.ts` routes a `noiseMode` change to it (a change of `captureNs` still goes through the capture swapper).

- [ ] **Step 1: Failing tests** — `noise-chain.test.ts`: the four `noisePlan` rows above. `apply-settings.test.ts`: `standard → strong calls setNoiseMode("strong") and swaps capture with noiseSuppression false`; `strong → off calls setNoiseMode("off") and does not swap capture` (NS already off); `strong → strong does nothing`.
- [ ] **Step 2:** `npm run check` → FAIL (copy the 2–3 RED lines verbatim into the report).
- [ ] **Step 3:** Implement. Chain: `source → gain → [denoiser] → gate → dest`; insertion/removal only reconnects `gain`'s output (connect the new path before disconnecting the old, so there is no silent quantum). The denoiser node is created lazily on the first `strong` and kept for the Mic's life (switching back does not reload wasm); `stop()` disconnects it. Load failure → `noisePlan(…, false)` → capture NS on, `onNoiseFallback` listeners called, `console.warn("denoise: load failed", e)`. Add `'wasm-unsafe-eval'` to `script-src` only. Add the dependency pinned `0.4.1`; import the worklet and wasm with Vite `?url` so they ship from the app origin.
- [ ] **Step 4:** `npm run check`, `npm run build` pass; the built `dist/` contains `rnnoise*.wasm` and no `gtcrn`/`speex` files.
- [ ] **Step 5: Harness check** (test stack, release exe, `share-clients.ps1 -Start -App exe`, client B with `--use-file-for-fake-audio-capture=<wav>`):
  - Make two WAVs in `%TEMP%\patio-share-harness\` with Windows `System.Speech` (no new dependency): `speech.wav` (TTS sentence, 48 kHz mono, looped) and `noise.wav` (synthetic keyboard-like clicks + white noise, written by a PowerShell script in `app/scripts/make-test-audio.ps1`).
  - B on `strong`: with `noise.wav` the A-side received level (`inbound-rtp` audio `audioLevel`, median over 10 s) is ≥ 15 dB below the same file on `standard`; with `speech.wav` the received level on `strong` is within 6 dB of `standard`.
  - Switch B `standard → strong → standard` mid-call: `room.localParticipant` mic publication `trackSid` unchanged; no `TrackUnpublished`.
  - CPU: `measure-call-load.ps1 -Seconds 30` on A with A in `strong` vs `standard` (median delta recorded; spec: "CPU measured").
  - Fallback: start A with the CSP line temporarily without `'wasm-unsafe-eval'` (dev build only, not committed) → notice shown, received level from A > silence.
- [ ] **Step 6:** Commit `feat(app): strong noise suppression with RNNoise`; record numbers in the report.

**Measurement accepted by the user (2026-11-09, after Task 2):** `inbound-rtp` `audioLevel` reads 0 in this app, so levels are measured with an `AnalyserNode` on the received track (RMS of ~170 ms windows, dBFS). The noise criterion (≥ 15 dB) is judged **with the automatic gate** (the real-use mode): 15.1–17.8 dB (gate forced open: 13.1–15.9 dB, recorded, not the criterion). Speech "within 6 dB" is judged by **mean and p75** (≤ 1.3 dB / ≤ 0.9 dB); the median is unstable on speech with pauses. The real proof is M1 in Task 8, with a real voice and keyboard. Numbers: `docs/plans/2026-11-09-plan-3c-results.md`, "Task 2".

### Task 2b: RNNoise load timeout (Opus)

User request after Task 2: joining a call must never hang waiting for the wasm.

**Files:** Modify `app/src/voice/noise-chain.ts` (+ `noise-chain.test.ts`) and, only if the timeout cannot live there, `app/src/voice/denoise.ts` / `mic.ts`.

- Constant `DENOISE_LOAD_TIMEOUT_MS = 3000`. A load (`createDenoiser`) that has not resolved after 3 s is a load failure: same fallback path as any other failure (capture NS on, `onNoiseFallback` listeners called, `console.warn("denoise: load failed", e)` with a timeout error). `startMic` on `strong` therefore resolves within ~3 s even if `addModule`/fetch hangs.
- A late load that resolves after the timeout is discarded: its node is disconnected and never routed in; no second fallback, no later switch to RNNoise for that Mic (same "no retry inside one Mic" rule as a failed load).
- [ ] **Step 1: Failing tests** (fake timers): `load that never resolves falls back after 3000 ms`; `start on strong resolves after the timeout when the load hangs`; `late load after the timeout is discarded and not routed`; `load resolving before 3000 ms is used (no fallback)`.
- [ ] **Step 2:** `npm run check` → FAIL (RED lines verbatim).
- [ ] **Step 3:** Implement. **Step 4:** `npm run check` + `npm run build` pass. **Step 5:** Commit `fix(app): time out a hung RNNoise load`.

### Task 3: Voice settings — noise mode UI (Opus)

**Files:**
- Modify: `app/src/ui/VoiceSettings.tsx`, `app/src/copy.ts` (+ `copy.test.ts` if it lists keys), `app/src/ui/shell.css`, `app/src/ui/Shell.tsx` (fallback notice)

**Interfaces:**
- Consumes: Task 1 settings, Task 2 `Mic.onNoiseFallback`.

- [ ] **Step 1:** Replace the "Supressão de ruído" toggle with a three-option segmented control (same pattern as the gate mode control in `VoiceSettings.tsx`). Exact copy:
  - label `Supressão de ruído`; options `Desligada` / `Padrão` / `Forte`
  - hint for Padrão: `Supressão do navegador. Leve.`
  - hint for Forte: `RNNoise: tira teclado e ruído de fundo com mais força. Usa um pouco mais de CPU.`
  - hint for Desligada: `Sem supressão. Use só com um microfone bom num lugar silencioso.`
  - fallback notice (stage banner, info tone): `Não foi possível ligar a supressão forte. Usando a padrão.`
  - Subscribe to `Mic.onNoiseFallback` with a **stable** listener (one subscription per Mic, not a fresh closure per render/effect run): a fallback that happens while the Mic starts is delivered once to the first listener, and a StrictMode subscribe → unsubscribe → resubscribe with a new closure would drop it. Test: `fallback during start is shown once even when the first subscriber resubscribes` (or make `onNoiseFallback` clear its pending flag only on delivery — the implementer picks one and says which).
- [ ] **Step 2:** `npm run check` + `npm run build` pass.
- [ ] **Step 3:** Visual check in the harness (test stack): the three options switch, the hint follows, the meter keeps running. Screenshot in the report.
- [ ] **Step 4:** Commit `feat(app): noise suppression mode in voice settings`.

### Task 3b: Fallback notice follows the mode and shows in settings (Opus)

User decisions after Task 3 (2026-11-09). The selection stays on "Forte" during a fallback, as it is.

**Files:** Modify `app/src/ui/Shell.tsx`, `app/src/ui/VoiceSettings.tsx` (+ a small pure helper and its test where there is logic, next to the existing view-model files).

- **Clear on mode change:** when the noise mode changes (any change of `settings.noiseMode`), the fallback notice is cleared wherever it is shown — the stage banner (today it stays until the next join/leave and can say "Usando a padrão" with "Desligada" picked) and the settings dialog. Only the fallback notice is cleared, never another notice occupying the same slot (`deviceGone`, drop reason, …). A new fallback after the change (picking "Forte" again and failing again) shows it again.
- **In a call with settings open:** a fallback of the call's Mic shows the notice inside the settings dialog too (same notice pattern as the preview Mic's), not only on the stage behind the dialog. Shown once per place, no duplicate inside the dialog.
- [ ] **Step 1: Failing tests** for the logic (names free, behaviours fixed): `mode change clears the fallback notice`; `mode change keeps another notice`; `a fallback after the change shows again`; and, if the in-call dialog notice goes through a helper/store, `call fallback reaches the open settings dialog once`.
- [ ] **Step 2:** `npm run check` → FAIL (RED lines verbatim). **Step 3:** Implement. **Step 4:** `npm run check` + `npm run build` pass.
- [ ] **Step 5: Visual check** (test stack, forced fallback as in Task 3): in a call on "Forte" with the fallback banner up → pick "Desligada" → the stage banner is gone; in a call with settings open → pick "Forte" (failing) → the notice is visible in the dialog and on the stage; pick "Padrão" → both gone. Screenshot in the report.
- [ ] **Step 6:** Commit `fix(app): noise fallback notice follows the mode and shows in settings`.

### Task 4: Push-to-talk native hooks (Fable, xhigh)

**User requirements added before this task (2026-11-09), binding and to be shown as tested/verified in the report:**

1. **The hook callback does nothing but enqueue the event and call `CallNextHookEx`.** No heavy allocation, no lock that can block, no logging, no syscall beyond what enqueuing needs, no panic path (`unwrap`/indexing) — a slow low-level hook delays the keyboard and mouse of the whole PC. Concretely: the callback reads only atomics / a pre-created bounded channel (`try_send`, never a blocking `send`; a full queue drops the event and counts it), returns at once for messages it does not care about (`WM_MOUSEMOVE`, wheel, left/right buttons) before touching the queue, and matching against the binding happens on the worker thread. Install **only the hook the binding needs** (`WH_KEYBOARD_LL` for a key, `WH_MOUSE_LL` for a mouse button; both only during `ptt_capture_next`), so a key binding never puts our code in the mouse path.
2. **The hooks are always removed:** on binding removal/change, when the app exits (any exit path: window close, `Sair`, `quit_now` later in Task 6 → `RunEvent::Exit`/`ExitRequested` stops the hook thread and waits for it, bounded), and if the hook thread or the worker dies (panic) — the hook handles live in an RAII guard whose `Drop` calls `UnhookWindowsHookEx`, the hook thread owns the guard, and a dead worker (closed channel) makes the hook thread quit and unhook instead of running hooks nobody listens to.
- Verification required in the report: (a) the callback body quoted, with each call it makes; (b) unit tests `guard_unhooks_on_drop` and `guard_unhooks_when_the_thread_panics` (the guard takes the unhook function as a parameter so the test counts calls; the panic case via `catch_unwind` or a joined panicking thread) and `worker_gone_stops_the_hook_thread` (closed channel → the loop's stop decision, pure); (c) a debug-build-only measurement of the callback's duration (max and count, logged once when the hooks are removed: `ptt: hooks removed (events=N dropped=D max_callback_us=M)`), read in Step 5 after typing and moving the mouse for ~10 s with a mouse binding active — expected max well under 1 ms; (d) Step 5 also quits the app with a binding active and shows the `ptt: hooks removed` line from the exit path.

- Note on panics: `[profile.release]` has `panic = "abort"`, so in the release build a panic on any thread ends the process and Windows removes the hooks with it; the RAII guard covers normal thread exit and unwinding (debug and test builds). The report states this plainly; `panic = "abort"` is not changed.

**Controller ruling (injected events vs the harness):** the product ignores injected events as written below; because every agent check (Step 5 here, Task 5 Step 5) can only press keys with `SendInput` (injected), the env var `NIGHTJAR_PTT_ALLOW_INJECTED=1`, read once when the hooks are installed, makes the hooks accept injected events. Harness use only; documented in `app/README.md` in Task 8. Real, non-injected presses are checked by the user in M1 (Task 8).

**Files:**
- Create: `app/src-tauri/src/ptt.rs` (hook thread + pure state machine), `app/src-tauri/src/ptt_keys.rs` (pt-BR key names)
- Modify: `app/src-tauri/src/lib.rs`, `app/src-tauri/Cargo.toml`, `app/src-tauri/capabilities/default.json`

**Interfaces:**
- Produces (Tauri commands / events, camelCase payloads, names exact):
  - command `ptt_set_binding(binding: Option<Binding>)` — `null` removes the hooks (no hook installed while PTT is off).
  - command `ptt_capture_next() -> Binding` — resolves with the next key-down or x1/x2/middle button-down (Escape cancels → error `"cancelled"`; left/right mouse are ignored).
  - command `ptt_key_name(binding: Binding) -> String` (e.g. `V`, `Ctrl direito`, `F13`, `Botão lateral 1` / `Botão lateral 2`, `Botão do meio`).
  - event `ptt` with payload `{ "pressed": bool }` — emitted only on state changes.
  - `Binding` serde: `{"kind":"key","vk":86}` / `{"kind":"mouse","button":"x1"|"x2"|"middle"}` (same shape as Task 1's `PttBinding`).
- Pure core: `struct PttState { binding: Binding, pressed: bool }` with `fn on_input(&mut self, ev: InputEvent) -> Option<bool>` (returns the new pressed state only on a change) and `fn on_poll(&mut self, key_down_now: bool) -> Option<bool>`.

- [ ] **Step 1: Failing Rust tests** in `ptt.rs`:
  - `repeat_keydown_emits_once` (down, down, down → `Some(true)`, `None`, `None`).
  - `other_key_is_ignored`; `release_emits_false`; `mouse_x2_binding_matches_xbutton2_only`.
  - `left_and_right_ctrl_are_distinct` (VK_LCONTROL 0xA2 vs VK_RCONTROL 0xA3; hook reports left/right vks).
  - `poll_releases_a_stuck_key` (pressed, then `on_poll(false)` → `Some(false)`); `poll_while_released_is_quiet`.
  - `ptt_keys.rs`: `name_of_vk_0x56_is_V`, `name_of_rcontrol_is_ctrl_direito`, `name_of_xbutton1_is_botao_lateral_1`.
- [ ] **Step 2:** `cargo test` → FAIL (RED lines verbatim in the report).
- [ ] **Step 3:** Implement. One hook thread owns `SetWindowsHookExW(WH_KEYBOARD_LL)` + `WH_MOUSE_LL` and a `GetMessageW` loop; the hook callbacks only push the raw event to a channel and return `CallNextHookEx` (never block, never swallow). A worker thread runs `PttState`, emits `ptt`, and while pressed polls `GetAsyncKeyState(vk)` every 100 ms (Review Focus 1). Binding change / removal posts `WM_QUIT` to the hook thread (`PostThreadMessageW`) and joins it. Injected events (`LLKHF_INJECTED` / `LLMHF_INJECTED`) are ignored. Add `windows-sys = { version = "=0.61.2", features = [...] }` with only the needed features; capability allows the three commands.
- [ ] **Step 4:** `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` pass.
- [ ] **Step 5: Check by hand on the dev build** (no game needed here): bind `V`; focus Notepad and hold V → `ptt {pressed:true}` once, letters still typed in Notepad (not swallowed); release → `false`. Bind mouse x2 → same. Log the events from the page console via CDP.
- [ ] **Step 6:** Commit `feat(app): global push-to-talk hooks`.

### Task 5: Push-to-talk in the app (Opus, high)

**User decisions after Task 4 (2026-11-10), part of this task:**
- **A hook Windows dropped is re-installed by itself.** When the poll releases a press whose key-up never arrived (Review Focus 1), or when the hook thread ends on its own, the worker re-installs the binding's hook (bounded retries; a final failure tells the page, which shows a notice in the settings and keeps PTT closed). The hook thread runs above normal priority (`SetThreadPriority`, e.g. `THREAD_PRIORITY_HIGHEST`; not time-critical). TDD with the existing worker fakes.
- **`Definir tecla` only resolves with Nightjar's own window in front.** `ptt_capture_next` ignores key/button-downs while the foreground window (`GetForegroundWindow` + `GetWindowThreadProcessId`, read on the worker, never in the callback) belongs to another process.
- Round `pttReleaseMs` to an integer when the slider writes it (Task 1 deferred minor).
- The callback rules of Task 4 stay: the callback only enqueues and calls `CallNextHookEx`.

**Input on the user's PC (project CLAUDE.md, user 2026-11-10):** injecting input (keyboard, mouse, focus; `app/scripts/ptt-input.ps1`; starting a window that can take the focus) needs the user's explicit ok for each run and never happens with a game or anti-cheat running. The implementer does Steps 1–4 and 6 without starting the app window; **Step 5 runs later, only after the controller has checked the processes, told the user what is open and got the ok for that run.**

**Files:**
- Create: `app/src/voice/ptt.ts` (+ `ptt.test.ts`) — page-side controller
- Modify: `app/src/voice/gate.ts` (+ `gate.test.ts`), `app/src/voice/gate-worklet.ts`, `app/src/voice/mic.ts`, `app/src/voice/room.ts`, `app/src/ui/VoiceSettings.tsx`, `app/src/ui/Stage.tsx`, `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Consumes: Task 1 settings; Task 4 commands/event.
- Produces:
  - `NoiseGate.setTalk(open: boolean | null)` — `null` = PTT off (normal gate); `false` = closed (output silence, release ramp as today's gate release); `true` = the normal gate decides (PTT pressed still lets the gate drop silence between words).
  - worklet message `{ type: "talk", open: boolean | null }`; `Mic.setTalk(open: boolean | null): void`.
  - `ptt.ts`: `export function talkState(p: { enabled: boolean; pressed: boolean; muted: boolean; releasePending: boolean }): boolean | null` and `createPtt(deps)` that listens to the `ptt` event, applies `pttReleaseMs` (the mic stays open that long after the release), and calls `mic.setTalk`.

- [ ] **Step 1: Failing tests**:
  - `gate.test.ts`: `talk false outputs silence even above threshold`; `talk true behaves like null`; `talk false → true opens without the 30 ms open delay` (PTT press opens at once — the lookahead still applies).
  - `ptt.test.ts`: `disabled → null`; `enabled, not pressed → false`; `pressed → true`; `released keeps true for pttReleaseMs then false` (fake timers, 200 ms); `muted always false even when pressed` (Review Focus 4); `re-press inside the release window cancels the pending close`.
- [ ] **Step 2:** `npm run check` → FAIL (RED lines verbatim).
- [ ] **Step 3:** Implement. Settings UI (Voz e áudio): toggle `Apertar para falar` (hint `Segure uma tecla ou botão do mouse para falar. Funciona com o Nightjar em segundo plano.`), button `Definir tecla` → `Aperte a tecla ou botão…` (Esc cancela) → shows `ptt_key_name`; slider `Soltar depois de` 0–1000 ms (`200 ms`). Enabling without a binding opens the capture at once. Dock: when PTT is on, the mic button's label shows `Aperte <tecla> para falar` and the speaking ring follows the talk state. Outside Tauri (`npm run dev` in Edge) the PTT section is hidden.
- [ ] **Step 4:** `npm run check` + `npm run build` pass.
- [ ] **Step 5: Harness check**: A (release exe) with PTT on V, B watching: hold V via `SendInput` (PowerShell `user32` P/Invoke, harness-only) → B's received audio level rises; release → falls to silence within `pttReleaseMs` + 100 ms; mute A, hold V → stays silent.
- [ ] **Step 6:** Commit `feat(app): push-to-talk`.

### Task 6: Tray, close-to-tray and single instance (Opus)

**Files:**
- Create: `app/src-tauri/src/tray.rs`, `app/src/lib/tray.ts`
- Modify: `app/src-tauri/src/lib.rs`, `app/src-tauri/Cargo.toml` (`tray-icon` feature, `tauri-plugin-single-instance =2.5.5`), `app/src-tauri/capabilities/default.json`, `app/src/ui/Shell.tsx`, `app/src/ui/VoiceSettings.tsx` or the general settings section, `app/src/copy.ts`

**Interfaces:**
- Produces:
  - tray menu ids (exact): `open` (`Abrir Nightjar`), `mute` (`Silenciar microfone` / `Ligar microfone`, text follows the state), `quit` (`Sair`). Left click on the icon = `open`. Tooltip `Nightjar` / `Nightjar — em chamada`.
  - command `tray_set_state(in_call: bool, muted: bool)`; command `set_close_to_tray(on: bool)`.
  - events to the page: `tray-mute` (no payload), `quit-requested` (no payload). Command `quit_now()` exits the process.
  - Rust pure fn `fn close_action(close_to_tray: bool) -> CloseAction { Hide, Exit }`.

- [ ] **Step 1: Failing tests**: Rust `close_to_tray_hides`, `close_without_tray_exits`, `menu_id_maps_to_action` (`"open"|"mute"|"quit"`, unknown → none). TS (`tray.test.ts`): `quit leaves the call then calls quit_now`; `quit calls quit_now after 2000 ms if leave hangs` (fake timers; Review Focus 5).
- [ ] **Step 2:** FAIL (RED lines verbatim).
- [ ] **Step 3:** Implement. Window close (`CloseRequested`) with `closeToTray` → `prevent_close` + `hide()`; the 3b `watchWindowHidden` already unsubscribes watched share video on hide (verify, don't duplicate). `Sair` and window close without tray both go through `quit-requested` (leave call, then `quit_now`). Single instance: the plugin's callback shows, unminimizes and focuses `main`. Setting toggle (exact copy): `Fechar a janela deixa o Nightjar na bandeja` (default on). Tray icon: the existing app icon.
- [ ] **Step 4:** Rust fmt/clippy/test + `npm run check` + `npm run build` pass.
- [ ] **Step 5: Harness check** (release exe, test stack): X hides, app still in the call (B sees A present); tray `open` brings it back with share video resubscribed; tray `mute` toggles (B sees the mute mark); second `patio.exe` launch focuses the first, process count unchanged; `Sair` during a call → B sees A leave in < 3 s.
- [ ] **Step 6:** Commit `feat(app): system tray and single instance`.

### Task 7: 2560×1080 source check and 3b minors (Opus)

**Files:**
- Modify (only if the check finds a cause, and after the user hears the cause): `app/src/share/*`
- Modify: `app/src/share/session.ts` (log effective hint), `app/src/ui/DiagnosticsPanel.tsx` / `app/src/share/stats.ts` (+ test) (bitrate)
- Modify: `app/scripts/share-clients.ps1` (`-TargetSize 2560x1080`)

- [ ] **Step 1: Check first (no product change):** harness with the target window sized 2560×1080 (`-TargetSize`; if the monitor is narrower, the script reports the real window size and the check uses full-screen capture of a 2560-wide display only if one exists — otherwise record "not reproducible here"). Read sender `media-source` width/height, sender `outbound-rtp` frameWidth/Height, viewer `inbound-rtp` frameWidth/Height, and the share log `captured WxH`.
  - All 2560×1080 → the M2 reading came from cri's side (screen scaling/resolution): record, no code change.
  - 1920 anywhere → stop, systematic debugging, write the root cause in the report and the results file; the fix waits for the user.
- [ ] **Step 2: Failing tests**: `stats.test.ts` `bitrate from two samples 1 s apart (1,000,000 bytes → 8000 kbps)`; `single sample shows no bitrate field`. `session` log test: `AV1 logs hint=motion even when the stored hint is detail`.
- [ ] **Step 3:** FAIL → implement → `npm run check` + `npm run build` pass.
- [ ] **Step 4:** Commit `fix(app): share log and diagnostics carry-overs` (+ `chore(harness): target size` separately).

### Task 8: End-to-end, idle RAM, installer and M1 guide (Opus)

**Files:**
- Modify: `docs/plans/2026-11-09-plan-3c-results.md` (created after Task 2)
- Modify: `app/README.md` (PTT/tray/RNNoise notes, `make-test-audio.ps1`)

- [ ] **Step 1:** Full checks (app + tauri crate + backend unchanged: `cargo test` 157). 
- [ ] **Step 2:** Release build; `measure-idle-ram.ps1` logged in (e2e-member, harness profile), not in a call, tray active, Forte selected but not in a call → < 150 MB; record. Then in a call on Forte: `measure-call-load.ps1 -Seconds 30`.
- [ ] **Step 3:** Installer `npm run tauri build -- --bundles nsis` → `Nightjar_0.1.0_x64-setup.exe`; size + SHA-256 in the results.
- [ ] **Step 4:** Write the M1 guide in the results (user and cri, one test at a time). This is the first 3c installer, so the steps for the user and for cri **start by uninstalling the old Patio** and then checking that login and preferences carried over to Nightjar:
  1. Before anything, note in Patio what you have set (Configurações → Voz e áudio: mic, gate mode/threshold, gain, NS/EC/AGC; Compartilhamento: codec; one per-person volume you changed) — a photo of the screen is enough.
  2. Close Patio (Sair from the window / Task Manager if needed).
  3. Uninstall the old one: Configurações → Aplicativos → Aplicativos instalados → **Patio** → Desinstalar. **Do not** tick "delete app data" if the uninstaller asks: it is the same data folder `dev.jpst.voiceapp` that Nightjar uses.
  4. Run `Nightjar_0.1.0_x64-setup.exe` and open Nightjar.
  5. Check: **already logged in** on the same server, and the settings from step 1 are the same (NS on → "Padrão", NS off → "Desligada"). If not: stop and report (do not log in again before reporting, so the data folder can be inspected).
  6. Then: Forte vs Padrão with typing while talking (cri's known issue), PTT on a key and on a mouse side button **with a game focused** (spec risk 2: elevated/anti-cheat games may block the hook — record which games), tray (X, Abrir, Silenciar, Sair), second launch.
- [ ] **Step 5:** Commit `docs(plan-3c): results and M1 guide`; definitive stack back up.

## Not in this plan

- Autostart with Windows (in the spec's architecture box, not in milestone (c)) — ask if wanted.
- Faster speaking halo from the audio level (3a "later"); RNNoise's own VAD driving the gate.
- Desktop notifications (plan 4, chat mentions).
- Hardware encoder retry; mid-share fps switch (decided out of v1).
