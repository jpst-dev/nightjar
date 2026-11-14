# Mic Settings Link Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: Approved (orquestrador, provisional, 2026-11-14).

**Goal:** When the mic is blocked, the listen-only notice and "Voz e áudio" offer an "Abrir configurações do Windows" button that opens `ms-settings:privacy-microphone` through a fixed-target Rust command.

**Architecture:** A new no-argument Tauri command `open_mic_settings` in `app/src-tauri/src/open_url.rs` opens the constant `MIC_SETTINGS_URI` through the same `ShellExecuteW` call as `open_url` (moved into a private `shell_open`), with its own dry run. The page calls it from `lib/mic-settings.ts`; one `MicSettingsButton` is placed in the stage notice's `Banner` action (blocked texts only) and under the meter in "Voz e áudio" (blocked cause only).

**Tech Stack:** Rust (Tauri 2, `windows-sys =0.61.2` with the already-enabled `Win32_UI_Shell`), React + TypeScript (vitest). No backend.

**Spec:** `docs/superpowers/specs/2026-11-14-mic-settings-link-design.md`. Read it before any task; the pt-BR text and the log lines there are exact.

**Branch / worktree:** `feature/mic-settings-link` in `C:\Users\João Teixeira\Documents\www\discord-clone\.claude\worktrees\mic-settings-link` (`$wt` below).

## Global Constraints

- UI text in pt-BR, exactly as in the spec, in `app/src/copy.ts`; code, identifiers, logs and commits in English. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (use `git commit -F <tempfile>`).
- No new dependency, no new crate feature, no capability change, no backend change, no change to the existing notice or meter texts. Class-based CSS in `ui/shell.css` only if a rule is really missing.
- `open_url` keeps accepting only `http`/`https`; no string from the page reaches `open_mic_settings`.
- **Agents never open the Windows Settings window.** Rust behaviour is covered by unit tests and the dry run (`NIGHTJAR_MIC_SETTINGS_DRY_RUN=1`); page checks run headless on vite (`app/scripts/ui-shots.ps1`), where the click only logs. No windowed Tauri run (it can take the focus) without the user's ok in chat; no input injection.
- Rust checks: `CARGO_TARGET_DIR` set to the main checkout's target (Windows App Control blocks build scripts in a fresh worktree cache):
  `$env:CARGO_TARGET_DIR = 'C:\Users\João Teixeira\Documents\www\discord-clone\app\src-tauri\target'`.
- Agent checks only on the test stack (`backend/config.e2e.local.toml`, `data/e2e`), test accounts only; leave the definitive stack running at the end (`deploy/start-local.ps1` default config); never touch `tailscale serve`.
- Commit on the branch freely; merge needs the user's (or the manager's) ok.

## Review Focus

1. **The target is fixed.** `open_mic_settings` takes no argument and passes only `MIC_SETTINGS_URI`; `check_url` still refuses `ms-settings:`. → Task 1: `mic_settings_target_is_fixed`, `open_mic_settings_takes_no_argument`, `open_url_still_refuses_ms_settings`.
2. **No real open from a check.** The dry run is on only for `1` and returns before `shell_open`. → Task 1: `mic_settings_dry_run_reads_its_env_var`; Task 4 harness line.
3. **The button shows only for "blocked".** → Task 3: `mic_settings_action_only_on_the_blocked_texts`, `meter_problem_per_state`; Task 6 Steps 3–5.
4. **`open_url` unchanged in behaviour** after the `shell_open` move. → existing `open_url.rs` tests stay green.

---

### Task 1: Rust — `open_mic_settings` with a fixed target

**Files:**
- Modify: `app/src-tauri/src/open_url.rs`, `app/src-tauri/src/lib.rs` (`generate_handler!`)

**Interfaces:**
- Produces:
  - `const MIC_SETTINGS_URI: &str = "ms-settings:privacy-microphone";`
  - `const MIC_SETTINGS_DRY_RUN_ENV: &str = "NIGHTJAR_MIC_SETTINGS_DRY_RUN";`
  - `fn shell_open(target: &str) -> Result<(), String>` — the current `ShellExecuteW` block of `open_url`, unchanged (verb `open`, `SW_SHOWNORMAL`, `Err(format!("ShellExecuteW failed ({code})"))` for a result of 32 or less).
  - `#[tauri::command] pub fn open_mic_settings() -> Result<(), String>` — if `dry_run(std::env::var(MIC_SETTINGS_DRY_RUN_ENV).ok().as_deref())`: `let _ = writeln!(std::io::stderr(), "open_mic_settings (dry run): {MIC_SETTINGS_URI}");` and `Ok(())`; else `shell_open(MIC_SETTINGS_URI)`.
  - `open_url` becomes: `check_url` → its dry run (unchanged) → `shell_open(&url)`.

