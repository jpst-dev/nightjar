# Plan 5a — Updater: results

Plan: `docs/plans/2026-11-13-plan-5a-updater.md`. Spec: "Updater (plan 5a; user-approved 2026-11-13)".

## Task 1 — probe

Throwaway app in `spikes/update-probe/` (identifier `dev.jpst.updateprobe`, `tauri =2.12.5`,
`tauri-plugin-updater =2.14.1`, NSIS, `installMode: "passive"`, no `createUpdaterArtifacts`). User oks (a) test key,
(b) prerelease, (c) installs: 2026-11-13, "a, b e c ok".

Builds (both with `CARGO_ENCODED_RUSTFLAGS=--remap-path-prefix=$env:USERPROFILE=~`):

| File | Bytes | SHA-256 |
|---|---|---|
| `nightjar-update-probe_0.0.1_x64-setup.exe` | 3 029 261 | `1A0B48F0…E73790B` |
| `nightjar-update-probe_0.0.2_x64-setup.exe` | 3 030 590 | `FE2B4B6F…F108A4357` |

- **Profile path in the binary.** The first build carried the Windows profile path 644 times. After the remap,
  `update-probe.exe` has 0 matches for the profile folder name, `Users\`, its 8.3 short name, `discord-clone` and the
  e-mail provider word, in both UTF-8 and UTF-16LE. It has 644 `~\.cargo` (the same paths, remapped). The remap works with this toolchain, so Task 8's
  build step is de-risked.
- **Prerelease.** `probe-0.0.2` in `jpst-dev/nightjar-releases`, with the installer, `.sig` and `latest.json`.
  - The probe's endpoint answered 200.
  - `releases/latest/download/latest.json` answered 404: a prerelease does not become "latest".

### User's PC (2026-11-13)

User: installed 0.0.1, opened it, "Abriu e reabriu na 0.0.2 bem rapido, quase não consigo ler o que estava escrito".
No Windows dialog reported. The installer reached this PC through the Claude app, not a browser download, so it
probably carried no download mark. The friend's PC is the real SmartScreen test.

`%TEMP%\nightjar-update-probe.log` (Unix seconds):

```
1794548043.622 probe: started, version 0.0.1
1794548044.010 probe: check -> 0.0.2
1794548044.407 probe: downloaded 3030590 bytes
1794548044.411 probe: before exit hook
1794548046.432 probe: started, version 0.0.2
1794548046.559 probe: no update
```

From opening to the new version running: 2.8 s. The check took 0.39 s, the download 0.40 s, and the gap between
the hook and the restart 2.0 s.

Install folder `%LOCALAPPDATA%\Nightjar Update Probe\`: `uninstall.exe` (79 294 bytes) and `update-probe.exe`.
`uninstall.exe` sits next to the exe, so Task 2's `is_installed` test stands as written.

What the probe showed:
- An installer built without `createUpdaterArtifacts`, signed afterwards with `tauri signer sign`, works as the
  update.
- The `on_before_exit` hook runs before the exit.
- `download` and `install` work as separate calls.
- The passive installer reopens the app by itself.

Note for the UI (Task 4): the whole update at launch takes about 3 s, so "Atualizando para a versão X…" is on screen
only briefly. That matches the spec; no change.

### Friend's PC

Pending.

GATE: pending (friend's PC)

## Task 2 — Rust: the plugin, the configuration and the four commands (2026-11-13)

- `tauri-plugin-updater =2.14.1` plus `serde_json =1.0.154` as a direct dependency (user-approved, 2026-11-13):
  `tauri::generate_context!()` emits `::serde_json::Value` paths as soon as `tauri.conf.json` has a `plugins` block.
  The version was already in `Cargo.lock` through tauri, so it adds no crate. `Cargo.lock`: 455 → 504 packages
  (the plugin and its dependencies).
- `cargo test`: 113 passed (5 new in `updater.rs`). `cargo fmt --check` and
  `cargo clippy --all-targets -- -D warnings`: clean.
- `npm run tauri build -- --bundles nsis`, with no `TAURI_SIGNING_PRIVATE_KEY` set: built without asking for a key
  (`bundle.createUpdaterArtifacts` unset). The app was not started.

| Installer | Bytes |
|---|---|
| Before (the current installer) | 2 073 286 |
| With the updater (default features: `rustls-tls`, `system-proxy`, `zip`) | 2 929 695 |
| Growth | +856 409 (+41 %) |

`patio.exe` is 7 504 896 bytes. The < 15 MB target stands. Task 9 measures the TLS backends.

## Task 5 — the notice in the app and on the login screen (2026-11-13)

- `UpdateNotice` (`app/src/ui/UpdateNotice.tsx`): the `info` `Banner` on the stage (after the note) and on the
  login card (above the error). `ready`: "Reiniciar e atualizar" (`btn btn-primary`), "Depois" and, for a tried
  offer, "Baixar o instalador" (opens `https://github.com/jpst-dev/nightjar-releases/releases/latest`).
  `confirm`: "Atualizar agora" and "Depois". Not on the admin page.
