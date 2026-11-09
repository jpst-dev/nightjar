# Plan 3b — Screen Share Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Screen sharing the group can use every day: a share dialog (fps with server default/ceiling/remembered choice, content hint, codec setting, audio hint and full-screen warning), one share per person with "trocar", AV1/H.264 software encoding with backup codec, an encoder stall watchdog, raw share audio with `windowAudio`, opt-in watching (grid with focus, fullscreen, Document PiP "destacar"), unsubscribe on minimize/hide, share-audio volume per person, and a diagnostics panel with "copiar estatísticas".

**Architecture:** App-only (no backend change: tokens already allow `screen_share` + `screen_share_audio`, `hello_ok.share` already carries `ShareSettings`, presence already has `screen_share_started/stopped`). New `app/src/share/` holds the pure, tested logic (share options, capture/publish option builders, stall detector, watch/subscription model, stats formatter, share log) and one controller (`share/session.ts`) driven by `Call`. `Call` switches the room to `autoSubscribe: false` and subscribes explicitly: microphones always, share video/audio only for watched people. React components stay thin and follow `ui/shell.css`.

**Tech Stack:** unchanged from 3a (React 19.3.1, livekit-client 2.23.0, @tauri-apps/api 2.12.4, Vite 8.3.6, Vitest 5.0.5, TypeScript 6.0.3). **No new dependency** in this plan; anything else → ask the user first. Browser APIs not in the TS DOM lib (`restrictOwnAudio`, `windowAudio`, `systemAudio`, `documentPictureInPicture`) get minimal local declarations in `app/src/share/dom-extras.d.ts`.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` — "Screen share", "Voice" (share-audio volume), "Client behavior", "Visual identity", "Plan 3 milestones" (b) and its mandatory check. Also: plan 1 results "Task 6" ("Diagnostics panel fields", "Observe in real use"), `spikes/popout/README.md` (Document PiP and minimized-window findings), `docs/plans/2026-11-08-plan-3a-results.md` "Carry into 3b". Format reference: `docs/plans/2026-11-08-plan-3a-app-voice.md`.

## Global Constraints

- Branch `plan-3/share` (from `main` @ `e738cc6`), working tree `C:\Users\João Teixeira\Documents\www\discord-clone`. Windows + PowerShell: every command below is PowerShell, run from `app/` unless stated.
- **Commits:** task commits on `plan-3/share` after the subagent review (user, 2026-11-09). **Ask the user before:** any new dependency; merge/push; touching `tailscale serve`.
- **Local stack (user permission for all of 3b, 2026-11-09):** agents may stop and start the local stack and switch between the test and the definitive database on their own: stop with `deploy/stop-local.ps1`; start **detached** so it outlives the session: `Start-Process powershell -WindowStyle Minimized -ArgumentList '-ExecutionPolicy Bypass -File deploy\start-local.ps1 [-Config backend\config.e2e.local.toml]'`. Rules: only one backend at a time (reconcile); only the test accounts (`e2e-admin`, `e2e-member`, password in `backend/e2e-password.local.txt`); agents never log into real accounts; **at the end of every block of checks the definitive stack (default config) is running again** — check with `Get-NetTCPConnection -LocalPort 3100,7880 -State Listen`. Temporary configs are git-ignored copies (`backend/config.e2e-*.local.toml`), deleted after use; existing config files are not edited.
- **Who runs each manual step:** 🤖 = the agent runs it with the automation harness (Task 1); 👤 = the user, only for what needs eyes and ears, grouped in two moments: **M1** (solo, after Task 9) and **M2** (session with cri, Task 11). A 👤 step outside M1/M2 is a plan bug.
- **Automation harness (Task 1; no new dependency):** two clients driven over the Chrome DevTools Protocol by `app/scripts/cdp.mjs` (Node 26 global `WebSocket` + `fetch`): the Tauri app (WebView2) with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` and Edge on `npm run dev` with a temporary `--user-data-dir`, both with `--remote-debugging-port`, `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`, `--auto-select-desktop-capture-source=<title>` (picks the screen/window without a click). Clicks that need user activation (picker, fullscreen, Document PiP) go through CDP `Input.dispatchMouseEvent` (counts as a real gesture); screenshots through `Page.captureScreenshot`. The capture target is `app/scripts/share-target.html` opened as an Edge `--app` window titled "Patio share target" (animated canvas with a frame counter, a "parar" mode for a still window, a tone for share audio).
- Spike code (`spikes/`) is never copied; values come from the spec. `app/src/dev/` probes are deleted before the plan closes.
- UI text pt-BR, all strings in `app/src/copy.ts`; code, identifiers, logs, commits in English. Exact strings fixed by the spec:
  - Full-screen warning: "Tela inteira manda todo o som do PC. Para mandar só o som do jogo, compartilhe a janela dele."
  - Audio hint (shown when "Incluir áudio" is checked): "No seletor do Windows que vai abrir, ligue também a opção de áudio. Ela vem desligada."
  - Ceiling reason: "o servidor permite até 30 fps" (generic: `o servidor permite até ${max_fps} fps`).
  - Button while sharing: "Trocar o que estou compartilhando"; watch button "Assistir"; "Destacar"; "copiar estatísticas".
- Share values: fps only 30 or 60, picked at start, **no mid-share switch**; `max_height`, `bitrate_kbps_30`, `bitrate_kbps_60`, `default_fps`, `max_fps`, `codec` only from `hello_ok.share` (never hard-coded). Codec setting `"av1" | "h264"`; never chosen → server `codec`. Software encoding only (no hardware-encoder preference). `backupCodec` = livekit-client default (on).
- Share audio constraints: `echoCancellation: false`, `noiseSuppression: false`, `autoGainControl: false`, `channelCount: 2`, `restrictOwnAudio: true`, `systemAudio: "include"`, `windowAudio: "window"`; publish with `AudioPresets.musicHighQualityStereo`, `forceStereo: true`, `dtx: false`, `red: false`. Voice publishing unchanged (processing + DTX).
- Visual identity as in 3a (palette "Noite"; `--live #ff8a3d` for sharing/"ao vivo" marks, never `--danger`; pills for dock and on-video controls; nothing relies on color alone — sharing always has the screen icon). New styles go in `ui/shell.css` with the existing tokens; no inline styles/CSS-in-JS.
- Mic swaps stay as in 3a (`voice/input-swap.ts`); the published mic track never changes.
- App checks: `npm run check` (= `tsc --noEmit` + `vitest run`) and `npm run build` pass after every task.
- Mandatory check (Task 11, adjusted by the user 2026-11-09: there is no third PC): the user and cri share at the same time (one screen each, AV1 1080p), **each watching the other's share**; on both sides CPU %, private RAM and `decoderImplementation`. The spec's three-PC scenario (two sharers + one viewer of both) is recorded as pending until a third person joins.