- [ ] **Step 1: Write the failing tests** in `open_url.rs`'s `mod tests`:
  - `mic_settings_target_is_fixed` — `assert_eq!(MIC_SETTINGS_URI, "ms-settings:privacy-microphone");`
  - `mic_settings_dry_run_reads_its_env_var` — `assert_eq!(MIC_SETTINGS_DRY_RUN_ENV, "NIGHTJAR_MIC_SETTINGS_DRY_RUN");`
  - `open_url_still_refuses_ms_settings` — `assert!(check_url(MIC_SETTINGS_URI).is_err());` and `assert!(check_url("MS-SETTINGS:privacy-microphone").is_err());`
  - `open_mic_settings_takes_no_argument` — source guard on the non-test part of the file:
    ```rust
    let src = include_str!("open_url.rs");
    let code = &src[..src.find(concat!("#[cfg", "(test)]")).unwrap()];
    assert!(code.contains("pub fn open_mic_settings() -> Result<(), String>"));
    // Exactly two callers: open_url with a checked URL, open_mic_settings with the constant.
    assert_eq!(code.matches("shell_open(").count(), 3); // the definition + two calls
    assert!(code.contains("shell_open(&url)"));
    assert!(code.contains("shell_open(MIC_SETTINGS_URI)"));
    ```
  - `lib_registers_open_mic_settings` — `assert!(include_str!("lib.rs").contains("open_url::open_mic_settings"));`
- [ ] **Step 2: Run, expect FAIL** (not defined) — from `$wt\app\src-tauri`, with `CARGO_TARGET_DIR` set: `cargo test open_url`.
- [ ] **Step 3: Implement** the interfaces above; add `open_url::open_mic_settings,` after `open_url::open_url,` in `lib.rs`. Update the module doc comment: it also opens the fixed Windows microphone privacy page. Doc comment on `MIC_SETTINGS_DRY_RUN_ENV` like `DRY_RUN_ENV`'s (harness only).
- [ ] **Step 4: Run, expect PASS** — `cargo test open_url` (all old and new tests), then `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check`.
- [ ] **Step 5: Commit** — `feat(app): open_mic_settings command with a fixed ms-settings target`.

### Task 2: Page bridge — `openMicSettings`

**Files:**
- Create: `app/src/lib/mic-settings.ts`, `app/src/lib/mic-settings.test.ts`

**Interfaces:**
- Produces: `export async function openMicSettings(): Promise<void>` — `!isTauri()` → `console.info("mic settings: not in Tauri, nothing opened")`, return; else `await invoke("open_mic_settings")` (no second argument) in a `try`, `catch` → `console.warn("mic settings: open failed", e)`. Header comment in the style of `chat/open-url.ts`.

- [ ] **Step 1: Write the failing tests** — mock `@tauri-apps/api/core` as `lib/notify.test.ts` does (`let tauri`, `invoke = vi.fn()`):
  - `invokes_the_fixed_command_without_arguments` — `await openMicSettings()`; `expect(invoke).toHaveBeenCalledTimes(1)`; `expect(invoke.mock.calls[0]).toEqual(["open_mic_settings"])`.
  - `outside_tauri_only_logs` — `tauri = false`; no `invoke` call; `console.info` called with `"mic settings: not in Tauri, nothing opened"`.
  - `a_failed_open_is_logged_not_thrown` — `invoke.mockRejectedValue(new Error("x"))`; `await expect(openMicSettings()).resolves.toBeUndefined()`; `console.warn` called with `"mic settings: open failed"` and the error.