- `shell.css`: the banner's buttons sit 8 px apart; a banner with buttons wraps them below the text when the text
  would get under 12em (the login card); inside the login card the buttons keep their normal height. An empty
  `.stage-banner` is hidden.
- `npm run check`: 81 files, 1243 tests passed (4 new in `UpdateNotice.test.tsx`). `npm run build`: built.

### Visual check (headless, test stack)

`VITE_NIGHTJAR_UPDATE_FAKE=0.3.0`, `ui-shots.ps1 -Start -Size 960x600` (Edge `--headless=new`, temporary
profile, `--disable-sync --disable-features=msImplicitSignin`), test stack (`config.e2e.local.toml`), e2e-admin,
room "E2E voice". Page-level CDP only; nothing reached the OS. Screenshots (960x600, in the session scratchpad):

| File | What it shows |
|---|---|
| `task5-shots\01-login-notice.png` | Login card: "O Nightjar 0.3.0 está pronto." with the two buttons below the text |
| `task5-shots\02-stage-out-of-call-notice.png` | Stage out of a call: the notice above the home |
| `task5-shots\03-in-call-question.png` | In a call, after "Reiniciar e atualizar": "Você vai sair da chamada para atualizar." with "Atualizar agora" and "Depois" |
| `task5-shots\04-in-call-after-later-on-question.png` | "Depois" on the question: still in the call, the notice is back (as `notice.test.ts` rules) |
| `task5-shots\05-in-call-after-later-gone.png` | "Depois" on the notice: gone, still in the call |
| `task5-shots\06-after-update-now.png` | After a reload (the fake finds 0.3.0 again), a new join, "Reiniciar e atualizar", then "Atualizar agora": out of the call, the fake install pending |
| `task5-shots\07-login-notice-above-error.png` | Login card: the notice above an error banner (bad server address) |

Console (`Runtime.consoleAPICalled`, ms from the start; full log `task5-shots\console.json` in the session scratchpad):

```
  2311 ms [join] mark: --- join
  3880 ms [join] info: call sound (dry run): selfJoin
  4055 ms [click-restart-in-call] mark: --- click-restart-in-call
  4517 ms [click-later-on-question] mark: --- click-later-on-question
  4972 ms [click-later-on-notice] mark: --- click-later-on-notice
  5417 ms [reload] mark: --- reload
  6697 ms [join-again] info: call sound (dry run): selfJoin
  7951 ms [click-restart-in-call-2] mark: --- click-restart-in-call-2
  7953 ms [click-now] mark: --- click-now
  8007 ms [click-now] info: update install (fake)
```

`update install (fake)` appears once, only after "Atualizar agora"; not after "Reiniciar e atualizar" in a call, nor
after either "Depois".

Stack: definitive stopped at 03:20, test stack for the check, definitive started again at 03:24 (`/health` ok
locally and on the tailnet, LiveKit `OK`).

## Task 6 — "Atualizar agora" on the update-required screen, and the settings foot

