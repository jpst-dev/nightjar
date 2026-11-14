# Mic Settings Link — Results

Plan: `docs/plans/2026-11-14-plan-mic-settings-link.md`. Spec: `docs/superpowers/specs/2026-11-14-mic-settings-link-design.md`.
Branch `feature/mic-settings-link` (main merged in first: fast-forward to `027a78e`). Tasks 1–5 done; Tasks 6–8 not run here.

## What changed

- `app/src-tauri/src/open_url.rs`: new `#[tauri::command] open_mic_settings()` (no argument) that opens only the constant
  `MIC_SETTINGS_URI = "ms-settings:privacy-microphone"`; dry run on `NIGHTJAR_MIC_SETTINGS_DRY_RUN=1` logs
  `open_mic_settings (dry run): ms-settings:privacy-microphone` and opens nothing. The `ShellExecuteW` block moved
  unchanged into a private `shell_open(target)`; `open_url` is `check_url` → its dry run → `shell_open(&url)`.
  `check_url` still refuses `ms-settings:`. Registered in `lib.rs` (`generate_handler!`).
- `app/src/lib/mic-settings.ts`: `openMicSettings()` — outside Tauri logs `mic settings: not in Tauri, nothing opened`;
  inside, `invoke("open_mic_settings")` with no arguments; a failure logs `mic settings: open failed`, never throws.
- `app/src/copy.ts`: `shell.openMicSettings = "Abrir configurações do Windows"`.
- `app/src/ui/MicSettingsButton.tsx`: plain `<button type="button" class="btn">`.
- `app/src/ui/listen-only.ts`: `noticeOffersMicSettings(n)` — true only for `lo.blocked`, `lo.still.blocked`,
  `lo.locked.blocked`. `app/src/ui/shell-model.ts`: `meterProblem(...)`.
- Wiring: `Stage.tsx` passes the button as the notice `Banner`'s `action` for the blocked texts only; `VoiceSettings.tsx`
  computes `problem = meterProblem(...)` (same `meterNote` results as before) and shows the button right under the meter
  hint only when `problem === "blocked"` (not repeated under "Testar microfone"). No CSS change.
- Harness: `share-clients.ps1` sets `NIGHTJAR_MIC_SETTINGS_DRY_RUN=1`; `update-check.ps1` hint says "the four".

No deviation from the plan.

## RED lines (before implementing)

Task 1, `cargo test open_url`:

```
error[E0425]: cannot find value `MIC_SETTINGS_URI` in this scope
error[E0425]: cannot find value `MIC_SETTINGS_DRY_RUN_ENV` in this scope
error[E0425]: cannot find value `MIC_SETTINGS_URI` in this scope
error: could not compile `patio` (lib test) due to 3 previous errors
```

Task 2, `npx vitest run src/lib/mic-settings.test.ts`:

```
 FAIL  src/lib/mic-settings.test.ts [ src/lib/mic-settings.test.ts ]
Error: Cannot find module '/src/lib/mic-settings' imported from .../app/src/lib/mic-settings.test.ts
```

Task 3, `npx vitest run src/ui/listen-only.test.ts src/ui/shell-model.test.ts src/ui/MicSettingsButton.test.tsx`:

```
 ❯ src/ui/listen-only.test.ts (21 tests | 1 failed) 12ms
 ❯ src/ui/shell-model.test.ts (117 tests | 2 failed) 26ms
 FAIL  src/ui/MicSettingsButton.test.tsx [ src/ui/MicSettingsButton.test.tsx ]
Error: Cannot find module '/src/ui/MicSettingsButton' imported from .../app/src/ui/MicSettingsButton.test.tsx
 FAIL  src/ui/listen-only.test.ts > noticeOffersMicSettings > mic_settings_action_only_on_the_blocked_texts
TypeError: noticeOffersMicSettings is not a function
 FAIL  src/ui/shell-model.test.ts > meterProblem > meter_problem_per_state
TypeError: meterProblem is not a function
```

GREEN after each: `cargo test open_url` → `test result: ok. 12 passed`; mic-settings → `Tests  3 passed (3)`;
Task 3 → `Tests  140 passed (140)`.

## Checks (Task 5)

- `npm run check` (app): `Test Files  115 passed (115)`, `Tests  1776 passed (1776)`, exit 0.
- `npm run build` (app): `✓ built in 332ms`, exit 0 (only the usual chunk-size notice).
- `cargo fmt --check`: exit 0.
- `cargo clippy --all-targets -- -D warnings`: `Finished dev profile`, exit 0.
- `cargo test`: `test result: ok. 128 passed; 0 failed`, exit 0.
- `git diff main --stat -- app/src-tauri/Cargo.toml app/src-tauri/Cargo.lock app/package.json app/package-lock.json app/src-tauri/capabilities`:
  empty (no dependency, feature or capability change).

All Rust checks ran with `CARGO_TARGET_DIR` = the main checkout's `app\src-tauri\target`; no `os error 4551`. The app was
never run and Windows Settings was never opened.

## Left

- QA (Task 6, headless on vite, test stack): the blocked notice with the button (text, `tabIndex` 0, `type` button, click
  logs `mic settings: not in Tauri, nothing opened`), "Ainda sem microfone" still with it, no button for missing/failed,
  "Voz e áudio" in and out of a call, and the 960x600 wrap.
- Review (Task 7, Step 1) on `git diff main...HEAD` with the plan's Review Focus.
- User (Task 8): test build, mic access off in Windows, check which notice shows, click the button, turn access back on.
- Suggested CLAUDE.md line after the merge: "`open_mic_settings` opens only the constant `ms-settings:privacy-microphone`;
  agent checks set `NIGHTJAR_MIC_SETTINGS_DRY_RUN=1`".

## QA visual (2026-11-14)
Headless only: `ui-shots.ps1 -Start` from this worktree (vite + Edge), driven with `cdp.mjs`, test stack (`config.e2e.local.toml`),
account `e2e-member`. Blocked/missing mic simulated by overriding `navigator.mediaDevices.getUserMedia` (audio) to reject with a
`DOMException` named `NotAllowedError` / `NotFoundError` before joining "E2E voice". The Tauri command was not reachable here.
- Blocked notice, 1280x800: pass. "Você entrou só para ouvir: o acesso ao microfone está bloqueado..." with "Abrir configurações do
  Windows" in `.banner-action` to the right of the text, `class="btn"`, `type=button`, `tabIndex` 0, accessible name = its text.
- Tab order: pass. Stage head (Pessoas, Chat da sala) → the button → the perch → the dock's mic button.
- Click: pass. Logs only `mic settings: not in Tauri, nothing opened` (info); nothing else.
- "Ainda sem microfone" (click the mic again, still blocked): pass, the button stays.
- Voz e áudio while blocked (in a call): pass. The button sits right under the meter hint "O acesso ao microfone está
  bloqueado..."; not repeated under "Testar microfone".
- Missing mic (`NotFoundError`): pass. Notice "nenhum microfone encontrado..." with no button; Voz e áudio "Nenhum microfone
  encontrado..." with no button.
- 960x600: pass. The button wraps under the text, right-aligned, one line (no wrap inside it), no overflow.
- Server mic lock: not checked (no time to set one with an admin over the test API).
- No problems found. Screenshots (agent scratchpad, not in the repo): `qa-01-blocked-1280.png`, `qa-02-still-blocked-1280.png`,
  `qa-03-settings-blocked-1280.png`, `qa-04-missing-1280.png`, `qa-05-blocked-960.png`.
- Harness: the first `-Start` failed its size check (1280x847, the known Edge bar race); the second start passed.