- [ ] **Step 2: Run, expect FAIL** — from `$wt\app`: `npx vitest run src/lib/mic-settings.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** (same command).
- [ ] **Step 5: Commit** — `feat(app): openMicSettings page bridge`.

### Task 3: Text, button and the two "when" helpers

**Files:**
- Modify: `app/src/copy.ts` (`shell.openMicSettings`), `app/src/ui/listen-only.ts` (+ `listen-only.test.ts`), `app/src/ui/shell-model.ts` (+ `shell-model.test.ts`)
- Create: `app/src/ui/MicSettingsButton.tsx`, `app/src/ui/MicSettingsButton.test.tsx`

**Interfaces:**
- Produces:
  - `copy.shell.openMicSettings = "Abrir configurações do Windows"`.
  - `listen-only.ts`: `export function noticeOffersMicSettings(n: string | null): boolean` — true exactly for `lo.blocked`, `lo.still.blocked`, `lo.locked.blocked`.
  - `shell-model.ts`: `export function meterProblem(s: { inCall: boolean; hasMic: boolean; callProblem: MicProblem | null; preview: MicProblem | null }): MicProblem | null` — in a call: `hasMic ? null : callProblem`; out of a call: `preview` (the failed preview's problem, else null).
  - `MicSettingsButton({ onOpen = openMicSettings }: { onOpen?: () => void | Promise<void> })` → `<button type="button" className="btn" onClick={() => void onOpen()}>{copy.shell.openMicSettings}</button>`.

- [ ] **Step 1: Write the failing tests**
  - `listen-only.test.ts`: `mic_settings_action_only_on_the_blocked_texts` — true for the three blocked texts; false for `lo.missing`, `lo.failed`, `lo.lost`, `lo.back`, `lo.backMuted`, `lo.still.missing`, `lo.still.failed`, `lo.locked.missing`, `lo.locked.failed`, `lo.locked.lost`, any other notice string (e.g. `"x"`), and `null`.
  - `shell-model.test.ts`: `meter_problem_per_state` — in a call with a Mic → null (even with `callProblem: "blocked"`); in a call without a Mic → `callProblem` (`"blocked"`, and null while connecting); out of a call → `preview` (`"blocked"`, `"missing"`, null). `open_mic_settings_text_is_the_spec_one` — `copy.shell.openMicSettings === "Abrir configurações do Windows"`.
  - `MicSettingsButton.test.tsx`: `renders_a_plain_tab_reachable_button` — `renderToStaticMarkup(<MicSettingsButton />)` is `<button type="button" class="btn">Abrir configurações do Windows</button>` (no `tabindex`, no `aria-hidden`). `a_click_calls_onOpen` — `const el = MicSettingsButton({ onOpen }) as ReactElement<{ onClick(): void }>; el.props.onClick(); expect(onOpen).toHaveBeenCalledOnce();`. Mock `../lib/mic-settings` with `vi.mock` so no test reaches `invoke`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/ui/listen-only.test.ts src/ui/shell-model.test.ts src/ui/MicSettingsButton.test.tsx`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS** (same command).
- [ ] **Step 5: Commit** — `feat(app): mic settings button and when it shows`.

### Task 4: Wiring — stage notice, "Voz e áudio", harness

**Files:**
- Modify: `app/src/ui/Stage.tsx`, `app/src/ui/VoiceSettings.tsx`, `app/scripts/share-clients.ps1`, `app/scripts/update-check.ps1`; `app/src/ui/shell.css` only if Step 2's spacing needs a rule.

- [ ] **Step 1: Stage** — the notice banner (`{p.notice && ...}`) passes `action={noticeOffersMicSettings(p.notice) ? <MicSettingsButton /> : undefined}`. Nothing else in Stage changes; Shell is untouched.
- [ ] **Step 2: VoiceSettings** — `const problem = meterProblem({ inCall: !idle, hasMic: mic !== null, callProblem: view.micProblem, preview: preview?.state === "failed" ? preview.problem : null });`; `meterNote` uses `problem ? micProblemMeterText(problem) : ...` in its two branches (same results as today). Right after `<p className="hint">{meterNote ?? copy.voiceSettings.meterHint}</p>`: `{problem === "blocked" && <MicSettingsButton />}`. Not repeated under "Testar microfone".
- [ ] **Step 3: Harness** — `share-clients.ps1`, after the sound dry-run line: `$env:NIGHTJAR_MIC_SETTINGS_DRY_RUN = '1'` with a comment ("Agent checks never open the Windows Settings window"). `update-check.ps1`: "the three" → "the four" in the `NIGHTJAR_*_DRY_RUN=1` hint.
- [ ] **Step 4: Run** — from `$wt\app`: `npm run check` PASS.
- [ ] **Step 5: Commit** — `feat(app): offer the mic settings link on a blocked mic`.

### Task 5: Full checks

