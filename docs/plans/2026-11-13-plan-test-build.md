# Test Build ("Nightjar Teste") and the Narrow People Column Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Nightjar Teste" installer built from any clean commit that installs beside the real Nightjar, plus the
narrow people column starting under the stage head when no chat is on screen.

**Architecture:** A second Tauri config (`tauri.test.conf.json`) gives the test app its own name and identifier, so the
install folder, WebView2 profile, single instance and toasts are its own. The updater turns itself off for that
identifier; the tray and window title read the product name; a build-time value puts a "TESTE · <commit>" tag in the
title strip. `deploy/test-build.ps1` builds it. Separately, the shell gets a class when the stage head is the only thing
above the overlaid people column, and the column's top follows it.

**Tech Stack:** Tauri 2.12 (Rust), React 19 + TS, vitest, Windows PowerShell 5.1 scripts.

**Spec:** `docs/superpowers/specs/2026-11-13-test-build-design.md` (approved 2026-11-13). The column change was approved
in chat on 2026-11-13 (start below the stage head on the call stage; the overlaid column must not cover the head's
people and chat buttons).

## Global Constraints

- Test identifier `dev.jpst.voiceapp.test`, product name `Nightjar Teste`. The real config stays `Nightjar` /
  `dev.jpst.voiceapp`, untouched.
- The test app's updater answers `disabled`, log reason `test build`.
- Build-time value `VITE_NIGHTJAR_TEST_BUILD=<short commit>`; the tag reads `TESTE · <commit>`; absent in every other
  build; `release.ps1` refuses to run while it is set.
- No new dependency. No change to `tauri.conf.json`'s identifier, updater endpoint or key.
- Shell CSS rules (`shell-css.test.ts`): no gold text, font sizes only from `--t-*` / `--d-*`, motion ≤ 200 ms, no
  border on in-flow elements; new layers sit under the 32 px strip.
- Agents build the test installer but never install or start it (a window that takes the focus needs the user's ok).
- UI text pt-BR in `copy.ts`; code, logs, commits in English.

## Review Focus

- The test app must never reach the real update feed: a check, download or install in the test build answers
  `disabled` even when installed (Task 1 test `test_build_is_off_even_when_installed`).
- A stray or malformed `VITE_NIGHTJAR_TEST_BUILD` (empty, spaces, a branch name) shows no tag rather than garbage
  (Task 3 tests).
- `tauri.test.conf.json`'s identifier and the Rust constant can drift apart (Task 1 guard test reads the file).
- Below 1096 px with a chat open or on a band layout, the column must keep its 177 px top (the X and toggle stay
  reachable) — only the no-chat stage moves (Task 5 tests).
- `test-build.ps1` must restore the environment (`VITE_NIGHTJAR_TEST_BUILD`, cargo vars) even when the build fails, or the
  next `release.ps1` in that shell refuses or, worse, a dev server shows the tag (Task 4, run once with a forced failure).

---

### Task 1: Test config and the updater off in the test build

**Files:**
- Create: `app/src-tauri/tauri.test.conf.json`
- Modify: `app/src-tauri/src/updater.rs` (off reason, `Updater` construction), `app/src-tauri/src/lib.rs` (where
  `Updater` is managed)
- Test: `app/src-tauri/src/updater.rs` (tests module)

**Interfaces:**
- Produces: `pub const TEST_IDENTIFIER: &str = "dev.jpst.voiceapp.test";` in `updater.rs`;
  `Updater::new(identifier: &str) -> Updater` (replaces `Updater::default()` at the managed state);
  `fn off_reason(is_dev: bool, installed: bool, off_env: Option<&str>, test_build: bool) -> Option<&'static str>`.

- [ ] **Step 1: Failing tests** in `updater.rs`:
  - `test_build_is_off_even_when_installed`: `off_reason(false, true, None, true) == Some("test build")` and
    `!enabled(false, true, None, true)`.
  - `off_env_still_wins_in_a_test_build`: `off_reason(false, true, Some("1"), true) == Some("off")`.
  - `test_config_identifier_matches_the_updater_gate`: `include_str!("../tauri.test.conf.json")` parsed with
    `serde_json` has `identifier == TEST_IDENTIFIER` and `productName == "Nightjar Teste"`.
  - Existing `off_reason`/`enabled` tests get `false` for the new argument.
- [ ] **Step 2:** `cargo test --lib updater` (with `CARGO_TARGET_DIR` per CLAUDE.md if in a worktree) → FAIL (arity /
  missing file).
- [ ] **Step 3:** Create `tauri.test.conf.json` with exactly `productName` and `identifier` (merged over the real config
  like `tauri.updtest.conf.json`). Add the `test_build` argument (checked right after the env var), store
  `test_build: bool` in `Updater` from `Updater::new(identifier)` (`identifier == TEST_IDENTIFIER`), and build it in
  `lib.rs` from the context's `config().identifier` before `manage`.
- [ ] **Step 4:** `cargo test --lib` → PASS; `cargo clippy --all-targets -- -D warnings` clean.
- [ ] **Step 5:** Commit `feat(app): a test build config whose updater stays off`.

### Task 2: Tray and window title follow the product name

**Files:**
- Modify: `app/src-tauri/src/tray.rs`, `app/src-tauri/src/lib.rs` (main window title at setup)
- Test: `app/src-tauri/src/tray.rs` (tests module)

**Interfaces:**
- Produces: `fn tooltip(name: &str, in_call: bool) -> String`, `fn open_text(name: &str) -> String` in `tray.rs`; the
  name is `app.package_info().name`.

- [ ] **Step 1: Failing tests:** `tooltip("Nightjar", false) == "Nightjar"`, `tooltip("Nightjar", true) == "Nightjar — em
  chamada"`, `tooltip("Nightjar Teste", true) == "Nightjar Teste — em chamada"`, `open_text("Nightjar Teste") == "Abrir
  Nightjar Teste"` (replace the two existing tooltip asserts).
- [ ] **Step 2:** `cargo test --lib tray` → FAIL.
- [ ] **Step 3:** Replace `TOOLTIP`, `TOOLTIP_IN_CALL`, `OPEN_TEXT` with the two functions; pass the package name where
  the tray is built and where the tooltip is set. At setup, set the main window's title to the package name (log a
  failure, never panic).
