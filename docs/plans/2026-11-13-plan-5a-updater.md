# Plan 5a — Updater Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nightjar updates itself from a public releases-only repository: by itself at launch, and through a
notice with a button while it is open, so nobody receives an installer by hand after version 0.2.0.

**Architecture:**
- **Rust (`app/src-tauri/src/updater.rs`):** the only code that touches `tauri-plugin-updater`. Four commands
  (`updater_status`, `updater_check`, `updater_download`, `updater_install`), the "installed build" test, the
  `NIGHTJAR_UPDATER_OFF` switch and the `on_before_exit` hook (push-to-talk shutdown + `cleanup_before_exit`).
- **Decision logic (pure TypeScript, TDD) in `app/src/update/`:** `launch.ts` (what happens at launch, the
  "never twice in a row" rule), `notice.ts` (the notice's states), `tried.ts` (the remembered attempt),
  `controller.ts` (periodic check, one install at a time).
- **UI:** a launch `Gate` in `App.tsx`, `ui/UpdateNotice.tsx` (the existing `Banner`), a button on the
  "update required" screen and a foot in the settings navigation.
- **Release tooling:** `deploy/release.ps1` (build part for anyone, sign-and-publish part for the user) with two
  tested Node helpers in `app/scripts/release/`.

**Tech Stack:** Tauri 2.12.5 (Rust), `tauri-plugin-updater` `=2.14.1`, React 19 + TypeScript, vitest (node
environment, no DOM: UI is checked with `ui-shots.ps1`), PowerShell 7, Node (for the release helpers), `gh`.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`, "Desktop app" → "Updater (plan 5a;
user-approved 2026-11-13)". Read it before any task; this plan argues from it.

**Base:** branch `feature/updater` from `main` at `3a7df95`, in the worktree `.claude/worktrees/updater`. Another
session is designing the presence list and may touch `Shell.tsx`, `copy.ts`, `Stage.tsx` and `shell.css`:
conflicts would be textual; whoever merges second re-runs the checks.

**Results file:** `docs/plans/2026-11-13-plan-5a-results.md` (created in Task 1, completed in Task 9).

## Global Constraints

- **Dependencies:** exactly one new crate, `tauri-plugin-updater = "=2.14.1"` (approved by the user,
  2026-11-13). No npm package, no capability for the page, no CSP change, nothing else new.
- **Releases repository:** `jpst-dev/nightjar-releases` (public, already created). Endpoint, verbatim:
  `https://github.com/jpst-dev/nightjar-releases/releases/latest/download/latest.json`. Releases page, verbatim:
  `https://github.com/jpst-dev/nightjar-releases/releases/latest`.
- **No agent ever** publishes a release, holds the real private key or its password, or talks to the real
  endpoint in a check. The real key is generated and kept by the user.
- **The updater acts only** in an installed release build inside Tauri, with `NIGHTJAR_UPDATER_OFF` not `1`.
- **Time limits** (Claude's calls from the spec's "about"): check at launch 3 000 ms; download 20 000 ms;
  periodic check every 6 h (21 600 000 ms); the same version is tried by itself again only after 24 h
  (86 400 000 ms).
- **Exit rule:** our code never calls `std::process::exit`. The plugin's own exit after it starts the installer
  is the one accepted exception (user, 2026-11-13). Every other quit stays leave call → `quit_now` →
  `app.exit(0)` → `RunEvent::Exit`.
- **UI text** in pt-BR, from `app/src/copy.ts`, exactly as in the spec; code, identifiers, logs and commits in
  English.
- **Styling:** `app/src/ui/shell.css`, class-based on the tokens; no inline styles; reuse `Banner`, `btn`,
  `btn-primary`, `gate-text`, `gate-actions`, `hint`, `small`. The accent is never text; font sizes only from
  `--t-*` / `--d-*`; no border on in-flow elements (guarded by `ui/shell-css.test.ts`).
- **Storage:** one new global key, `update.v1` (like `settings.v1`, not per server).
- **Log lines** (stderr, through `writeln!`, never `eprintln!`), prefix `updater: `, never a URL with a query.
- **Untouchable:** `device_event_filter(DeviceEventFilter::Always)`, `on_new_window` denying every URL,
  `"decorations": false`, `"theme": "Dark"`, `"dragDropEnabled": false`, `bundle.active = false`.
- **Rust builds in the worktree:** set `CARGO_TARGET_DIR` to the main checkout's `app\src-tauri\target`
  (Windows App Control blocks build scripts in a fresh cargo cache, `os error 4551`).
- **Agent checks:** only against the test stack; starting the Tauri app or any window needs the user's ok in
  chat for each run, after checking and telling the user which processes are open (no game, no anti-cheat).
  Quit the installed Nightjar from the tray first (single instance). Leave the definitive stack running at the
  end. Every harness run sets `NIGHTJAR_UPDATER_OFF=1` except the update checks of Task 7.
- **Commits:** one per task on `feature/updater`, only after the user's ok in chat (asked once for this plan's
  task commits); never merge, push or delete a branch without asking.

## Review Focus

1. **A check that answers after the 3 s limit** must not install once the app has gone on to its first screen.
   Pinned in Task 3 by `a check that answers after the limit is ignored`.
2. **A corrupt or future-dated `update.v1`** (hand-edited storage, a clock set back) must neither crash the
   launch nor make the app install by itself at every launch. Pinned in Task 3 by `corrupt storage reads as
   never tried` and `an attempt dated in the future still counts as tried`.