- [ ] **Step 1:** from `$wt\app`: `npm run check` and `npm run build`; both exit 0.
- [ ] **Step 2:** from `$wt\app\src-tauri`, with `CARGO_TARGET_DIR` set as in the Global Constraints: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`; all exit 0. On `os error 4551`, remove the blocked build output named in the error and run again (CLAUDE.md, 4d).
- [ ] **Step 3:** `git diff main --stat -- app/src-tauri/Cargo.toml app/src-tauri/Cargo.lock app/package.json app/package-lock.json app/src-tauri/capabilities` is empty (no dependency, feature or capability change). Paste every summary line in the results file (Task 7).

### Task 6: Headless QA (test stack, vite, no Tauri)

- [ ] **Step 1: Test stack** — `deploy\stop-local.ps1`; `deploy\start-local.ps1 -Config backend\config.e2e.local.toml`; `pwsh app\scripts\ui-shots.ps1 -Start`. Log client A (CDP 9231) in with a test account (tokens via `backend\scripts\e2e.ps1`).
- [ ] **Step 2: Console capture** — `node app\scripts\cdp.mjs 9231 eval "window.__logs=[];const i=console.info.bind(console);console.info=(...a)=>{window.__logs.push(a.map(String).join(' '));i(...a)};true"`.
- [ ] **Step 3: Blocked in a call** — `node app\scripts\cdp.mjs 9231 eval "window.__gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('x','NotAllowedError'));true"`; A joins a room. Screenshot (`cdp.mjs 9231 screenshot <out.png>`): the notice with the button. Eval: `document.querySelector('.stage-banner .banner-action button')?.textContent` is "Abrir configurações do Windows", its `tabIndex` is 0 and `type` is "button". Click it (`cdp.mjs 9231 click ".stage-banner .banner-action button"`); `window.__logs` contains `mic settings: not in Tauri, nothing opened`; the notice is unchanged. Click the dock mic: the "Ainda sem microfone" blocked text shows, still with the button.
- [ ] **Step 4: Not blocked** — leave; override with `NotFoundError`, join: the "missing" notice has no button (`.stage-banner .banner-action button` absent). Same with `NotReadableError` ("failed").
- [ ] **Step 5: "Voz e áudio"** — out of a call, override `NotAllowedError`, open Configurações › Voz e áudio: screenshot, the button right under the meter hint, once. With `NotFoundError` (reopen the settings): no button. In a listen-only blocked call with the settings open: the button under the meter.
- [ ] **Step 6: Narrow** — restart with `-Size 960x600`; repeat Step 3's screenshot: the banner wraps, the button is fully visible and not cut.
- [ ] **Step 7: Put the definitive stack back** — `pwsh app\scripts\ui-shots.ps1 -Stop`, `deploy\stop-local.ps1`, `deploy\start-local.ps1`.

### Task 7: Final review and results

**Files:**
- Create: `docs/plans/2026-11-14-plan-mic-settings-link-results.md`

- [ ] **Step 1: Review** — superpowers:requesting-code-review on `git diff main...HEAD`, with the Review Focus above. Fix any finding with a test first; re-run Task 5.
- [ ] **Step 2: Results file** — what was built, the Task 5 outputs, the Task 6 screenshots' folder and findings, deviations, and what is left for the user (Task 8). Suggest a CLAUDE.md line for after the merge: "`open_mic_settings` opens only the constant `ms-settings:privacy-microphone`; agent checks set `NIGHTJAR_MIC_SETTINGS_DRY_RUN=1`".
- [ ] **Step 3: Commit** — `docs: mic settings link results`.

### Task 8: Manual check (user only)

Agents do not run this: the click opens a window that takes the focus. Before it, no game or anti-cheat open.

- [ ] **Step 1:** The user builds and installs a test build from this branch (`deploy\test-build.ps1`, then installs "Nightjar Teste"), or runs it however they prefer.
- [ ] **Step 2:** In Windows, Configurações › Privacidade e segurança › Microfone: turn off "Permitir que os aplicativos da área de trabalho acessem o microfone". Open Nightjar Teste and join a room.
- [ ] **Step 3:** Record which notice shows (spec, Risks): the blocked one with the button is expected. If it is the "missing" or "failed" text, note it: the classification is a follow-up.
- [ ] **Step 4:** Click "Abrir configurações do Windows": the Settings window opens on Privacidade e segurança › Microfone. Turn access back on, return to Nightjar Teste, click the mic: the mic comes back (or note that an app restart was needed).
- [ ] **Step 5:** Out of a call, with access off again, Configurações › Voz e áudio shows the button under the meter; it opens the same page. Turn access back on at the end.