- [ ] **Step 4:** `cargo test --lib` → PASS; clippy clean.
- [ ] **Step 5:** Commit `feat(app): the tray and window title read the product name`.

### Task 3: The "TESTE · <commit>" tag and the release guard

**Files:**
- Modify: `app/src/ui/titlebar-model.ts`, `app/src/ui/TitleBar.tsx`, `app/src/copy.ts`, `app/src/vite-env.d.ts`,
  `app/src/ui/shell.css`, `deploy/release.ps1`
- Test: `app/src/ui/titlebar-model.test.ts` (create if missing), `app/src/ui/TitleBar.test.tsx`

**Interfaces:**
- Produces: `export function testBuildTag(value: string | undefined): string | null` in `titlebar-model.ts` (null unless
  `value` matches `/^[0-9a-f]{7,12}$/`); `copy.window.testBuild(commit: string) => "TESTE · ${commit}"`;
  `TitleBar` gets an optional `tag?: string | null` prop rendered as `<span className="build-tag">` before `.win-ctl`.

- [ ] **Step 1: Failing tests:** `testBuildTag("6d28ebb") == "TESTE · 6d28ebb"`; `testBuildTag(undefined)`,
  `testBuildTag("")`, `testBuildTag(" 6d28ebb")`, `testBuildTag("main")` → `null`. `TitleBar` with a `tag` renders
  `class="build-tag"` with the text; without it, no `build-tag`. A `shell-css.test.ts` case: `.build-tag` has a
  `font-size` from a `--t-*` token and its `color` is not the accent.
- [ ] **Step 2:** `npx vitest run src/ui/titlebar-model.test.ts src/ui/TitleBar.test.tsx src/ui/shell-css.test.ts` → FAIL.
- [ ] **Step 3:** Implement; the app passes `testBuildTag(import.meta.env.VITE_NIGHTJAR_TEST_BUILD)` where `TitleBar` is
  rendered. `.build-tag`: small muted pill on `--raised` (no border; an inset shadow like the people toggle is fine),
  `pointer-events: none` so the strip still drags. In `release.ps1`, right after the version check: throw
  `"VITE_NIGHTJAR_TEST_BUILD is set in this shell; a release never carries the test tag."` when the variable is set.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5:** Commit `feat(app): a TESTE tag in the title strip of test builds`.

### Task 4: `deploy/test-build.ps1`

**Files:**
- Create: `deploy/test-build.ps1`
- Modify: `.gitignore` (`deploy/test-builds/`), `backend/README.md` ("Releasing the app": a "Test builds" part)