3. **Two installs at once** (a double click, or the button while the settings' check also finds the update) must
   start the installer once. Pinned in Task 4 by `install runs once`.
4. **A second release while the first is still waiting in the notice** must install the newest one, not the
   bytes downloaded earlier. Pinned in Task 4 by `a newer version replaces the waiting one`.
5. **A release whose version is not higher than the last published one** would never reach anyone (the plugin
   only accepts a higher version) and cannot be fixed by going back. Pinned in Task 8 by `refuses a version that
   is not higher`.

---

### Task 1: Probe — does Windows let the app update itself? (throwaway, gate)

Answers the spec's first risk before anything is built. Everything lives in `spikes/update-probe/` and is never
reused in the product.

**Files:**
- Create: `spikes/update-probe/` (a minimal Tauri 2 app: `package.json`, `index.html`, `src-tauri/`), 
  `spikes/update-probe/README.md`
- Create: `docs/plans/2026-11-13-plan-5a-results.md`

**Interfaces:**
- Produces: the results file, section "Task 1 — probe", with a verdict line `GATE: pass` or `GATE: blocked`.
  Later tasks start only on `pass`.

- [ ] **Step 1: Ask the user for three oks, in one message**: (a) generate a throwaway updater test key for the
  probe (`npm run tauri signer generate`, written to `spikes/update-probe/probe.key.local`, git-ignored by
  `*.local.*`); (b) publish the probe as a **prerelease** `probe-0.0.2` in `jpst-dev/nightjar-releases` and
  delete it when the probe ends; (c) the user and one friend install and open the probe by hand. Wait for the
  answer.
- [ ] **Step 2: Build the probe app.** Identifier `dev.jpst.updateprobe`, product name `Nightjar Update Probe`,
  `tauri = "=2.12.5"`, `tauri-plugin-updater = "=2.14.1"`, NSIS bundle, `createUpdaterArtifacts` **not** set.
  `plugins.updater`: the probe's public key, endpoint
  `https://github.com/jpst-dev/nightjar-releases/releases/download/probe-0.0.2/latest.json`,
  `windows.installMode = "passive"`. One page that shows the app version and the log. In `setup`, from Rust:
  `updater_builder().on_before_exit(..).build()`, then `check()`, `download(..)`, `install(bytes)`; each step
  appends a line with a timestamp to `%TEMP%\nightjar-update-probe.log` and to the page (`probe: check ->
  0.0.2`, `probe: downloaded N bytes`, `probe: before exit hook`, `probe: install returned error: ..`).
- [ ] **Step 3: Build 0.0.1 and 0.0.2** (`npm run tauri build -- --bundles nsis`, version through `--config`),
  sign the 0.0.2 installer with `npm run tauri signer sign` and the probe key, write its `latest.json`
  (`version`, `pub_date`, `platforms.windows-x86_64.signature`, `.url` pointing at the installer of the
  `probe-0.0.2` release). Record the size of both installers.
- [ ] **Step 4: Publish the prerelease** (only with ok (b)): `gh release create probe-0.0.2 --repo
  jpst-dev/nightjar-releases --prerelease <installer> <installer>.sig latest.json`. Check that
  `releases/latest/download/latest.json` still answers 404 (a prerelease must not become "latest").
- [ ] **Step 5: The user's PC.** The user installs `0.0.1` and opens it. Expected: the passive installer window
  appears and the probe reopens showing `0.0.2`. Record in the results file: every Windows dialog (SmartScreen,
  Smart App Control, antivirus) word for word, the seconds from open to reopened, the log file, and the files in
  the install folder (is `uninstall.exe` next to the exe?).
- [ ] **Step 6: The friend's PC.** The user sends `0.0.1` to the friend; same steps and the same record.
- [ ] **Step 7: Verdict.** Write `GATE: pass` only if both PCs reopened on `0.0.2` with no dialog that needs a
  click beyond the first install's. Otherwise write `GATE: blocked` with what happened, **stop the plan and take
  the result to the user** (the spec says "at launch, by itself" and "no paid certificate" get another look).
  Also record what the probe showed about: an installer built without `createUpdaterArtifacts` working as the
  update; the hook running before the exit; `download` and `install` as separate calls.
- [ ] **Step 8: Clean up.** Delete the prerelease and its tag (`gh release delete probe-0.0.2 --repo
  jpst-dev/nightjar-releases --cleanup-tag`, with the user's ok); the user and the friend uninstall the probe.
- [ ] **Step 9: Commit** `spikes/update-probe/` (without `*.local.*`) and the results file:
  `spike(updater): self-update probe on two PCs`.

---

### Task 2: Rust — the plugin, the configuration and the four commands

**Files:**
- Create: `app/src-tauri/src/updater.rs`
- Modify: `app/src-tauri/Cargo.toml` (dependency), `app/src-tauri/tauri.conf.json` (`plugins.updater`),
  `app/src-tauri/src/lib.rs` (module, plugin, managed state, the four commands in `generate_handler!`)

**Interfaces:**
- Consumes: `ptt::Ptt::shutdown(&self)` (`ptt.rs:1257`, final), `tauri::AppHandle::cleanup_before_exit()`,
  `AppHandle::restart()`.
- Produces (commands; names and JSON shapes are what Task 4 calls):
  - `updater_status() -> { enabled: bool, version: String }`
  - `updater_check() -> Result<Option<String>, String>`: the newer version, or `null`; keeps the found update in
    the managed state, replacing any earlier one and its downloaded bytes.
  - `updater_download() -> Result<String, String>`: downloads and verifies the kept update, keeps the bytes,
    returns its version. Error `no_update` when nothing is kept.
  - `updater_install() -> Result<(), String>`: installs the kept bytes. On success the process ends. It returns
    `Err` only when the failure came **before** the hook ran (`no_update`, a signature that does not verify).
  - Error strings are short codes: `disabled`, `no_update`, `check_failed`, `download_failed`, `install_failed`.

- [ ] **Step 1: The user generates the real key** (user step, before any code): in `app/`,
  `npm run tauri signer generate -- -w "$env:USERPROFILE\.tauri\nightjar-updater.key"`, with a password only
  the user knows, then a backup copy of the key file outside this PC. The user pastes the **public** key (the
  content of `nightjar-updater.key.pub`) in the chat. Never ask for the private key or the password.
- [ ] **Step 2: Write the failing tests** in `updater.rs` (`#[cfg(test)]`):

```rust
#[test]
fn enabled_only_for_an_installed_release_build_that_is_not_switched_off() {
    assert!(enabled(false, true, None));
    assert!(!enabled(true, true, None));        // tauri dev
    assert!(!enabled(false, false, None));      // target\release\patio.exe run by a harness
    assert!(!enabled(false, true, Some("1")));  // NIGHTJAR_UPDATER_OFF=1
    assert!(enabled(false, true, Some("0")));   // only the exact value 1 switches it off
    assert!(enabled(false, true, Some("")));
}

#[test]
fn installed_means_the_uninstaller_sits_next_to_the_exe() {
    let dir = std::env::temp_dir().join(format!("nightjar-updater-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    assert!(!is_installed(&dir));
    std::fs::write(dir.join("uninstall.exe"), b"").unwrap();
    assert!(is_installed(&dir));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_exit_hook_shuts_push_to_talk_down_and_cleans_up() {
    // Our hook replaces the plugin's default: without both calls the hooks or a dead tray icon stay behind.
    let src = include_str!("updater.rs");
    let hook = src.split("fn before_exit").nth(1).expect("before_exit exists");
    let body = &hook[..hook.find("\n}\n").expect("end of before_exit")];
    assert!(body.contains(".shutdown()"));
    assert!(body.contains("cleanup_before_exit()"));
}

#[test]
fn our_code_never_ends_the_process_itself() {
    // Every file of `src/` (add a new module here when one is created).
    for (name, src) in [
        ("lib.rs", include_str!("lib.rs")), ("main.rs", include_str!("main.rs")),
        ("tray.rs", include_str!("tray.rs")), ("tray_icon.rs", include_str!("tray_icon.rs")),
        ("ptt.rs", include_str!("ptt.rs")), ("ptt_keys.rs", include_str!("ptt_keys.rs")),
        ("notify.rs", include_str!("notify.rs")), ("open_url.rs", include_str!("open_url.rs")),
        ("call_sounds.rs", include_str!("call_sounds.rs")),
        ("window_border.rs", include_str!("window_border.rs")),
        ("updater.rs", include_str!("updater.rs")),
    ] {
        let code: String = src.lines().filter(|l| !l.trim_start().starts_with("//")).collect();
        let needle = ["process", "::", "exit"].concat();
        assert!(!code.contains(&needle), "{name} calls process exit");
    }
}

#[test]
fn an_installer_that_did_not_start_restarts_the_app_only_after_the_hook() {
    // After the hook, push-to-talk is shut down for good and the tray icon is gone: the app cannot go on.
    assert_eq!(after_install_error(true), InstallFailure::Restart);
    // Before it (nothing kept, a signature that does not verify) the app is intact: report and go on.
    assert_eq!(after_install_error(false), InstallFailure::Report);
}
```

  (If Task 1 found no `uninstall.exe` in the install folder, use the file it did find and rename the test.)
- [ ] **Step 3: Run them.** `cargo test updater` in `app/src-tauri` (with `CARGO_TARGET_DIR`). Expected: FAIL to
  compile (`enabled`, `is_installed`, `before_exit` not found).
- [ ] **Step 4: Add the dependency and the configuration.** `Cargo.toml`: `tauri-plugin-updater = "=2.14.1"`
  with its default features for now (Task 9 measures the TLS backends). `tauri.conf.json`:

```json
"plugins": {
  "updater": {
    "pubkey": "<the public key the user pasted>",
    "endpoints": ["https://github.com/jpst-dev/nightjar-releases/releases/latest/download/latest.json"],
    "windows": { "installMode": "passive" }
  }
}
```

  `bundle.createUpdaterArtifacts` stays unset: a normal build must never ask for a key.
- [ ] **Step 5: Implement `updater.rs`.**
  - `fn enabled(is_dev: bool, installed: bool, off_env: Option<&str>) -> bool`
  - `fn is_installed(exe_dir: &std::path::Path) -> bool`
  - `pub struct Updater` (managed): the kept `tauri_plugin_updater::Update`, its downloaded bytes, and
    `hook_ran: AtomicBool`.
  - `fn before_exit(app: &AppHandle)`: sets `hook_ran`, logs `updater: installing`, calls the push-to-talk
    `shutdown()` (through `app.try_state::<ptt::Ptt>()`) and `app.cleanup_before_exit()`.
  - The four commands above. Every command answers `Err("disabled")` (status: `enabled: false`) when `enabled`
    is false, and logs once per process why: `updater: off` (the env var), `updater: not installed`, or
    `updater: dev build`. `updater_check` builds with
    `app.updater_builder().timeout(20 s).on_before_exit(..)`.
  - `enum InstallFailure { Restart, Report }` and `fn after_install_error(hook_ran: bool) -> InstallFailure`.
    `updater_install`: when the plugin's `install` returns an error, `Restart` logs `updater: installer did not
    start: {e}; restarting` and calls `app.restart()`; `Report` returns `Err("install_failed")`.
  - Log through a local `log(format_args!(..))` like `notify.rs`.
- [ ] **Step 6: Wire `lib.rs`.** `mod updater;`, `.plugin(tauri_plugin_updater::Builder::new().build())` after
  the notification plugin, `app.manage(updater::Updater::default())` in `setup` before the window is built, the
  four commands in `generate_handler!`. Do not touch the `RunEvent::Exit` arm.
- [ ] **Step 7: Run.** `cargo test` (all pass), `cargo fmt --check`, `cargo clippy --all-targets -- -D
  warnings`. Then `npm run tauri build -- --bundles nsis` once, to confirm a build needs no key; record the
  installer size next to the 2 073 286 bytes of the current one in the results file.
- [ ] **Step 8: Commit** `feat(app): updater commands on the Tauri updater plugin`.

---

### Task 3: The launch decision and the notice (pure TypeScript)

**Files:**
- Create: `app/src/update/tried.ts`, `app/src/update/launch.ts`, `app/src/update/notice.ts`
- Test: `app/src/update/tried.test.ts`, `app/src/update/launch.test.ts`, `app/src/update/notice.test.ts`

**Interfaces:**
- Consumes: `StorageLike`, `safeSetItem` from `app/src/settings/settings.ts`.
- Produces:

```ts
// tried.ts
export type Tried = { version: string; at: number };
export function loadTried(storage: StorageLike): Tried | null;      // key "update.v1"
export function saveTried(storage: StorageLike, t: Tried): void;

// launch.ts
export const CHECK_LIMIT_MS = 3000;
export const DOWNLOAD_LIMIT_MS = 20_000;
export const RECHECK_MS = 21_600_000;
export const RETRY_SAME_VERSION_MS = 86_400_000;
export type Offer = { version: string; tried: boolean };
export type LaunchPhase = { kind: "checking" } | { kind: "updating"; version: string };
export type UpdateNative = {
  status(): Promise<{ enabled: boolean; version: string }>;
  check(): Promise<string | null>;
  download(): Promise<string>;       // (check and download reject with the command's error code)
  install(): Promise<void>;          // never rejects; it settles only when the install did not happen
};
export type LaunchDeps = UpdateNative & {
  loadTried(): Tried | null; saveTried(t: Tried): void; now(): number;
  onPhase(p: LaunchPhase): void;
  sleep(ms: number): Promise<void>;  // the limit's timer, injected for the tests
};
export function autoInstallAllowed(version: string, tried: Tried | null, now: number): boolean;
/** Resolves when the app should go on to its first screen; `offer` is what the notice shows at once. */
export function runLaunch(deps: LaunchDeps): Promise<{ enabled: boolean; version: string; offer: Offer | null }>;

// notice.ts
export type NoticeState = { offer: Offer | null; postponed: boolean; confirming: boolean };
export const NOTICE_IDLE: NoticeState;
export type NoticeEvent =
  | { type: "offer"; offer: Offer }      // a check found (and downloaded) a version: shows again after "Depois"
  | { type: "later" }                    // "Depois", on the notice or on the in-call question
  | { type: "install"; inCall: boolean } // "Reiniciar e atualizar"
  | { type: "confirm" }                  // "Atualizar agora" on the in-call question
  | { type: "failed" };                  // the install came back: mark the offer as tried
export function reduceNotice(s: NoticeState, e: NoticeEvent): { state: NoticeState; install: boolean };
export type NoticeView =
  | null
  | { kind: "ready"; text: string; download: boolean }   // download = show "Baixar o instalador"
  | { kind: "confirm"; text: string };
export function noticeView(s: NoticeState): NoticeView;
```

- [ ] **Step 1: Write the failing tests.** Names and what each asserts:
  - `tried.test.ts`: `round-trips an attempt`; `corrupt storage reads as never tried` (the key holds `"{"`,
    `"[]"`, `{"version":1,"at":"x"}` → `null`, no throw); `a storage that throws on write does not throw`.
  - `launch.test.ts`, `autoInstallAllowed`: `never tried → true`; `another version tried → true`; `same version
    tried 23 h 59 min ago → false`; `same version tried 24 h ago → true`; `an attempt dated in the future still
    counts as tried` (`at = now + 1` → false).
  - `launch.test.ts`, `runLaunch` (fakes for every dep; record the calls):
    - `disabled goes on at once`: `status` → `enabled: false`; no `check`; result `{ enabled: false, offer: null }`.
    - `no update goes on`: phases `[checking]`; no `download`.
    - `an update installs`: phases `[checking, updating 0.3.0]`; order `check, download, saveTried, install`;
      `saveTried` got `{ version: "0.3.0", at: now }`.
    - `the same version already tried goes straight in with an offer`: no `download` awaited before the result,
      no `install`; result `offer = { version: "0.3.0", tried: true }`.
    - `a failed check goes on`, `a failed download goes on with nothing saved` (no `saveTried`, `offer: null`).
    - `an install that comes back goes on with a tried offer`: `install` resolves → `offer = { version, tried:
      true }`.
    - `a check slower than the limit goes on`: `check` never resolves; advancing the fake `sleep(3000)` resolves
      the launch with `offer: null`.
    - `a check that answers after the limit is ignored`: after the launch resolved by the limit, resolving
      `check` with `"0.3.0"` calls neither `download` nor `install`.
    - `a download slower than the limit goes on` (limit 20 000).
  - `notice.test.ts`: `idle shows nothing`; `an offer shows ready` with text `O Nightjar 0.3.0 está pronto.` and
    `download: false`; `a tried offer shows the download link` (`download: true`); `Depois hides it`; `a new
    offer after Depois shows again`; `install out of a call asks for the install` (`install: true`); `install in
    a call asks first` (`install: false`, view `confirm` with `Você vai sair da chamada para atualizar.`);
    `confirm asks for the install`; `Depois on the question keeps the notice, no install`; `failed marks the
    offer as tried`; `install with no offer does nothing`.
- [ ] **Step 2: Run** `npx vitest run src/update` in `app/`. Expected: FAIL (modules not found).
- [ ] **Step 3: Add the copy** to `copy.update` in `app/src/copy.ts` (keep `appOutdated`, `serverOutdated`,
  `retry`, `logout`):

```ts
checking: "Procurando atualização…",
updating: (v: string) => `Atualizando para a versão ${v}…`,
ready: (v: string) => `O Nightjar ${v} está pronto.`,
restart: "Reiniciar e atualizar",
later: "Depois",
leaveCall: "Você vai sair da chamada para atualizar.",
now: "Atualizar agora",
download: "Baixar o instalador",
none: "Ainda não há uma versão nova publicada. Fale com quem cuida do servidor.",
version: (v: string) => `Versão ${v}`,
checkNow: "Procurar atualização",
searching: "Procurando…",
latest: "Você já está na versão mais nova.",
failed: "Não foi possível procurar atualização.",
```

- [ ] **Step 4: Implement the three modules.** `runLaunch` races `check` and `download` against
  `deps.sleep(limit)`; a result that arrives after the race was lost is dropped. It calls `saveTried` right
  before `install`.
- [ ] **Step 5: Run** `npm run check` in `app/`. Expected: tsc clean, all tests pass.
- [ ] **Step 6: Commit** `feat(app): update launch decision and notice states`.

---

### Task 4: Native wrapper, controller and the launch screen

**Files:**
- Create: `app/src/update/native.ts`, `app/src/update/controller.ts`, `app/src/ui/UpdateGate.tsx`
- Test: `app/src/update/controller.test.ts`
- Modify: `app/src/lib/tray.ts` (export `runAfterLeave`), `app/src/lib/tray.test.ts`, `app/src/App.tsx`

**Interfaces:**
- Consumes: Task 2's commands; Task 3's `UpdateNative`, `runLaunch`, `reduceNotice`, `NoticeState`, `Offer`,
  `Tried`, `RECHECK_MS`; `createStore` from `app/src/state/store.ts`; `quitAfterLeave` in `lib/tray.ts`.
- Produces:

```ts
// lib/tray.ts
/** Leaves the call (2 s limit, as quitting does), then runs `fn`. */
export function runAfterLeave(fn: () => Promise<void>): Promise<void>;

// update/native.ts
/** The Rust commands; outside Tauri everything is disabled. In a dev build, VITE_NIGHTJAR_UPDATE_FAKE=<version>
 *  fakes an available update whose install only logs `update install (fake)` (visual checks). */
export function updateNative(): UpdateNative;

// update/controller.ts
export type UpdateInfo = { enabled: boolean; version: string; notice: NoticeState };
export type CheckResult = "offer" | "latest" | "failed";
export type UpdateController = {
  get(): UpdateInfo;
  subscribe(fn: () => void): () => void;
  /** Called once with the launch result; starts the 6 h timer when enabled. */
  start(r: { enabled: boolean; version: string; offer: Offer | null }): void;
  /** Check + download now ("Procurar atualização", "Atualizar agora"). */
  checkNow(): Promise<CheckResult>;
  dispatch(e: NoticeEvent): void;   // runs the install when the reducer asks for it
  stop(): void;
};
export function createUpdateController(deps: {
  native: UpdateNative; saveTried(t: Tried): void; now(): number;
  afterLeave(fn: () => Promise<void>): Promise<void>;   // runAfterLeave
  setInterval(fn: () => void, ms: number): unknown; clearInterval(h: unknown): void;
}): UpdateController;
```

- [ ] **Step 1: Write the failing tests** (`controller.test.ts`, fakes for `native`; `tray.test.ts` for
  `runAfterLeave`):
  - `start with an offer shows it`; `start disabled never sets a timer`.
  - `the timer checks, downloads and offers`: firing the interval → `check`, `download`, notice `ready`.
  - `a failed periodic check changes nothing` (no throw, notice as before).
  - `checkNow reports latest, offer and failed`.
  - `install leaves the call, saves the attempt, then installs`: order `afterLeave → saveTried → install`.
  - `a tried offer from the launch is downloaded before it installs`: `start` with `{ version: "0.3.0", tried:
    true }` (the launch did not download it) → on install the order is `afterLeave → saveTried → download →
    install`; a failed download there ends as `failed` (no `install`).
  - `a tick that finds the same version shows the notice again after Depois, without a second download`.
  - `install runs once`: two `dispatch({ type: "install", inCall: false })` in a row → `native.install` called
    once.
  - `an install that comes back marks the offer as tried` (view `download: true`) `and allows another try`.
  - `a newer version replaces the waiting one`: offer `0.3.0` waiting; the next tick's `check` gives `0.4.0` →
    `download` called again, offer is `0.4.0`; a tick whose `check` gives the same `0.3.0` does not download
    again.
  - `checks do not overlap`: a tick while `checkNow` is pending does not call `check` a second time.
  - `runAfterLeave runs fn after the leave, and after 2000 ms when the leave hangs`.
- [ ] **Step 2: Run** `npx vitest run src/update src/lib/tray.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `runAfterLeave` (on `quitAfterLeave` with the module's `handlers`), `native.ts`
  (`invoke` of the four commands; `isTauri()` false → `status` gives `{ enabled: false, version: "" }`),
  `controller.ts`.
- [ ] **Step 4: The launch screen in `App.tsx`.** A module-level controller (like `serverStore`) built with
  `updateNative()`, `saveTried(storage, ..)`, `Date.now`, `runAfterLeave`, the window's timers. New state
  `launch: LaunchPhase | "done"`, initial `"done"` outside Tauri and `{ kind: "checking" }` inside. An effect
  runs `runLaunch` once and then `controller.start(result)` and `setLaunch("done")`. While `launch` is not
  `"done"`: render `<UpdateGate phase={launch} />` (a `Gate` with one `gate-text` line: `copy.update.checking`
  or `copy.update.updating(version)`) and keep `session` null, so nothing connects before the app goes on.
- [ ] **Step 5: Run** `npm run check` and `npm run build`. Expected: clean; all tests pass.
- [ ] **Step 6: Commit** `feat(app): update controller and launch screen`.

---

### Task 5: The notice in the app and on the login screen

**Files:**
- Create: `app/src/ui/UpdateNotice.tsx`
- Modify: `app/src/ui/Stage.tsx` (prop `updateNotice: ReactNode | null`, rendered after the `notice` banner),
  `app/src/ui/LoginScreen.tsx` (prop `top?: ReactNode`, rendered above its error banner), `app/src/ui/Shell.tsx`
  (prop `update: UpdateController`, passes `<UpdateNotice update={update} inCall={inCall} />` to `Stage`),
  `app/src/App.tsx` (passes the controller to `Shell`; `top={<UpdateNotice update={controller} inCall={false}
  />}` on the login screen), `app/src/ui/shell.css` (only if the two buttons need spacing inside
  `.banner-action`)

**Interfaces:**
- Consumes: `UpdateController`, `noticeView`, `copy.update.*`, `Banner` (`tone="info"`, `action`), `openUrl`
  from `app/src/chat/open-url.ts`.
- Produces: `UpdateNotice({ update, inCall }): ReactElement | null`.

- [ ] **Step 1: Implement `UpdateNotice`.** It subscribes to the controller (`useSyncExternalStore`) and renders
  from `noticeView(info.notice)`:
  - `null` → nothing.
  - `ready` → `<Banner tone="info" text={view.text} action={…} />` with `Reiniciar e atualizar`
    (`btn btn-primary`, dispatches `{ type: "install", inCall }`), `Depois` (`btn`, dispatches `later`) and, when
    `view.download`, `Baixar o instalador` (`btn`, `openUrl("https://github.com/jpst-dev/nightjar-releases/releases/latest")`).
  - `confirm` → the same banner with `view.text`, `Atualizar agora` (dispatches `confirm`) and `Depois`.
- [ ] **Step 2: Wire** `Stage`, `LoginScreen`, `Shell`, `App` as listed. The notice is not shown on the admin
  page (it returns with the stage).
- [ ] **Step 3: Run** `npm run check` and `npm run build`. Expected: clean (`ui/shell-css.test.ts` included).
- [ ] **Step 4: Visual check (headless, no window: no ok needed).** `$env:VITE_NIGHTJAR_UPDATE_FAKE='0.3.0'`,
  then `app/scripts/ui-shots.ps1 -Start -Size 960x600` against the test stack; screenshots of: the login screen
  with the notice; the stage out of a call with the notice; in a call after clicking `Reiniciar e atualizar`
  (the question); after `Depois` (gone). Save them in the scratch folder and list them in the results file for
  the user to look at. Console must show `update install (fake)` only after `Atualizar agora`.
- [ ] **Step 5: Commit** `feat(app): update notice in the app and on the login screen`.

---

### Task 6: "Atualizar agora" on the update-required screen, and the settings foot

**Files:**
- Create: `app/src/ui/update-model.ts`
- Test: `app/src/ui/update-model.test.ts`
- Modify: `app/src/App.tsx` (the `update-required` screen), `app/src/boot.ts` (expose which side is outdated),
  `app/src/boot.test.ts`, `app/src/ui/SettingsDialog.tsx` (prop `update: UpdateController`, the foot),
  `app/src/ui/Shell.tsx` (passes it), `app/src/ui/shell.css` (`.set-nav-foot`)

**Interfaces:**
- Consumes: `UpdateController.checkNow`, `CheckResult`, `copy.update.*`, `versionScreenText`.
- Produces:

```ts
// boot.ts
export function appIsOutdated(appVersion: number, serverMin: number, serverMax: number): boolean; // same rule as versionScreenText

// ui/update-model.ts
export type CheckUi = "idle" | "searching" | "latest" | "failed" | "none";
/** The line under a "check now" button; `where` picks the "no newer version" wording. */
export function checkLine(ui: CheckUi, where: "settings" | "required"): string | null;
export function afterCheck(r: CheckResult, where: "settings" | "required"): CheckUi;
```

- [ ] **Step 1: Write the failing tests.**
  - `boot.test.ts`: `appIsOutdated` is true for `(1, 2, 3)` and for `(1, 0, 0)`, false for `(3, 1, 2)`; and
    `versionScreenText` is `copy.update.appOutdated` exactly when `appIsOutdated`.
  - `update-model.test.ts`: `afterCheck("latest", "settings")` → `"latest"`, line `Você já está na versão mais
    nova.`; `afterCheck("latest", "required")` → `"none"`, line `Ainda não há uma versão nova publicada. Fale
    com quem cuida do servidor.`; `afterCheck("failed", …)` → `"failed"`, line `Não foi possível procurar
    atualização.`; `afterCheck("offer", …)` → `"idle"`, line `null`; `searching` → `Procurando…`.
- [ ] **Step 2: Run** `npx vitest run src/boot.test.ts src/ui/update-model.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `appIsOutdated`, `update-model.ts`.
- [ ] **Step 4: The update-required screen.** Keep the screen's text and the two existing buttons. When
  `appIsOutdated` and `controller.get().enabled`: a primary button `Atualizar agora` first (the existing retry
  button loses `btn-primary`); a click runs `checkNow()`; on `"offer"` it dispatches `{ type: "install", inCall:
  false }`; otherwise it shows `checkLine(..., "required")` under the text. The `Screen` type carries
  `appOutdated: boolean`.
- [ ] **Step 5: The settings foot.** At the end of `nav.set-nav`: `<div className="set-nav-foot">` with
  `copy.update.version(info.version)` (`small`), and, when `info.enabled`, a `btn` `Procurar atualização` and
  the `checkLine(..., "settings")` line (`hint`, `role="status"`). An `"offer"` needs no line: the notice
  appears behind the dialog and on the stage. Outside Tauri the version is empty: render nothing.
- [ ] **Step 6: Run** `npm run check`, `npm run build`. Visual check as in Task 5 Step 4 (settings open; the
  update-required screen cannot be reached in the harness without a server of another API version: check it by
  rendering it once through a temporary `?screen=update-required` in a dev build, removed before the commit).
- [ ] **Step 7: Commit** `feat(app): update button on the outdated screen and version in the settings`.

---

### Task 7: Harness switch and the end-to-end update check

**Files:**
- Modify: `app/scripts/share-clients.ps1:43`, `app/scripts/ui-shots.ps1:22`,
  `app/scripts/measure-idle-ram.ps1` (before the app is launched)
- Create: `app/src-tauri/tauri.updtest.conf.json`, `app/scripts/update-check.ps1`,
  `app/scripts/release/serve-dir.mjs`

**Interfaces:**
- Consumes: the whole app from Tasks 2–6; `cdp.mjs`.
- Produces: results file section "Task 7 — end to end".

- [ ] **Step 1: Switch the updater off in every harness.** Add `$env:NIGHTJAR_UPDATER_OFF = '1'` next to the
  sounds dry-run lines of the three scripts (in `measure-idle-ram.ps1`, right before it starts the exe, with a
  one-line comment). Run `ui-shots.ps1 -Start` once and check the page still loads.
- [ ] **Step 2: The test build's configuration.** `tauri.updtest.conf.json`: identifier
  `dev.jpst.voiceapp.updtest`, product name `Nightjar UpdTest`, `plugins.updater` with a **test** public key
  (ask the user's ok to generate the throwaway key `app/src-tauri/updtest.key.local`, git-ignored),
  `endpoints: ["http://127.0.0.1:8787/latest.json"]`, `dangerousInsecureTransportProtocol: true`. A different
  identifier means its own install folder, WebView2 profile and single-instance key: it never touches the real
  Nightjar.
- [ ] **Step 3: `serve-dir.mjs`**: `node serve-dir.mjs <dir> <port>`, a static file server on `127.0.0.1` only
  (Node's `http`, no dependency), logging one line per request.
- [ ] **Step 4: `update-check.ps1`** builds the test app twice (`0.0.1`, `0.0.2`, both with `--config
  src-tauri/tauri.updtest.conf.json`), signs `0.0.2` with the test key, writes its `latest.json` into a scratch
  folder and prints the paths. It starts nothing.
- [ ] **Step 5: Ask the user's ok for the run** (windows open; say which processes are running; no game). Then,
  with `NIGHTJAR_UPDATER_OFF` unset and `NIGHTJAR_OPEN_URL_DRY_RUN=1`, `NIGHTJAR_SOUNDS_DRY_RUN=1`,
  `NIGHTJAR_NOTIFY_DRY_RUN=1` set, and CDP on a free port through `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`:

  | # | Check | Expected |
  |---|---|---|
  | 1 | Install `0.0.1` (`/S`), server serving `0.0.2`, open the app | "Procurando atualização…", "Atualizando para a versão 0.0.2…", the app reopens; the settings foot says `Versão 0.0.2`; `update.v1` holds `0.0.2` |
  | 2 | Server stopped, open `0.0.1` again (reinstalled) | first screen within about 3 s; stderr `updater: check failed` |
  | 3 | `0.0.1` open with the server empty; then serve `0.0.2`; settings → "Procurar atualização" | the notice appears; "Reiniciar e atualizar" updates and reopens |
  | 4 | `update.v1` set to `{ version: "0.0.2", at: now }` through CDP, reopen `0.0.1` | straight in; the notice shows with "Baixar o instalador"; a click logs `open_url (dry run): https://github.com/jpst-dev/nightjar-releases/releases/latest` |
  | 5 | Serve a `latest.json` with version `0.0.1` | no notice; "Você já está na versão mais nova." in the settings |
  | 6 | Serve `0.0.2` with a signature from another key | no install; the app goes on; stderr names the failed step |
  | 7 | `target\release\patio.exe` of the real configuration, not installed | stderr `updater: not installed`; no request reaches the server log |
  | 8 | After check 1: one tray icon only (hover the tray area is the user's; the agent lists `patio`/UpdTest processes: exactly one tree) | one process tree |

- [ ] **Step 6: Uninstall** the test app (its `uninstall.exe /S`), stop the server, remove the scratch folder,
  leave the definitive stack running. Write every check with its evidence in the results file.
- [ ] **Step 7: Commit** `test(app): updater end-to-end harness and the off switch in the scripts`.

---

### Task 8: Release tooling

**Files:**
- Create: `app/scripts/release/set-version.mjs`, `app/scripts/release/latest-json.mjs`, `deploy/release.ps1`
- Test: `app/scripts/release/set-version.test.mjs`, `app/scripts/release/latest-json.test.mjs`
- Modify: `backend/README.md` or a new `deploy/README.md` section "Releasing the app" (where the key lives, the
  two parts of the script, "the server goes first")

**Interfaces:**
- Produces:

```js
// set-version.mjs
export function isHigher(next, current);                 // semver x.y.z, numeric compare
export function setPackageJson(text, version);           // returns the new text
export function setPackageLock(text, version);           // root "version" and packages[""].version
export function setTauriConf(text, version);
export function setCargoToml(text, version);             // the [package] version only
// CLI: node set-version.mjs <version> [--current <version>]   (edits the four files under app/)

// latest-json.mjs
export function latestJson({ version, signature, url, pubDate }); // returns the object
// CLI: node latest-json.mjs --version X --sig <file.sig> --url <url> --out <latest.json>
```

- [ ] **Step 1: Write the failing tests.**
  - `set-version.test.mjs`: `isHigher("0.2.0","0.1.0")`, `("0.10.0","0.9.9")`, `("1.0.0","0.99.99")` true;
    `refuses a version that is not higher`: `("0.2.0","0.2.0")`, `("0.1.9","0.2.0")` false; `rejects what is not
    x.y.z` (`"0.2"`, `"v0.2.0"`, `"0.2.0-beta"` throw); `setCargoToml changes only the package version` (a
    dependency line `version = "=1.0.229"` and `tauri = { version = "=2.12.5" …}` stay); `setPackageLock changes
    both places and no dependency`; `setTauriConf keeps the rest byte for byte`.
  - `latest-json.test.mjs`: the object is exactly
    `{ version: "0.2.0", pub_date: "2026-11-20T12:00:00Z", platforms: { "windows-x86_64": { signature: "SIG", url: "https://github.com/jpst-dev/nightjar-releases/releases/download/v0.2.0/Nightjar_0.2.0_x64-setup.exe" } } }`;
    `the signature is the .sig file's content, trimmed`; `refuses an http url`; `refuses an empty signature`.
- [ ] **Step 2: Run** `npx vitest run scripts/release` in `app/`. Expected: FAIL.
- [ ] **Step 3: Implement the two helpers.**
- [ ] **Step 4: `deploy/release.ps1 -Version X.Y.Z [-BuildOnly] [-KeyPath <file>]`** (default key path
  `$env:USERPROFILE\.tauri\nightjar-updater.key`), English output, stops on the first failure:
  1. Build part: on `main`, clean tree, `gh auth status` ok (skipped with `-BuildOnly`), version higher than the
     one in `app/package.json` and than the last release tag of `jpst-dev/nightjar-releases`
     (`gh release list`), `set-version.mjs`, then `npm run tauri build -- --bundles nsis` in `app/` with
     `CARGO_ENCODED_RUSTFLAGS` (not `RUSTFLAGS`: the profile path has a space) carrying `--remap-path-prefix`
     for `$env:USERPROFILE` (→ `~`), so the public installer does not carry the Windows user name (the exe built
     on 2026-11-13 has 171 such paths). Prints the installer path, size and
     SHA-256. `-BuildOnly` stops here and says which four files it changed.
  2. Shows `APP_API_VERSION` (read from `app/src/boot.ts`) and asks `Is the server already accepting API version
     N? (y/N)`.
  3. Sign: reads the key's password with `Read-Host -AsSecureString`, passes it to `npm run tauri signer sign`
     only through that child's environment, never writes it anywhere; checks the `.sig` exists.
  4. `latest-json.mjs`, then prints what will be published (tag `vX.Y.Z`, the three files) and asks `Publish to
     jpst-dev/nightjar-releases? (y/N)`; only on `y`: `gh release create vX.Y.Z --repo
     jpst-dev/nightjar-releases <installer> <installer>.sig latest.json --title "Nightjar X.Y.Z"`; then fetches
     the endpoint and checks its `version`.
  5. Asks `Commit and tag vX.Y.Z here? (y/N)`; on `y`: `git commit -am "chore(release): X.Y.Z"`, `git tag
     vX.Y.Z`. Never pushes.
- [ ] **Step 5: Check the build part** (agent): `deploy/release.ps1 -Version 0.2.0 -BuildOnly` in the worktree;
  the installer exists; searching the built `patio.exe` for `Users\` finds 0 (it found 171 in the build of
  2026-11-13); then restore the four version files (`git checkout -- …`). If the remap breaks the build, stop
  and report: the fix is the user's decision (a public installer with the name, or another way).
- [ ] **Step 6: Run** `npm run check`. Commit `feat(deploy): release script with signing and publishing by the
  user`.

---

### Task 9: Closing checks, results and notes

**Files:**
- Modify: `docs/plans/2026-11-13-plan-5a-results.md`, `docs/plans/2026-11-07-roadmap.md` (plan 5 row: 5a),
  `CLAUDE.md` (a short "Updater" block)

- [ ] **Step 1: TLS backend, measured.** `cargo info tauri-plugin-updater@2.14.1` for its features; build the
  installer with the default features and with the native-TLS feature (if it has one); keep the smaller; record
  both sizes and the growth against 2 073 286 bytes. The < 15 MB target stands.
- [ ] **Step 2: What must not be public.** Search the final installer and `patio.exe` (built by
  `release.ps1 -BuildOnly`) for: `Users\`, `ts.net`, the tailnet name, `100.108.`, `devkey`, `api_secret`,
  `discord-clone`. Record the counts; anything above 0 goes to the user before any release.
- [ ] **Step 3: All checks.** App: `npm run check`, `npm run build`. Rust (`app/src-tauri`): `cargo fmt
  --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`. Backend untouched: `git diff --stat main
  -- backend` is empty. Paste the summaries in the results file.
- [ ] **Step 4: Idle RAM** with `measure-idle-ram.ps1` on the release build (limit 150 MB; 108 MB after 3d).
- [ ] **Step 5: Notes.** Roadmap: plan 5 split, 5a = updater, status. `CLAUDE.md`: the repository and endpoint;
  "the updater acts only in an installed build; harness scripts set `NIGHTJAR_UPDATER_OFF=1`"; the exit
  exception; "releases are published only by the user with `deploy/release.ps1`; the server goes first".
- [ ] **Step 6: Review summary** for the user ("Resumo para revisão", seven parts) and commit `docs(updater):
  results and project notes`. Merging `feature/updater` is the user's decision.

---

### Task 10: Release 0.2.0 and M1 (user, with a friend)

- [ ] **Step 1 (user):** after the merge, `deploy\release.ps1 -Version 0.2.0`; send this installer to the
  friends by hand, for the last time.
- [ ] **Step 2 (user):** a trivial visible change is merged (an agent prepares it); `deploy\release.ps1
  -Version 0.2.1`.
- [ ] **Step 3 (user + friend), the spec's M1:** (1) the friend opens the app and it updates at launch; (2)
  with the app open, the notice appears and "Reiniciar e atualizar" works; (3) in a call, the second question
  appears and "Depois" keeps the call; (4) with the network off, the app starts as usual; (5) push-to-talk
  works after an update and no key is left stuck; also: one tray icon after the update.
- [ ] **Step 4:** the agent records the M1 result in the results file and in `CLAUDE.md` (commit with the
  user's ok).