Built: `appIsOutdated` (`boot.ts`), `ui/update-model.ts` (`checkLine`, `afterCheck`), the "Atualizar agora" button on
the update-required screen (only when the app is the outdated side and the updater is enabled), and
`.set-nav-foot` in the settings navigation (version, "Procurar atualização", status line).

Visual check: done after the merge (see "Visual checks after the merge").

## Task 7 — end to end (2026-11-13)

- `NIGHTJAR_UPDATER_OFF=1` now in `share-clients.ps1`, `ui-shots.ps1` and `measure-idle-ram.ps1` (right before it
  starts the exe). `ui-shots.ps1 -Start` still loads the login page.
- Test app: `app/src-tauri/tauri.updtest.conf.json` (`Nightjar UpdTest`, `dev.jpst.voiceapp.updtest`, test pubkey
  A404B28DA5BBEB85, `http://127.0.0.1:8787/latest.json`, `dangerousInsecureTransportProtocol`). Throwaway key
  `app/src-tauri/updtest.key.local` (user's ok (d)); root `*.local.*` did not cover it, so `.gitignore` gets
  `app/src-tauri/updtest.key*`.
- `app/scripts/release/serve-dir.mjs <dir> <port> [delayMs]`. The delay keeps the launch screen's phases on screen
  long enough to read over CDP; 1500 ms was used, under the 3 s limit.
- `app/scripts/update-check.ps1` built 0.0.1 (2 932 109 bytes) and 0.0.2 (2 931 800 bytes) and signed 0.0.2 with
  `--app-version`. It wrote three manifests: 0.0.2, 0.0.1, and 0.0.2 signed by a second throwaway key it makes in the
  out folder. It moved the installers out of the shared `bundle\nsis` and started nothing.

The run (user's ok (e)):

- Windows opened on the user's PC from 04:07 to 04:15. Before every start: no anti-cheat and no `patio`. Godot editor
  and gdUnit4 runs were open; the user said in chat they are not a stop condition.
- Test stack from 04:06:59 (`config.e2e.local.toml`), e2e-admin through the tailnet host.
- Every start had `NIGHTJAR_OPEN_URL_DRY_RUN`, `NIGHTJAR_SOUNDS_DRY_RUN` and `NIGHTJAR_NOTIFY_DRY_RUN` set to 1, and
  `NIGHTJAR_UPDATER_OFF` unset. CDP on 9241 through `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`. No injected input; every
  quit went through `quit-requested`.
- Prep: 0.0.1 installed with `/S` and no server, e2e-admin logged in, close-to-tray off.

Times below are ms from the process start, read by a CDP text watcher. The app the installer reopens kept the
environment: CDP and the dry-run variables worked in it.

| # | Expected | Seen | Pass |
|---|---|---|---|
| 1 | "Procurando…", "Atualizando para a versão 0.0.2…", reopens; `Versão 0.0.2`; `update.v1` = 0.0.2 | 382 ms "Procurando atualização…", 1916 ms "Atualizando para a versão 0.0.2…", 4315 ms disconnected, 5373 ms the new process (installed exe 0.0.2), 6983 ms the app. stderr: `found 0.0.2`, `downloaded 0.0.2, 2931800 bytes`, `installing`. Server: latest.json, the installer, then the new version's latest.json. Settings foot "Versão 0.0.2"; `update.v1` `{"version":"0.0.2","at":1794553678733}` | ✅ |
| 2 | Server stopped, reinstalled 0.0.1: first screen in about 3 s; `check failed` | "Procurando…" at 417 ms, the app at 2515 ms. stderr `updater: check failed: error sending request: … tcp connect error: … (os error 10061)`. The `/S` reinstall over 0.0.2 worked (exit 0) | ✅ |
| 3 | Server empty, then 0.0.2 served, "Procurar atualização": notice; "Reiniciar e atualizar" updates and reopens | At launch `check failed: Could not fetch a valid release JSON from the remote` (404). After the click the notice said "O Nightjar 0.0.2 está pronto. / Reiniciar e atualizar / Depois". After the second click: `found`, `downloaded`, `installing`; disconnected at 846 ms, reconnected at 1843 ms. Installed exe 0.0.2, one new `patio` | ✅ |
| 4 | `update.v1` = 0.0.2 now, reopen 0.0.1: straight in, notice with "Baixar o instalador"; the click logs the dry run | "Procurando…" only (no "Atualizando"), then the app with "O Nightjar 0.0.2 está pronto. / Reiniciar e atualizar / Depois / Baixar o instalador". The server got only latest.json, no download. stderr `found 0.0.2`, then after the click `open_url (dry run): https://github.com/jpst-dev/nightjar-releases/releases/latest` | ✅ |
| 5 | Manifest 0.0.1: no notice; "Você já está na versão mais nova." | 0 banners. Settings "Versão 0.0.1 / Procurar atualização / Você já está na versão mais nova.". stderr `no update` twice (launch and the button) | ✅ |
| 6 | 0.0.2 signed by another key: no install, the app goes on, the step is named | "Atualizando para a versão 0.0.2…" at 1912 ms, the app at 3470 ms. stderr `updater: download failed: The signature was created with a different key than the one provided`. Still 0.0.1, no banner, `update.v1` empty, same process | ✅ |
| 7 | `target\release\patio.exe`, not installed: `not installed`; no request to the server | (a) The UpdTest 0.0.2 build in target: stderr `updater: not installed`, the server log unchanged (11 lines before and after, with the server serving 0.0.2). (b) The real configuration rebuilt (`tauri build`, 0.1.0; the exe has the GitHub endpoint and not `updtest`), run with `WEBVIEW2_USER_DATA_FOLDER` in the scratch folder: stderr `updater: not installed`, the login screen. The real profile's modification time did not change; no request to the local server | ✅ |
| 8 | After check 1: one process tree | One `patio.exe` (UpdTest, pid 24216, its parent pid 19844 already gone, presumably the installer) with 8 `msedgewebview2` children, all on the UpdTest profile. The tray icon itself is the user's to see on hover; not checked | ✅ (processes) |

- Seen in 7a: in Tauri the launch screen starts on "Procurando atualização…" before `updater_status` answers. With the
  updater off, it showed for about 50 ms before the app (393 → 448 ms). Expected from `App.tsx`'s initial state; no
  change.
- After the run:
  - `uninstall.exe /S` (exit 0) removed the install folder. The test profile `%LOCALAPPDATA%\dev.jpst.voiceapp.updtest`
    (test session) was deleted.
  - Server stopped and the scratch folder removed. No UpdTest installer is left in `bundle\nsis`.
  - `target\release\patio.exe` is the real configuration again.
  - Definitive stack started again at 04:12:21: `/health` 200, `config.local.toml`.

## Task 8 — release tooling (2026-11-13)

- `app/scripts/release/set-version.mjs` (with `--current`) and `latest-json.mjs`, Node built-ins only; 15 tests in
  `set-version.test.mjs` / `latest-json.test.mjs` (vitest's default include already takes `.test.mjs`; no config
  change). `deploy/release.ps1 -Version X.Y.Z [-BuildOnly] [-KeyPath <file>]`; "Releasing the app" in
  `backend/README.md`.
- The script refuses a `patio.exe` that still has `Users\` or the profile folder's name (UTF-8 or UTF-16LE).
- `gh release create` gets `--notes "Nightjar X.Y.Z"` (without notes, gh asks for them interactively) and `--latest`
  on top of the brief's command; `tauri signer sign` gets `--app-version X.Y.Z`.
- `npm run check`: 84 files, 1264 tests passed.

`deploy\release.ps1 -Version 0.2.0 -BuildOnly` on `feature/updater` (`aad439e`), shared target dir, full rebuild in
3 min 01 s, exit 0:

| Item | Value |
|---|---|
| Installer | `Nightjar_0.2.0_x64-setup.exe`, 2 931 569 bytes, SHA-256 `766CF930…FC5AEDC7` |
| `patio.exe` | 7 496 704 bytes |
| `Users\`, the profile folder name, its 8.3 short name, `discord-clone` in `patio.exe` | 0 in UTF-8 and 0 in UTF-16LE each (171 before the remap) |
| `~\.cargo` (the remapped paths) | 347 UTF-8 |

- The run changed five files: the four version files plus `app/src-tauri/Cargo.lock` (cargo writes `patio`'s
  version). The script's commit step (`git commit -am`) takes it too. All five restored with `git checkout --`;
  `git status` clean.
- The check installer was renamed `Nightjar_0.2.0_x64-setup-BUILDONLY-CHECK.exe` so it is never sent by mistake.
- Not run: the sign and publish part (the user's only).

## Task 9 — closing checks (2026-11-13)

### Step 1: TLS backend, measured

`tauri-plugin-updater 2.14.1` features: default = `rustls-tls`, `system-proxy`, `zip`; also `native-tls`,
`native-tls-vendored`. Both builds on `feature/updater`, shared target, same `CARGO_ENCODED_RUSTFLAGS` remap as
`release.ps1`, version 0.1.0, `npm run tauri build -- --bundles nsis`:

| Build | Installer | `patio.exe` | Growth over 2 073 286 |
|---|---|---|---|
| Default (`rustls-tls`) | 2 932 059 bytes | 7 496 704 | +858 773 (+41 %) |
| `default-features = false`, `features = ["native-tls", "zip", "system-proxy"]` | 2 454 266 bytes | 6 410 240 | +380 980 (+18 %) |

- The 2 929 695 of Task 2 and the 2 931 604 of the 0.2.0 `-BuildOnly` run (below) differ from the default row only by
  the commits and the version string between them.
- Both are far under the 15 MB target. Native TLS (Windows SChannel) is 477 793 bytes smaller (about 1.1 MB less in
  `patio.exe`). It pulls new crates (`native-tls`, `schannel`), so keeping it needs the user's ok; recommendation: take
  it if the user accepts the new crates, otherwise the 2.9 MB default is fine. **Not kept**: `Cargo.toml` and
  `Cargo.lock` restored with `git checkout --`; the tree is clean and the code is on the default features.
- The native-TLS build was not run against a real update (no end-to-end check); it would need the Task 7 harness again
  before being adopted.
- **Decision (2026-11-13, delegated by the user: "faça o que achar melhor"): keep rustls.** It is the tested path, it
  adds no crates, and it costs 0.48 MB in a 2.9 MB installer.

### Step 2: what must not be public

`deploy\release.ps1 -Version 0.2.0 -BuildOnly` (exit 0, 2 min 14 s; installer 2 931 604 bytes, SHA-256
`8BB74320…32A61AF7`; the release script's own profile-path check also printed 0). Scan of the bytes, UTF-8 and
UTF-16LE (script in the session scratchpad; sanity: the string `nightjar-releases` is found once in `patio.exe`):

| String | `patio.exe` | installer |
|---|---|---|
| `Users\` | 0 / 0 | 0 / 0 |
| the tailnet host | 0 / 0 | 0 / 0 |
| the tailnet label (and the host's first labels) | 0 / 0 | 0 / 0 |
| the Tailscale IP prefix | 0 / 0 | 0 / 0 |
| `devkey` | 0 / 0 | 0 / 0 |
| `api_secret` | 0 / 0 | 0 / 0 |
| `discord-clone` | 0 / 0 | 0 / 0 |

- Limit: the NSIS payload is compressed (LZMA), so the installer scan only sees the stub and the uncompressed parts;
  the `patio.exe` scan is the strong one. A scan of the installed `patio.exe` is the same file.
- Nothing above 0. Version files restored with `git checkout --`; the installer is
  `Nightjar_0.2.0_x64-setup-BUILDONLY-CHECK.exe` in the shared `bundle\nsis` (overwritten).

### Step 3: all checks (on the default features, clean tree)

- `npm run check`: `tsc --noEmit` clean; vitest 84 files, 1264 tests passed.
- `npm run build`: built in 241 ms (the usual chunk-size warning only).
- `cargo fmt --check`: exit 0.
- `cargo clippy --all-targets -- -D warnings`: exit 0.
- `cargo test`: 113 passed, 0 failed.
- `git diff --stat main -- backend`: not empty, `backend/README.md` +45 lines ("Releasing the app", Task 8). No
  backend source, config or migration changed.

### Step 4: idle RAM

Done after the merge (2026-11-13, user's ok: "Pode seguir com tudo que tem pendente"). Before the run there was no game,
no anti-cheat and no Nightjar; open were Claude, IdleDeck, Windows Settings and the LiveKit terminal. The release
`patio.exe` was built from `main` `5e3f64c` (updater + presence; 7 515 648 bytes). It ran as client A of
`share-clients.ps1 -Start -App exe` (own WebView2 profile), logged in as `e2e-member` on the test backend, not in a call,
and was measured with `measure-idle-ram.ps1 -AttachPid` after at least 60 s:

`samples=23 min=106.4 MB median=107.3 MB max=107.4 MB limit=150 MB -> PASS (verdict on median)` (3d: 108.2 MB).

The backend was swapped only for the run (LiveKit untouched, no rooms before). The definitive backend was then restored
on `config.local.toml`.

### Step 5: notes

Roadmap plan-5 row (5a) and the `CLAUDE.md` "Updater (plan 5a)" block written.

## Final review fixes (2026-11-13; commits `70d05b1`, `8294cb3`)

The whole-branch review found two ways a friend could get stuck, plus private literals in this file. The fixes change
the plan's behaviour in these points:

- **Download limit.** The Rust download has its own 300 s limit (`DOWNLOAD_TIMEOUT`); the check keeps 20 s. The plan's
  20 s cap was the whole download (about a 1.2 Mbit/s floor for the ~2.9 MB installer). The launch's 3 s / 20 s race
  is unchanged.
- **Follow-up after a launch limit.** `runLaunch` reports `limitHit`; when it is set, the controller runs one
  background `checkNow()` right after `start`. On a slow link the release can travel twice (the launch's abandoned
  download keeps running): harmless, known.
- **Failed download.** A version found while the app is open whose download fails becomes a tried offer, so the notice
  shows "Baixar o instalador"; nothing is saved to `update.v1`. `CheckResult` gained `"download-failed"`, which
  `afterCheck` maps to no error line.
- **Order of an install by hand.** The plan's Task 4 order was `afterLeave → saveTried → download → install`; it is now
  `afterLeave → download → saveTried → install`. `saveTried` records the version actually downloaded (it can be newer
  than the offer). The spec's "never twice in a row" holds: every install is preceded by `saveTried` of the version
  installed; only a failed download (nothing installed) no longer counts as an attempt.
- **Kept bytes.** A check that finds the same version and signature keeps the downloaded bytes.
- **Update-required screen.** It now shows the update notice (so "Baixar o instalador" appears after a failure), and
  "Atualizar agora" is disabled while an install starts. Both buttons can show at once; both are guarded.
- **Settings foot.** `.set-nav > button` so the foot button keeps the `.btn` look.

Known (not fixed): `updater_download` always downloads again, even with verified bytes kept for the same release; a
late launch check that finds a republished signature drops the bytes while the app thinks they are ready (the install
then answers `no_update` and the notice offers the download by hand).

## Task 10 — first public release (2026-11-13)

- **Friend-PC probe gate skipped (user, 2026-11-13: "Podemos pular o teste com o amigo?").** The M1 below covers the
  same thing with the real app: an update by itself on a PC that is not the user's, SmartScreen included. 0.2.0 is
  installed by hand anyway. If the update fails there, the notice offers "Baixar o instalador".
- **First run failed** in the build step: `failed to create directory C:\Users\Jo├úo Teixeira\...` (os error 5).
  - Windows PowerShell 5.1 decoded git's UTF-8 output with the console code page (850), so `CARGO_TARGET_DIR` was wrong.
  - Task 8's `-BuildOnly` had run in PowerShell 7 (UTF-8), so it did not show up there.
  - Fix `14a9082`: `release.ps1` sets `[Console]::OutputEncoding` to UTF-8 and restores it at the end.
  - Checked with `-BuildOnly` in PowerShell 5.1 with code page 850 forced: exit 0, right path, 0 `Users\`.
- **0.2.0 published** by the user: https://github.com/jpst-dev/nightjar-releases/releases/tag/v0.2.0
  - Commit `02eb73b chore(release): 0.2.0` and tag `v0.2.0`, both pushed.
  - Assets: `Nightjar_0.2.0_x64-setup.exe` 2 936 801 bytes, `.sig` 436 bytes, `latest.json` 689 bytes.
  - The endpoint answers version 0.2.0.
  - `latest.json`'s url points to the tag's installer, and its signature equals the `.sig` asset.
  - The downloaded installer has the same SHA-256 as the local build.
- **0.2.0 was flagged by Defender:** `Trojan:Win32/Bearfoos.A!ml`, a machine-learning false positive.
  - The user submitted it to Microsoft.
  - `release.ps1` now refuses a flagged installer (`dffe2b5`).
  - The 0.2.0 release was deleted from the releases repo; the code repo keeps the tag.
- **0.2.1 published** (`517c8d2`, tag pushed). The Defender scan was clean on the published build: 2 936 640 bytes,
  SHA-256 `5A630BF0…22E7`.
  - The user downloaded it with no detection and sent it to the friends.
  - First real update by itself: the user's installed 0.2.0 updated to 0.2.1 at launch.
- **Seen (user, 2026-11-13): after the update the app seemed to open minimized**, though the user clicked to open it.
  - Not reproduced. The user prefers to watch for it at the next update.
  - Everything in the path asks for a normal window. The plugin starts the installer with `SW_SHOW`. Tauri's NSIS
    `.onInstSuccess` reopens the app with `nsis_tauri_utils::RunAsUser`, which is `ShellExecuteW(..., SW_SHOW)` for a
    per-user install. Our code never minimizes the window and keeps no window state.
  - Likely cause: the installer reopens the app after its progress window has closed, so Windows' foreground lock
    keeps the new window behind the active one (taskbar button flashing) instead of minimizing it.
  - To tell the two apart: a flashing taskbar button means it was behind; a plain button means it was minimized.
    `update-check.ps1` plus a read of `GetWindowPlacement` and the foreground window confirms it.
- **Next:** M1 with 0.2.2 (the friends are on 0.2.1). Check that the update arrives by itself on the friend's PC, that
  the tray shows one icon, and how the window comes back after the update.

## Visual checks after the merge (2026-11-13, `main` `5e3f64c`)

Headless: `ui-shots.ps1 -Start` with `VITE_NIGHTJAR_UPDATE_FAKE=0.2.0`, on the test backend. The client logged in as
`e2e-admin` through the API, with the session written to `session.v1`. Screenshots are in the session scratchpad,
`vis\`.

| Check | Result |
|---|---|
| Notice in the shell, next to the people column (presence), 1280×800 | ✅ "O Nightjar 0.2.0 está pronto." with both buttons on one line |
| Settings foot (M3) | ✅ "Versão 0.1.0" and "Procurar atualização" with the `.btn` look (background `rgb(26, 30, 51)`, radius 8 px, padding 6 px 10 px); "Procurar atualização" finds the fake offer, no error line |
| Update-required screen (I2) | ✅ CDP injected a `version_mismatch {server_min: 2, server_max: 2}` into every new WebSocket. The screen reads "Este app precisa ser atualizado para falar com o servidor." It shows the notice ("Reiniciar e atualizar", "Depois"), "Atualizar agora", "Tentar de novo" and "Sair". Both install buttons show, as the final review noted |
| Share-audio banner with the wrap rule (Task 5 M3), 1280×800 and 960×600 | ✅ Layout only. Chromium's fake screen carries audio, so the banner cannot come up by itself. A copy of the `Banner` markup (text plus one `.btn` "Reiniciar compartilhamento") went under the update notice in `.stage-banner`. At both sizes it is 560×79 px: the text wraps to three lines and the button stays on the right |

Seen in the 960×600 shot, outside this plan: with the people panel open it covers the right end of the stage banners,
and the dock's "Microfone" is cut to "Mic…". Told to the presence session.