- [ ] **Step 1:** Write the script (Windows PowerShell 5.1, like `release.ps1`; no parameters):
  1. Refuse a dirty tree (same message as `release.ps1`).
  2. `commit = git rev-parse --short=7 HEAD`; `version` from `app/package.json`.
  3. Save `CARGO_TARGET_DIR`, `CARGO_ENCODED_RUSTFLAGS`, `VITE_NIGHTJAR_TEST_BUILD` and the console output encoding;
     restore them in `finally`.
  4. UTF-8 console output, `CARGO_TARGET_DIR` and the profile-path remap exactly as `release.ps1` lines 150–159.
  5. `VITE_NIGHTJAR_TEST_BUILD = commit`; in `app/`: `npm run tauri build -- --bundles nsis --config
     src-tauri/tauri.test.conf.json`.
  6. Built file `<target>\release\bundle\nsis\Nightjar Teste_<version>_x64-setup.exe`, written by this build (time check
     as in `release.ps1`).
  7. Defender scan with `app/scripts/release/defender-scan.mjs` (same exit-code handling: 3 and 4 refuse).
  8. Move it to `deploy/test-builds/Nightjar-Teste_<version>_<commit>_x64-setup.exe`; print the path and SHA-256, and
     a note that `target\release\patio.exe` is now the test build.
- [ ] **Step 2:** Run it once with a forced failure (e.g. a dirty tree from an untracked scratch file) and check that
  `$env:VITE_NIGHTJAR_TEST_BUILD` and `$env:CARGO_TARGET_DIR` are what they were.
- [ ] **Step 3:** Run it for real after Tasks 1–3 are committed. Expected: the installer in `deploy/test-builds/`, Defender
  clean. Do not install it.
- [ ] **Step 4:** README part: what the test build is, how to build, install, uninstall ("Nightjar Teste" in Apps), the
  limits from the spec, and that releases stay on `release.ps1`.
- [ ] **Step 5:** Commit `feat(deploy): test-build.ps1 builds a Nightjar Teste installer`.

### Task 5: The narrow people column under the stage head

**Files:**
- Modify: `app/src/ui/people-place.ts`, `app/src/ui/Shell.tsx:888`, `app/src/ui/shell.css` (the `max-width: 1095px`
  block)
- Test: `app/src/ui/people-place.test.ts`, `app/src/ui/shell-css.test.ts`

**Interfaces:**
- Produces: `export function peopleUnderHead(v: { beside: boolean; chatShown: boolean }): boolean` (true only when beside
  and no chat on screen); the shell class `people-under-head`.

- [ ] **Step 1: Failing tests:** `peopleUnderHead({ beside: true, chatShown: false }) === true`; the other three
  combinations `false`. In `shell-css.test.ts` (inside the narrow block): `.shell.people-under-head > .people-col` has a
  `top` that resolves below the 177 px default and at least the measured head bottom + 8 (the test computes it from the
  rule's custom properties, like the existing call-split test); the 177 px rule is unchanged.
- [ ] **Step 2:** `npx vitest run src/ui/people-place.test.ts src/ui/shell-css.test.ts` → FAIL.
- [ ] **Step 3:** In Shell, add the class when `peopleUnderHead({ beside: peopleBeside, chatShown: shownId !== null })`.
  CSS: measure the stage head's bottom at 960x600 in a call and out of one (headless check, test stack) and write the
  top as `calc(var(--titlebar-h) + <head height> + var(--clear))` with a comment giving the parts, like the existing
  177 px comment. Use the larger of the two heights.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5:** Commit `fix(app): the narrow people column starts under the stage head when no chat is open`.

### Task 6: Checks and results

- [ ] Visual check at 960x600 on the test stack (`ui-shots.ps1`, the definitive stack restored after): in a call with no
  chat (column under the head, the people and chat buttons clear), out of a call, with a room chat open (177 px kept),
  and 1280 (unchanged). Shots sent to the user.
- [ ] `npm run check`, contrast gate, `cargo test --lib`, `cargo clippy --all-targets -- -D warnings`.
- [ ] Fresh reviewer (most capable model) on the whole branch; fix what it finds.
- [ ] `docs/plans/2026-11-13-plan-test-build-results.md`: commits, checks, review, the installer's path and hash, and the
  user's M1 (install, log in, the tag, the tray name, the column; both apps open, Nightjar keeps working).