## Review Focus

1. **The shared window is closed, or the user clicks Windows' "Parar de compartilhar" bar** — the share ends cleanly: both tracks unpublished, dock back to "Compartilhar", viewers' grid drops it, no error banner. Test: Task 4 `track_ended_stops_share_once`.
2. **Someone you are watching stops and starts again (or the watchdog republishes with the other codec)** — the new publication has a new track sid; the viewer keeps watching the same person without clicking again. Test: Task 6 `watch_follows_person_across_republish`.
3. **Leaving the call or switching channels while sharing / while the dialog or picker is open** — the share stops with the old room (capture tracks stopped, Windows' capture indicator goes away); a picker that resolves after the switch has its tracks stopped and nothing is published. Test: Task 4 `stale_picker_result_is_stopped`.
4. **Window minimized with a share detached (PiP) and another in the grid** — only the grid share's video is unsubscribed; PiP video, share audio and voice stay; restore resubscribes exactly what is still watched. Test: Task 6 `hidden_keeps_detached_and_audio`.
5. **Sharer alone in the channel, or everyone stopped watching** — dynacast pauses the encoder; the watchdog never fires (and a still window never fires). Tests: Task 5 `no_subscriber_never_stalls`, `still_source_never_stalls`.

---

## File structure

```
app/src/
  share/
    dom-extras.d.ts         # restrictOwnAudio, windowAudio, systemAudio, documentPictureInPicture
    options.ts (+test)      # fps options/ceiling/remembered, codec, encodings, share prefs storage
    capture.ts (+test)      # getDisplayMedia options builder, publish option builders, audioMissing
    log.ts (+test)          # share log ring buffer (diagnostics)
    session.ts (+test)      # ShareSession: start/stop/republish, one share per person, ended, stale picker
    watchdog.ts (+test)     # StallDetector (pure) + nextStallAction
    watching.ts (+test)     # watch/focus/detach model and desired subscriptions
    stats.ts (+test)        # RTCStatsReport -> diagnostics text
  lib/window-visibility.ts  # Tauri minimize/hide events (no-op outside Tauri)
  settings/settings.ts      # + shareCodec
  settings/volumes.ts       # + share-audio volumes (separate key)
  voice/room.ts             # autoSubscribe false, explicit subscriptions, share wiring, CallView.sharing
  ui/ShareDialog.tsx  ui/ShareSettings.tsx  ui/ShareGrid.tsx  ui/SharePlayer.tsx
  ui/DiagnosticsPanel.tsx   ui/Stage.tsx  ui/Shell.tsx  ui/VolumePopover.tsx  ui/SettingsDialog.tsx
  ui/shell-model.ts (+test) ui/shell.css  copy.ts
  dev/ShareProbe.tsx        # Task 1 only; deleted in Task 3
app/scripts/cdp.mjs                 # Task 1: CDP driver (eval, click, screenshot, wait)
app/scripts/share-clients.ps1       # Task 1: launches/stops the two clients and the capture target
app/scripts/share-target.html       # Task 1: capture target (animated / still / tone)
app/scripts/measure-call-load.ps1   # Task 11 (CPU % + private RAM of the app tree)
docs/plans/2026-11-09-plan-3b-results.md
```

## Task graph

| Task | Needs |
|---|---|
| T1 automation harness + media-source probe (🤖, **gate**) | — |
| T2 share options + settings | — |
| T3 capture/publish builders, share log, dialog + Compartilhamento settings | T2 |
| T4 ShareSession + Call integration + dock | T3 |
| T5 encoder watchdog | T1 result, T4 |
| T6 watching model + subscriptions + minimize + share-audio volume | T4 |
| T7 share grid, focus, fullscreen | T6 |
| T8 Document PiP "destacar" | T7 |
| T9 diagnostics panel | T4, T7 |
| T10 3a carry-overs | — (any time; after T4 to avoid conflicts in `room.ts`) |
| **M1** user solo (👤 eyes/ears) | T9 |
| T11 end-to-end checks (🤖) + **M2** session with cri (👤, mandatory measurement) | all, M1 |

Order (subagents, one at a time): T1 → **gate** → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → **M1** → T10 → T11 (🤖 part) → **M2**.

---

### Task 1: Automation harness and the `media-source` probe in WebView2 (gate for the watchdog)

The watchdog (Task 5) depends on `media-source.frames` of a screen-capture track existing in WebView2 and behaving as the spec assumes. Never checked: the spike's stats read only `outbound-rtp`/`inbound-rtp`. This task builds the harness every later 🤖 step uses and measures `media-source` without LiveKit (local loopback), so no server is involved.

**Files:** Create `app/scripts/cdp.mjs`, `app/scripts/share-clients.ps1`, `app/scripts/share-target.html`, `app/src/dev/ShareProbe.tsx` (rendered by `main.tsx` instead of `App` only when `import.meta.env.VITE_SHARE_PROBE === "1"`), `docs/plans/2026-11-09-plan-3b-results.md`; modify `app/README.md` ("Automated checks" section: how to run the harness).

**Interfaces:**
- Produces (for every later 🤖 step):
  - `node scripts/cdp.mjs <port> eval "<js>"` (prints the JSON result; awaits promises), `click "<css selector>"` (scrolls into view, real mouse press/release at the element's center via `Input.dispatchMouseEvent`), `screenshot <out.png>`, `wait "<js returning truthy>" [timeoutMs]`. Target = the first `page` target of that port (for Document PiP, `--target <url substring>`).
  - `share-clients.ps1 -Start [-App tauri|exe] [-Capture "<source title>"]` / `-Stop`: opens the capture target window; launches client A (Tauri: `npm run tauri dev`, or a built exe with `-App exe`) with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` = the flags of Global Constraints and `--remote-debugging-port=9222`; launches client B = Edge on `npm run dev` (`http://localhost:1420`) with the same flags, port 9223 and a temp `--user-data-dir`; prints both ports. `-Stop` closes exactly what it started (PIDs kept in the scratch dir), never other Edge windows.
  - `share-target.html`: full-window canvas animating at 60 fps with a big frame counter; `?still=1` draws once and stops; `?tone=440` plays a sine tone (share-audio checks). Title "Patio share target".
  - Probe page: button "capturar" → `getDisplayMedia({ video: { frameRate: 30 } })`; codec select AV1 / H.264 (`RTCRtpTransceiver.setCodecPreferences`); loopback `pc1 → pc2` in the page; a "pausar envio" toggle that sets `sender.getParameters().encodings[0].active = false/true` via `setParameters` (what dynacast does with no subscriber). Every 1 s it appends to `window.__probe` one line from **`sender.getStats()`** (the same call the watchdog will use): `media-source` `{frames, framesPerSecond, width, height}` (print `MISSING` per field when absent) and `outbound-rtp` `{framesEncoded, active, encoderImplementation, qualityLimitationReason}`.

- [ ] **Step 1:** Implement harness and probe; `npm run check` and `npm run build` pass.
- [ ] **Step 2 🤖: Harness self-check.** Tauri dev with `VITE_SHARE_PROBE=1` + flags; `cdp.mjs 9222 eval "navigator.userAgent"` shows Edg/WebView2; `click` on "capturar" → a track arrives **without any dialog**, and its `getSettings().displaySurface`/label match the target window. If the auto-select flag is not honoured by WebView2 (or Tauri's own browser args override the env var): try Tauri's `additionalBrowserArgs` through a dev-only `--config` override; if neither works, record it and the picker click becomes one 👤 action in M1 (all other harness steps keep running in Edge, where the flag works) — tell the controller before continuing.
- [ ] **Step 3 🤖: Probe run.** For **AV1 and H.264** each, 20 s per scenario: (a) target animating; (b) target `?still=1` (mouse moved away with CDP); (c) whole screen with nothing moving (`--auto-select-desktop-capture-source` = the screen's source name; check the localized name in the log); (d) target animating + "pausar envio" on for 10 s, then off. Collect `window.__probe` with `eval`.
- [ ] **Step 4: Answer in the results file** (with the raw lines):
  - Q1: does `media-source` exist on `sender.getStats()` with `frames` for a screen-capture video track in WebView2?
  - Q2: (a) `frames` rises at about the capture rate?
  - Q3: (b)/(c) still source — `frames` delta per 8 s (expected near 0; note any refresh-frame rate) and `framesEncoded` delta.
  - Q4: (d) paused — `frames` keeps rising, `framesEncoded` flat, `outbound-rtp.active` = false (or absent)?
- [ ] **Step 5: Gate.** If Q1 is "no", or Q3 shows a still source rising ≥ 15 frames per 8 s, or Q4 shows `framesEncoded` rising while paused: **stop and bring the decision to the user** (CLAUDE.md). Options to present: count frames with `requestVideoFrameCallback` on a hidden local `<video>` of the capture; use `media-source.framesPerSecond` instead of `frames`; raise the source threshold to above the measured still rate. Do not start Task 5 on your own. Otherwise: Task 5 uses the thresholds below unchanged (record "thresholds confirmed").
- [ ] **Step 6: Commit** (after the subagent review): `chore(app): automation harness, media-source probe and results` (the probe file is committed so the run can be repeated; Task 3 deletes it; the harness stays).

### Task 2: Share options and the codec setting

**Files:** Create `app/src/share/options.ts` (+ `options.test.ts`); modify `app/src/settings/settings.ts` (+ test)

**Interfaces:**
- Consumes: `ShareSettings` from `@api/ShareSettings` (`codec`, `default_fps`, `max_fps`, `max_height`, `bitrate_kbps_30`, `bitrate_kbps_60`); `ShareCodec` = `"av1" | "h264"`.
- Produces:
  - `type Fps = 30 | 60`; `type ContentHint = "detail" | "motion"`.
  - `fpsOptions(s: ShareSettings): { fps: Fps; enabled: boolean; reason: string | null }[]` — always `[30, 60]`; an option above `max_fps` is disabled with `copy.share.fpsCeiling(max_fps)`.
  - `initialFps(s: ShareSettings, remembered: Fps | null): Fps` — remembered if allowed; a remembered value above the ceiling → the highest allowed; nothing remembered → `default_fps` (clamped to `max_fps`).
  - `effectiveCodec(setting: ShareCodec | null, s: ShareSettings): ShareCodec`.
  - `codecOptions(s: ShareSettings): { codec: ShareCodec; label: string }[]` — `[av1, h264]` labelled "AV1" / "H.264"; the one equal to `s.codec` gets the suffix " (padrão)" (follows the server, never fixed to AV1 — user, 2026-11-09).
  - `encodingFor(s: ShareSettings, fps: Fps): { maxFramerate: Fps; maxBitrate: number }` — bits per second (`bitrate_kbps_* × 1000`).
  - `type SharePrefs = { fps: Fps; contentHint: ContentHint; includeAudio: boolean }`; `loadSharePrefs(storage, userId): Partial<SharePrefs>` / `saveSharePrefs(storage, userId, p)` under key `share-prefs.v1` (object keyed by user id; garbage ignored per field). Defaults when absent: `contentHint "detail"`, `includeAudio false`. (Claude's call: content and audio are remembered with the fps — same record, same key; spec only requires fps.)
  - `Settings.shareCodec: ShareCodec | null` (default `null`; anything else on load → `null`).
- [ ] **Step 1: Failing tests:** `ceiling_disables_60_with_reason` (max 30 → 60 disabled, reason "o servidor permite até 30 fps"); `remembered_above_lowered_ceiling_falls_back` (remembered 60, max 30 → 30); `remembered_choice_wins_within_ceiling` (remembered 30, default 60, max 60 → 30); `no_memory_uses_server_default` (default 60, max 60 → 60) and `default_above_ceiling_is_clamped`; `codec_setting_overrides_server` / `codec_null_uses_server`; `default_label_follows_server_codec` (server `h264` → "H.264 (padrão)" and plain "AV1"; server `av1` → the reverse); `encoding_uses_bitrate_per_fps` (30 → 5 000 000 with `bitrate_kbps_30 = 5000`); `share_prefs_are_per_user` (user 1 and 2 independent; `{fps: 45}` stored → fps ignored); settings `share_codec_defaults_to_null_and_rejects_garbage`.
- [ ] **Step 2:** `npm run check` → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Commit:** `feat(app): share options, remembered choice and codec setting`

### Task 3: Capture/publish builders, share log, share dialog and "Compartilhamento" settings

**Files:** Create `share/dom-extras.d.ts`, `share/capture.ts` (+ test), `share/log.ts` (+ test), `ui/ShareDialog.tsx`, `ui/ShareSettings.tsx`; modify `ui/SettingsDialog.tsx` (new section), `copy.ts`, `ui/shell.css`; delete `app/src/dev/` and the `VITE_SHARE_PROBE` branch in `main.tsx`.

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `displayMediaOptions(o: { fps: Fps; maxHeight: number; includeAudio: boolean }): DisplayMediaStreamOptions` — video `{ frameRate: { ideal: fps, max: fps }, height: { max: maxHeight } }`; audio `false`, or the raw constraints of Global Constraints (incl. `restrictOwnAudio: true`); `systemAudio: "include"` and `windowAudio: "window"` only when audio is included.
  - `videoPublishOptions(o: { codec: ShareCodec; encoding: {maxFramerate; maxBitrate} }): TrackPublishOptions` — `source: ScreenShare`, `videoCodec`, `simulcast: false`, `screenShareEncoding: encoding`, `backupCodec` not set (default on).
  - `audioPublishOptions(): TrackPublishOptions` — `source: ScreenShareAudio` + the raw audio publish values.
  - `audioMissing(includeAudio: boolean, stream: MediaStream): boolean`.
  - `class ShareLog { add(line: string): void; lines(): string[] }` — keeps the last 200 lines, each prefixed `HH:MM:SS.mmm`. Lines written by Task 4: `share request fps=… codec=… hint=… audio=…`, `captured WxH@fps surface=<displaySurface>`, `audio getSettings channelCount=… restrictOwnAudio=…`, `published video sid=… codec=…`, `published audio sid=…`, `stopped reason=…`, and the watchdog's lines (Task 5).
  - `ShareDialog` props: `{ share: ShareSettings; prefs: SharePrefs; codec: ShareCodec; onCodec(c): void; onStart(o: { fps; contentHint; includeAudio }): void; onClose(): void }`. Fields: Fps (segmented 30 / 60, disabled option shows its reason as text, not only a tooltip), Conteúdo ("Texto e detalhes" / "Movimento"), Codec (labels from `codecOptions`; changing it calls `onCodec`, which saves the setting), "Incluir áudio" checkbox → shows the audio hint; the full-screen warning is always visible under the audio box. Buttons "Escolher o que compartilhar" (primary) / "Cancelar". Escape layer and focus like `SettingsDialog`.
  - `ShareSettings` section (Configurações → "Compartilhamento"): the same codec control (same `codecOptions` labels) with a one-line explanation: "AV1 tem imagem melhor com menos banda. Use H.264 se o compartilhamento travar ou pesar no seu PC."
- [ ] **Step 1: Failing tests** (`capture.test.ts`, `log.test.ts`): `no_audio_requests_no_audio_and_no_window_audio`; `audio_requests_raw_stereo_and_window_audio` (every key/value of the constraint list); `video_capped_at_max_height_and_fps`; `video_publish_uses_codec_and_encoding_without_simulcast`; `audio_publish_is_raw_stereo` (preset, `forceStereo`, `dtx: false`, `red: false`); `audio_missing_only_when_requested`; `log_keeps_last_200`.
- [ ] **Step 2:** `npm run check` → FAIL; paste RED lines.
- [ ] **Step 3:** Implement builders and log; then the two UI components. The dialog is wired to the dock in Task 4; until then only the settings section is visible.
- [ ] **Step 4:** `npm run check`, `npm run build` → PASS. 🤖 Visual check of the Compartilhamento section (harness client B, test stack, `cdp.mjs screenshot`) against the prototype's share dialog look (`spikes/ui-prototype/index.html`, reference only); screenshot path in the report.
- [ ] **Step 5: Commit:** `feat(app): share dialog, capture options and share log`

### Task 4: `ShareSession`, Call integration and the dock

**Files:** Create `share/session.ts` (+ test); modify `voice/room.ts`, `ui/Stage.tsx`, `ui/Shell.tsx`, `ui/shell-model.ts` (+ test), `copy.ts`, `ui/shell.css`

**Interfaces:**
- Consumes: Tasks 2–3; `Call` (3a).
- Produces:
  - `type ShareState = { status: "idle" | "picking" | "live"; codec: ShareCodec | null; audio: boolean }`.
  - `class ShareSession` with injected deps for testing: `{ getDisplayMedia(o): Promise<MediaStream>; publish(track, opts): Promise<Pub>; unpublish(pub): Promise<void>; log: ShareLog }`. Methods: `start(o: { fps; contentHint; includeAudio; codec; encoding; maxHeight }): Promise<"live" | "cancelled" | "audio-missing">`; `stop(reason: string): Promise<void>`; `republish(codec: ShareCodec): Promise<void>` (unpublish video **without** stopping the capture, publish the same `MediaStreamTrack` with the other codec; used by Task 5); `onChange(fn)`; `videoSender(): RTCRtpSender | null`; `previewTrack(): MediaStreamTrack | null` (the local capture track itself, for the self-preview in Task 7 — no encode/decode, only drawing).
  - Behaviour: picker cancelled (`NotAllowedError`) → `"cancelled"`, nothing logged as error. A `start` superseded by `stop`/a newer `start` while the picker is open → when the picker resolves, all its tracks are stopped and nothing is published. Video `ended` (window closed / Windows bar) → `stop("ended")` once, which unpublishes both tracks. `contentHint` set on the video track before publish. `audio-missing` → share continues video-only, the Stage shows `copy.share.audioMissing` with a button "Reiniciar compartilhamento" (stops and reopens the dialog).
  - `Call`: `startShare(o)`, `stopShare()`, `share: ShareState` in `CallView`; leave/switch/drop stops the share before the room goes (one share per person: a new start stops the current one first). `CallView.participants` entries gain `sharing: boolean` (has a `ScreenShare` publication).
  - Dock: "Compartilhar" when idle; while live "Trocar o que estou compartilhando" (stops, then opens the dialog) and "Parar de compartilhar" (Claude's call: the spec lists only "trocar"; without an in-app stop the only way out is Windows' bar). Both pills with the screen icon; the live state uses `--live` plus the icon. My tile shows "compartilhando tela" (existing `copy.shell.sharing`) with the screen icon.
- [ ] **Step 1: Failing tests** (`session.test.ts`, fakes for deps): `start_publishes_video_and_audio`; `cancelled_picker_publishes_nothing`; `stale_picker_result_is_stopped` (stop while picking → resolved tracks stopped, `publish` never called); `track_ended_stops_share_once` (two `ended` events → one unpublish per track); `new_start_stops_current_first`; `republish_keeps_capture_and_swaps_codec` (capture track not stopped; second publish with the other codec); `audio_missing_keeps_video`. In `shell-model.test.ts`: `dock_share_button_reflects_state`.
- [ ] **Step 2:** `npm run check` → FAIL; paste RED lines.
- [ ] **Step 3:** Implement `ShareSession`, then `Call` wiring and the dock/dialog flow in `Shell`/`Stage` (prefs saved on start per Task 2; codec from `effectiveCodec`).
- [ ] **Step 4:** `npm run check`, `npm run build` → PASS.
- [ ] **Step 5 🤖: Smoke (harness, test stack; definitive stack back up at the end):** client A as `e2e-admin`, client B as `e2e-member`, same channel. A shares the target window → B's sidebar shows the screen icon; close the target window → A's dock returns to "Compartilhar" and B's icon goes; share again, click "Trocar…" → dialog again; "Parar de compartilhar" → stopped; leave the call while sharing → `getDisplayMedia` tracks `readyState === "ended"`. Audio-missing: a capture source without audio (the auto-selected window with the fake UI grants no audio when the target plays none — if the flags always grant audio, cover it by the session unit test only and note it). Screenshots of each state in the report.
- [ ] **Step 6: Commit:** `feat(app): share session, one share per person, dock controls`

### Task 5: Encoder stall watchdog

**Files:** Create `share/watchdog.ts` (+ test); modify `share/session.ts`, `copy.ts`

**Interfaces:**
- Consumes: Task 1 answers (thresholds confirmed); `ShareSession.videoSender()`, `republish`, `stop`.
- Produces:
  - `type StallSample = { t: number /* ms */; sourceFrames: number; framesEncoded: number; active: boolean }`.
  - `class StallDetector { push(s: StallSample): "ok" | "stall"; reset(): void }`. Values: sample every **2 s**; window **8 s** (the last 5 samples); **stall** when every sample in the window has `active` true, `sourceFrames` rose by **≥ 15** across the window and `framesEncoded` rose by **0**. History resets when any counter goes down (new sender), on `active` false→true, and after `reset()`; after a reset nothing can fire for one full window (grace after publish/resubscribe). A stall fires once, then needs `reset()`.
  - `nextStallAction(stallsThisShare: number): "switch-codec" | "stop"` — first stall → switch, second → stop.
  - Driver in `ShareSession`: every 2 s `videoSender().getStats()` → `media-source.frames`, `outbound-rtp.framesEncoded`; `active` = `sender.getParameters().encodings.some(e => e.active !== false)` (dynacast sets it false with no subscriber). On switch: `republish(other)`, `reset()`, log `watchdog stall codec=<old> -> <new>`, Stage notice `copy.share.stallSwitched(oldName, newName)` = "O codificador ${old} travou. O compartilhamento continuou com ${new}." On stop: `stop("stall")`, Stage error `copy.share.stallStopped` = "O compartilhamento parou porque o vídeo travou duas vezes. Tente de novo ou troque o codec em Configurações → Compartilhamento." The user's codec setting is **not** changed. Only the primary sender is watched (the backup-codec sender, used only by viewers that can't decode AV1, is not; all our clients decode AV1).
- [ ] **Step 1: Failing tests:** `encoder_flat_with_source_moving_is_stall`; `still_source_never_stalls` (both flat); `no_subscriber_never_stalls` (`active` false, source moving, encoded flat); `slow_source_below_threshold_is_not_stall` (source +14 in 8 s); `grace_after_reset` (stall-shaped samples right after `reset()` → ok until a full window); `counter_drop_resets_history`; `fires_once_until_reset`; `second_stall_stops` (`nextStallAction(0)` switch, `(1)` stop); session: `stall_republishes_with_other_codec_then_stops`.
- [ ] **Step 2:** `npm run check` → FAIL; paste RED lines.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Commit:** `feat(app): encoder stall watchdog with codec fallback`

### Task 6: Watching model, explicit subscriptions, minimize/hide, share-audio volume

**Files:** Create `share/watching.ts` (+ test), `lib/window-visibility.ts`; modify `voice/room.ts`, `settings/volumes.ts` (+ test), `voice/call-state.ts` (+ test, if `effectiveVolume` changes), `src-tauri/capabilities/default.json` (only if a permission is missing)

**Interfaces:**
- Consumes: Task 4 `CallView.participants[].sharing`.
- Produces:
  - Pure, keyed by **user id** (never track sid): `type Watch = { watched: number[] /* order of clicks */; focused: number | null; detached: number | null }`; `watch(w, id)`, `unwatch(w, id)` (focus moves to the first remaining; detached cleared if it was that id), `focus(w, id)`, `detach(w, id | null)`, `prune(w, sharingIds: Set<number>)` (drops people no longer sharing — but a person whose share **republished** is still sharing, so they stay).
  - `desiredSubscriptions(w: Watch, hidden: boolean): Map<number, { video: boolean; audio: boolean }>` — watched → audio true; video true unless `hidden && id !== w.detached`.
  - `Call`: `room.connect(url, token, { autoSubscribe: false })`; microphone publications are subscribed explicitly (existing participants after connect, and on `TrackPublished`); `ScreenShare` / `ScreenShareAudio` publications follow `desiredSubscriptions` via `RemoteTrackPublication.setSubscribed`, re-applied on `TrackPublished`, `TrackUnpublished`, watch changes and visibility changes. `watch(id)`, `unwatch(id)`, `focus(id)`, `detach(id | null)`, `setShareVolume(id, pct)`; `CallView.watch: Watch` and `CallView.shareTracks: Map<number, RemoteVideoTrack>` (subscribed share video per person). Leaving/switching resets `Watch`.
  - `watchWindowHidden(cb: (hidden: boolean) => void): () => void` in `lib/window-visibility.ts`: Tauri `getCurrentWindow()` `onResized` + `onFocusChanged` → `isMinimized() || !isVisible()`, de-duplicated; outside Tauri (`npm run dev` in Edge) it never calls back. If `isMinimized`/`isVisible` need a capability, add `core:window:allow-is-minimized` / `core:window:allow-is-visible`.
  - Share-audio volume: `getShareVolume(storage, id)` / `setShareVolume(storage, id, pct)` under key `share-volumes.v1`, 0–200, default 100; applied with `participant.setVolume(v, Track.Source.ScreenShareAudio)`; deafen silences share audio too (Claude's call: deafen = hear nothing).
- [ ] **Step 1: Failing tests:** `watch_follows_person_across_republish` (unpublish + publish for the same id → still watched and focused); `unwatch_focused_moves_focus`; `prune_drops_who_stopped_sharing`; `hidden_keeps_detached_and_audio` (watched {1,2}, detached 2, hidden → 1 video false/audio true, 2 video true); `restore_resubscribes_watched_only`; `nothing_subscribed_without_watch`; volumes `share_volume_is_separate_from_voice`.
- [ ] **Step 2:** `npm run check` → FAIL; paste RED lines.
- [ ] **Step 3:** Implement; temporary "Assistir" button on the participant tile of a sharing person (final UI in Task 7) is fine.
- [ ] **Step 4:** `npm run check`, `npm run build` → PASS.
- [ ] **Step 5 🤖: Check (harness, test stack; client A = Tauri as e2e-member watching, client B = Edge as e2e-admin sharing):** before clicking "Assistir", e2e-member's console log (`share: subscribe <id> video=… audio=…`, one line per change, kept for Task 9's share log) shows no share subscription; after it, the viewer's `<video>` has `videoWidth > 0` and advancing `getVideoPlaybackQuality().totalVideoFrames`; minimize the Tauri window for 10 s (PowerShell `ShowWindow` on its handle, or Tauri `minimize()` via CDP) → the sharer's `outbound-rtp.framesEncoded` stops (dynacast) and the viewer has no share subscription; restore → frames advance again within ~2 s. Voice (fake mic) stays subscribed throughout (`audio` inbound `packetsReceived` rising).
- [ ] **Step 6: Commit:** `feat(app): opt-in watching, unsubscribe on minimize, share-audio volume`

### Task 7: Share grid with focus and fullscreen

**Files:** Create `ui/ShareGrid.tsx`, `ui/SharePlayer.tsx`; modify `ui/Stage.tsx`, `ui/VolumePopover.tsx`, `ui/shell-model.ts` (+ test), `copy.ts`, `ui/shell.css`

**Interfaces:**
- Consumes: Task 6 `CallView.watch`, `shareTracks`, `Call.watch/unwatch/focus/setShareVolume`.
- Produces (layout per spec "Visual identity": share grid with one focused share and a side rail, participant strip, dock):
  - `shareCards(s: ServerState, call: CallView, meId): { id; name; watched: boolean; focused: boolean; isMe: boolean }[]` (pure) — everyone in the call who is sharing; me included.
  - My card (user, 2026-11-09): "Você está compartilhando" plus a **small self-preview thumbnail** (as in the prototype) — a muted `<video>` with `srcObject = new MediaStream([ShareSession.previewTrack()])`, `object-fit: contain`, about 160 px wide. It shows the local capture directly (no encode/decode; only drawing). The thumbnail's `srcObject` is cleared while the window is hidden (Task 6 signal) and restored after.
  - Unwatched share: card with the screen icon, "ao vivo" mark in `--live`, name and **"Assistir"**. Watched: `SharePlayer` (a `<video>` with `track.attach()`, `object-fit: contain`, letterboxed on `--bg`, follows frame-size changes); the focused one large, the others in the side rail (click → `focus`). With no watched share the Stage looks like 3a plus the cards.
  - On-video controls (pills, shown on hover/focus, keyboard reachable): "Som da tela" volume slider 0–200 % (only when the person publishes share audio), "Tela cheia" (`element.requestFullscreen()` on the player; Esc exits), "Destacar" (Task 8), "Estatísticas" (Task 9), "Parar de assistir".
  - `VolumePopover`: a second slider "Som da tela" (0–200 %, marks 0 / 100 / 200) under "Voz" when that person is sharing with audio; same note text.
  - Participant tiles move to a compact strip under the grid while any share is watched.
- [ ] **Step 1: Failing tests:** `share_cards_list_sharers_with_watch_state` (me card has `isMe`, unknown/disabled users skipped like tiles); `focused_card_first`.
- [ ] **Step 2:** `npm run check` → FAIL; paste RED lines.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run check`, `npm run build` → PASS. 🤖 Visual check (harness, test stack; both clients share — A the target window, B the target at another size — so each side has a card to watch): screenshots of: my card with the thumbnail; one card unwatched; one watched focused; two watched (focus + rail; B also watches a second share by opening the target twice if needed); fullscreen (`click` on "Tela cheia", then `document.fullscreenElement` set); a portrait target window (resize it to 600×1000) letterboxed; share-audio slider moves `participant.getVolume(ScreenShareAudio)`. Compare with the prototype for layout/tokens; screenshot paths in the report.
- [ ] **Step 5: Commit:** `feat(app): share grid with focus, fullscreen and share-audio volume`

### Task 8: "Destacar" (Document Picture-in-Picture)

**Files:** Modify `ui/SharePlayer.tsx`, `ui/ShareGrid.tsx`, `share/dom-extras.d.ts`, `copy.ts`, `ui/shell.css`

**Interfaces:**
- Consumes: Task 6 `Call.detach`, Task 7 player.
- Produces: "Destacar" (needs the click: call `documentPictureInPicture.requestWindow({ width: 960, height: 540 })` directly in the click handler) → copies the app's stylesheets into the PiP document, renders a player for that person there (same `RemoteVideoTrack`, `attach()` in the PiP document; no second connection) with the name and "Voltar para o app" (closes the PiP). In the main window that share shows "Destacado" with "Trazer de volta". `pagehide` on the PiP window → `detach(null)`. Detaching another share replaces the first: close the current PiP window first, then request the new one (do not rely on Chromium's implicit replace). PiP "0×0 at open" (spike) → size the player from the first `resize`. The person stops sharing / you leave → the PiP window closes. API missing → the button is not shown.
- [ ] **Step 1:** Implement; `npm run check`, `npm run build` → PASS.
- [ ] **Step 2 🤖: Check (harness, test stack, client A = Tauri):** `click` "Destacar" (real gesture via CDP) → a PiP target appears (`cdp.mjs --target`), its `<video>` frames advance; minimize the main window → PiP frames keep advancing while the grid share is unsubscribed; destacar a second share → the first returns to the grid and only one PiP exists; close the PiP (`window.close()` in its target) → back in the grid; sharer stops → PiP closes. Record the replace behavior in the results file. "On top of a game" is 👤 in M1.
- [ ] **Step 3: Commit:** `feat(app): detach a share to Document PiP`

### Task 9: Diagnostics panel with "copiar estatísticas"

**Files:** Create `share/stats.ts` (+ test), `ui/DiagnosticsPanel.tsx`; modify `ui/SharePlayer.tsx`, `ui/Stage.tsx` (sharer entry: "Estatísticas" next to the dock's share pills), `voice/room.ts` (accessors for the share receivers/senders), `copy.ts`, `ui/shell.css`

**Interfaces:**
- Consumes: `ShareLog` (Task 3), `ShareSession.videoSender()`, the watched share's `RTCRtpReceiver` (video and audio).
- Produces:
  - `formatShareStats(role: "sharer" | "viewer", report: RTCStatsReport, prev: RTCStatsReport | null, log: string[]): string` — one `key=value` line per field, fields exactly as plan 1 results "Diagnostics panel fields": common `role`, `fps`, `freezeCount`, `qualityLimitationReason`, `encoderImplementation`, `powerEfficientEncoder`, `codec` (+ `sdpFmtpLine`), `bitrateKbps` (from the delta to `prev`); sharer `framesEncoded`, `keyFramesEncoded`, `framesSent`, `packetsSent`, `frameWidth`, `frameHeight`, `pliCount`, `firCount`, `nackCount`, `qualityLimitationResolutionChanges`, `qualityLimitationDurations`, `remote.packetsLost`, `remote.fractionLost`, `remote.roundTripTime`, plus `media-source.frames`/`framesPerSecond`; viewer `framesReceived`, `framesDecoded`, `keyFramesDecoded`, `framesDropped`, `packetsReceived`, `packetsLost`, `jitter`, `totalFreezesDuration`, `decoderImplementation`, `frameWidth`, `frameHeight`, `pliCount`, `firCount`; share audio (viewer) `audio.packetsLost`, `audio.concealedSamples`. Missing fields print `-`. Header line: app version, `navigator.userAgent`, ISO time, person name. Log lines appended at the end.
  - Panel: a dialog that refreshes every 2 s, shows the text in a monospace block and a **"copiar estatísticas"** button (`navigator.clipboard.writeText`; feedback "Copiado").
- [ ] **Step 1: Failing tests** with hand-built `RTCStatsReport`-like maps: `sharer_lines_include_encoder_and_remote`; `viewer_lines_include_decoder_and_audio_loss`; `bitrate_from_delta`; `missing_fields_print_dash`; `log_lines_appended`.
- [ ] **Step 2:** `npm run check` → FAIL; paste RED lines.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run check`, `npm run build` → PASS; 🤖 harness: open the panel on both sides, `click` "copiar estatísticas", read it back with `navigator.clipboard.readText()` and paste both texts into the report (every field present or `-`).
- [ ] **Step 5: Commit:** `feat(app): share diagnostics panel with copy`

### M1: User solo session (👤, ~15 min, one PC; after Task 9)

Only what needs eyes and ears. The agent prepares everything first (🤖): test stack up, debug build installed/launched as client A (e2e-admin) and Edge client B (e2e-member) in the same channel, B watching A; afterwards the agent puts the definitive stack back.

- [ ] **Step 1 👤 Window-audio isolation:** A shares a window that plays sound (YouTube in a browser window), "Incluir áudio" on and the picker's audio option on; while sharing, play a sound in another app (e.g. a Windows notification or another tab). On B (headphones): only the shared window's sound is heard. Then a full-screen share: the warning shows and B hears the whole PC.
- [ ] **Step 2 👤 Destacar over a game:** on B, "Destacar" a share, then put a borderless/fullscreen game (or video player) in front: the PiP stays on top and resizes.
- [ ] **Step 3 👤 Image quality:** a game or fast video shared at 60 fps "Movimento" and a text page at 30 fps "Texto e detalhes": sharp text, fluid motion, no pumping (copy the stats on both sides once; the agent files them).
- [ ] **Step 4 👤 (only if Task 1 Step 2 fell back):** the picker clicks the harness could not do.
- [ ] **Step 5 🤖:** record answers and stats in the results file; definitive stack back up.

### Task 10: 3a carry-overs

From `docs/plans/2026-11-08-plan-3a-results.md` "Carry into 3b" (the plan-4 item about closing WS sessions on password change stays in plan 4; faster halo and RNNoise are not in 3b).

**Files:** Modify `voice/room.ts`, `voice/mic.ts`, `voice/input-swap.ts` (+ test), `ui/Shell.tsx`, `ui/shell-model.ts` (+ test), `ui/VoiceSettings.tsx`, `ui/admin-model.ts` (+ test), `copy.ts`

**Interfaces / changes:**
- **Call drop reason:** `CallView.lastDrop: "server-restart" | "channel-deleted" | "reconnect-failed" | "removed" | null` from LiveKit's `DisconnectReason` on an unrequested `Disconnected` (`SERVER_SHUTDOWN` → server-restart, `ROOM_DELETED` → channel-deleted, `PARTICIPANT_REMOVED` → removed, `SIGNAL_CLOSE`/`JOIN_FAILURE`/other → reconnect-failed); the Stage shows the pt-BR text (`copy.stage.drop.*`, e.g. "A chamada caiu porque o servidor reiniciou. Entre de novo no canal.") until the next join. Pure `dropReason(reason: DisconnectReason | undefined)` in `call-state.ts`.
- **Mic recovery race:** the `ended`→reopen recovery goes through the same serializer as `setInput` (`input-swap.ts`), so a recovery and a user swap never overlap; a user switch A→B that lands while an `ended` of A is being handled ends on B (the recovery is dropped if a newer swap is queued); at most one recovery per 5 s per device. The settings preview mic handles `ended` (shows the "device gone" notice and falls back to default).
- **Copy:** `muteFailed` says the deafen was cancelled too when it was a deafen ("Não deu para silenciar o microfone, então o áudio também voltou."); invite expiry rounds to whole days only from 72 h (48–71 h → "2 dias e N h"; check the existing helper in `admin-model.ts`).
- [ ] **Step 1: Failing tests:** `drop_reason_maps_livekit_reasons`; `recovery_and_swap_are_serialized` (integrated swapper + recovery with fakes: ended during A→B → final device B, one capture open); `recovery_rate_limited`; `mute_failed_copy_mentions_deafen`; `invite_expiry_48_to_71_hours`.
- [ ] **Step 2:** `npm run check` → FAIL; paste RED lines.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run check`, `npm run build` → PASS.
- [ ] **Step 5: Commit:** `fix(app): call drop reason, mic recovery serialization, copy fixes`

### Task 11: End-to-end checks (🤖) and M2 — session with cri (👤, mandatory measurement)

**Files:** Create `app/scripts/measure-call-load.ps1`; modify `docs/plans/2026-11-09-plan-3b-results.md`, `app/README.md` if steps changed

- [ ] **Step 1:** `measure-call-load.ps1 -Seconds 60`: every 2 s, for the app process + all `msedgewebview2.exe` descendants, `Win32_PerfFormattedData_PerfProc_Process` `PercentProcessorTime` (summed, divided by the logical core count → % of the whole CPU) and `WorkingSetPrivate`; prints min/median/max of both. Rewritten from the 3a idle-RAM script's method (same CIM classes; English counter paths are not used).
- [ ] **Step 2 🤖:** Build the release app (`npm run tauri build`), record installer size and SHA-256.
- [ ] **Step 3 🤖: End-to-end run (harness on the release exe as client A + Edge client B, test stack; definitive stack back up at the end):**
  - Ceiling: temporary `backend/config.e2e-cap30.local.toml` (copy of the e2e config with `max_fps = 30`), restart the test stack with it → 60 disabled with "o servidor permite até 30 fps"; a remembered 60 opens as 30; delete the temp config, restart with the normal e2e config → 60 enabled again.
  - Codec: change it in the dialog → Configurações → Compartilhamento shows it; the "(padrão)" label follows the server codec (temp config with `codec = "h264"`, same procedure).
  - Share flows: window close ends the share; "Trocar…"; "Parar de compartilhar"; leave while sharing → capture tracks ended; switch channel while the dialog is open → nothing published.
  - Watching: watch/unwatch, focus, fullscreen, destacar, minimize rule, share-audio volume 0/100/200 % (`getVolume`), self-preview thumbnail present.
  - Watchdog: a real encoder stall cannot be forced on demand, so it is covered by the Task 5 unit tests; here only check that a 2-minute watched share (animated target) and a 2-minute still target produce **no** watchdog line in the share log (no false positives on the real stack).
  - Diagnostics copied from both sides; release-build idle RAM still < 150 MB (`app/scripts/measure-idle-ram.ps1`, logged in, not in a call).
- [ ] **Step 4 👤 M2 — session with cri (definitive database, release installer on both PCs; agent prepares the stack and the installer first):** the user and cri share at the same time (one screen each, **AV1, 1080p**, the dialog's default content hint), **each watching the other's share** (both watched). On **each** PC: `measure-call-load.ps1 -Seconds 60` → CPU % and private RAM (min/median/max); "copiar estatísticas" for the watched share (viewer: `decoderImplementation`, fps, `framesDropped`, `totalFreezesDuration`) and for the own share (`encoderImplementation`, `qualityLimitationReason`). cri only runs the script and clicks "copiar" once; the user sends the outputs to the agent. Record that the spec's three-PC scenario (two sharers + one viewer of both) is **pending until a third person joins** (user, 2026-11-09).
- [ ] **Step 5 👤 Observe in real use** (plan 1 "Observe in real use", only what comes up naturally during M2 or later use; no extra session): game share CPU cost and `qualityLimitationReason`; detail × motion impression; raw share audio across two PCs; any watchdog switch (log line).
- [ ] **Step 6 🤖:** Fill the results file with every check (✅/⚠️/❌), raw numbers, and anything to carry into 3c. Run all checks: app `npm run check` + `npm run build`; backend `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (unchanged backend, must still pass). Confirm `app/src/dev/` is gone and the definitive stack is running.
- [ ] **Step 7: Commit:** `docs(plan-3b): results and share load measurement`

### Task 12: "Destacar" becomes video Picture-in-Picture (added 2026-11-09 after M1)

M1 found that Document PiP opens as a normal window in the product (not on top); the user chose the
browser's native **video PiP** instead (spec "Screen share", "Destacar", amended 2026-11-09). This
replaces Task 8's Document PiP and the M1 fixes `e7afaa8` (Tauri `Create` window) and `34a1931`
(portal kept while cards are empty), which stop applying.

**Files:** Modify `ui/ShareGrid.tsx`, `ui/SharePlayer.tsx`, `ui/shell-model.ts` (+ test), `share/dom-extras.d.ts`, `copy.ts`, `ui/shell.css`, `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: Task 6 `Call.detach` / `detachedId` (unchanged: the detached share stays subscribed while minimized/hidden), Task 7 player, `pipPhase` / `PIP_GRACE_MS`.
- Produces: "Destacar" (needs the click: call `video.requestPictureInPicture()` on that player's own `<video>` directly in the click handler) → the browser's PiP window shows that share; in the grid the card shows "Destacado" with "Trazer de volta" (`document.exitPictureInPicture()`). The detached player's `<video>` element **stays mounted** (same element, not re-created) while detached — including the grace phase of a sharer republish — so the PiP is not closed by a re-render; the card overlays "Destacado" on it. `leavepictureinpicture` on that element → `detach(null)`, unless another share has already become the detached one (detaching a second share replaces the first: Chromium's implicit replace is fine for video PiP; the old element's leave event must not clear the new id). The person stops sharing / you leave / unwatch → exit PiP (grace rule unchanged: share gone → wait `PIP_GRACE_MS`, then exit unless it came back). `document.pictureInPictureEnabled` false → the button is not shown. Remove the Document PiP code entirely (`usePip`, `copyStyles`, the portal, `pip-doc` CSS, `documentPictureInPicture` declarations, the in-PiP "Voltar para o app" copy if unused).
- `lib.rs`: no app window is ever opened by the page any more → `on_new_window` returns `Deny` for every URL (keep the handler: without it WebView2 opens its default popup). Remove the `about:blank` allow and the `pip-` label code; keep a unit test that a URL (e.g. `about:blank`, `https://example.com/`) is denied by the decision fn.
- [ ] **Step 1:** Implement; tests for any `shell-model` / pure logic changed (`pipPhase` keeps its tests). `npm run check`, `npm run build`; in `app/src-tauri`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` → PASS.
- [ ] **Step 2 🤖: Check (harness, test stack, client A = release exe, `-RealMedia` not needed):** CDP `click` on "Destacar" → `document.pictureInPictureElement` is that share's `<video>` and its frames advance; minimize the main window → frames keep advancing; destacar a second share → `pictureInPictureElement` is the second, the first card is back to normal; `document.exitPictureInPicture()` → card back to normal, `detachedId` null; sharer stops → PiP exits; `window.open('https://example.com/')` → no new window/target. Record in the results file (Task 8 section, "replaced by Task 12").
- [ ] **Step 3 👤 (M1 test 2, redo):** PiP stays on top of a borderless game, resizes smoothly, the browser's "back to tab" / close return the share to the grid.
- [ ] **Step 4: Commit:** `feat(app): detach a share to video picture-in-picture`

---

## Not in this plan

- Mid-share fps switch (out of v1); hardware encoding.
- The spec's three-PC mandatory scenario (two sharers + one viewer of both): pending until a third person joins (user, 2026-11-09); M2 measures the two-PC version.
- Watching the backup-codec sender in the watchdog (all clients decode AV1).
- WASAPI process loopback (only if `windowAudio: 'window'` fails in real use — new dependency, ask first).
- RNNoise, push-to-talk, tray (3c; `hide` from the tray already unsubscribes via Task 6).
- Faster speaking halo from audio level (improvement, not scheduled).
- Closing other WS sessions on password change / `--reset-password` (before plan 4).
- Installer distribution / updater (plan 5).
