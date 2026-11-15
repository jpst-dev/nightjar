# Orchestrator run 2026-11-14 (until 20h) — report

Audit: `docs/plans/2026-11-14-ux-audit.md`. Everything here is local to `main`: nothing was pushed, released or deployed.
Every decision not marked "(user, 2026-11-14)" is (orquestrador, provisional, 2026-11-14) and waits for the user's review.

## Delivered (merged locally into `main`)

| Order | Item (audit row) | Branch | Merge commit | Server side |
|---|---|---|---|---|
| 1 | Listen-only join (N7, N8 texts) | `feature/listen-only` | `55ba84c` | app only |
| 2 | Saved mute/deafen (D5) + rejoin after a drop or server restart (D4) | `feature/rejoin-mute` | `11ea578` | app only |
| 4 | New-friend kit (N1, N2, N4, N5, A5) | `feature/friend-kit` | `ef1dd05` | app only, plus a guide draft |
| 5 | Session renewal on use (D14) | `feature/session-renewal` | `85ece05` | **backend: needs a deploy** |
| 5 | Offline home (D2) | `feature/offline-home` | `1ae0ea3` | app only |
| 5 | First-login "Testar microfone" nudge (N9) | `feature/mic-nudge` | `ac93287` | app only |
| 5 | "Abrir configurações do Windows" on a blocked mic (N8) | `feature/mic-settings-link` | `68337b7` | app + Tauri command, no new feature |
| 7 | Unread dot on voice room rows (D7) | `feature/room-unread` | `0e64790` | app only |
| 8 | Admin resets a member's password (A1) | `feature/admin-reset` | `8c193d7` | **backend: needs a deploy** (no migration) |

Each item went through the same steps:
1. Spec.
2. Plan.
3. TDD implementation, with the RED lines kept.
4. Independent review (Fable for the final review).
5. Fixes.
6. Headless QA on the test stack (`ui-shots.ps1`).
7. Merge.

Per-item results are in `docs/plans/2026-11-14-plan-<item>-results.md`.

## Stop state (19:17)

- Checks on `main` at `68337b7`:
  - `npm run check`: 116 files, 1793 tests passed;
  - `npm run build`: ok;
  - contrast gate: exit 0 (checked at `0e64790`; no token change since);
  - Tauri Rust: `cargo test` 128 passed, clippy `-D warnings` clean, `cargo fmt --check` exit 0;
  - backend: same tree as `qa/combined` (no backend change after it): `cargo test` 26 binaries ok, clippy clean, fmt exit 0.
- Definitive stack running:
  - backend `backend\target\debug\backend.exe --config backend\config.local.toml` (main's older binary, without the reset route or renewal; deploy is in the queue), `/health` ok;
  - LiveKit never restarted.
  - The test backend is stopped, and no harness Edge or vite is left.
- Every branch is committed and merged. Nothing is left half-done.

## Not delivered

- **3 Autostart:** in the queue. It needs the `Win32_System_Registry` feature of `windows-sys`, or `tauri-plugin-autostart`.
- **6 Global mute/deafen hotkeys:** not started. There was no time for a safe end-to-end run.
- **Quick wins not started:**
  - N10, a one-time notice the first time the X hides the app to the tray. It needs a toast or a tray balloon.
  - D6, go back to the chosen mic when it returns. It touches the mic swap code, so too risky late in the run.

## Process deviations (provisional)

- **Roles:**
  - The design role was folded into QA (QA+design, with the frontend-design skill).
  - On the small items (offline home, admin reset, mic nudge), one agent did both product and dev.
- **Shared files:** several fronts edited `app/src/copy.ts` at once, each in its own section. I resolved the conflicts at merge.
- **Starting early:** the rejoin developer started from the listen-only branch before its QA finished.
- **Combined QA:** the QA for offline home, admin reset and room unread ran once, on the integration branch `qa/combined`. Each branch was then merged into `main`, giving the same tree.
- **Agent edits to `CLAUDE.md`:**
  - the friend-kit developer appended a "New-friend kit" section (merged);
  - the mic-settings developer left a suggested line in its results file (not applied).

## Provisional decisions and how to undo them

Undoing a whole item: `git revert -m 1 <merge commit>` on `main`. Every decision is listed with its reason in the
item's spec (`docs/superpowers/specs/2026-11-14-*-design.md`); the main ones:

- **Listen-only:** any Mic start failure joins listen-only (shown muted, "Sem microfone", the mic button retries); the
  Mic now starts in parallel with the connect; texts per cause (missing / blocked / failed, "Ainda sem microfone: ..."),
  success texts clear after 5 s; while the server locks the mic the notice drops "clique no microfone". Undo a text:
  `copy.ts` `stage.listenOnly`; undo the rule: revert `55ba84c`.
- **Saved mute + rejoin:** `audio.v1` is global (per PC, kept across logout and accounts); rejoin window 120 s,
  backoff 1/2/4/8/15 s then every 15 s, only while online, the room must still exist; a drop < 30 s after a rejoin stops
  the chain; no rejoin within 120 s of a PC sleep gap (> 90 s); a successful rejoin plays "Eu entrei". Undo: constants
  in `voice/rejoin.ts`; the global key in `settings/saved-audio.ts`.
- **Friend kit:** the invite message text and the guide link (`RELEASES_URL#readme`); first start opens on "Criar
  conta"; "Repita a senha"; live hints; invite form above the list, newest first; an expired invite cannot be copied;
  defaults 1 use / 168 h. Undo: `ui/invite-message.ts`, `ui/auth-rules.ts`, `copy.ts` `login` / `admin.invites`.
- **Session renewal:** a session slides to `now + session_ttl_days` on use (REST, WS hello, the 20 s check), at most one
  write a day; never revives disabled or expired sessions; config refuses `session_ttl_days < 2`. No absolute cap
  (queue). Undo: revert `85ece05` (nothing to migrate).
- **Offline home:** after ~3 s without the server the home says "Sem conexão agora" + the Tailscale hint and keeps the
  last room list ("Na última conexão:", no "Entrar"); Home reads `userId` from the saved session (new pattern; a follow-up
  can pass `me.id` from Shell). Undo: `createAwayGrace` in `home-model.ts`.
- **Mic nudge:** shown only when the PC had neither `session.v1` nor `settings.v1` at app start (so no existing user sees
  it); key `micNudge.v1` global; both buttons end it for good; "Abrir Voz e áudio" is a plain button. Undo: `ui/mic-nudge.ts`.
- **Mic settings link:** fixed-target command `open_mic_settings` (`ms-settings:privacy-microphone`, no argument), dry
  run `NIGHTJAR_MIC_SETTINGS_DRY_RUN=1`; button only on the blocked cause (notice and Voz e áudio). Undo: revert its merge.
- **Room unread:** the text-channel rule (`textChannelDot`) on room rows; the dot sits in the room's chat button, which
  then shows without hover; a mention count replaces it; muted rooms get a faint dot. Rooms whose saved read position is
  behind light up once after the update (accepted). Undo: `sidebarChannels` in `shell-model.ts`, `.has-dot` in shell.css.
- **Admin reset:** `POST /api/users/{id}/reset-password` returns a 16-character temporary password once (`no-store`);
  refused for admins (`409 cannot_reset_admin`) and disabled users (`409 user_disabled`); all the member's sessions are
  deleted (WS `4001`); the app shows it once with Copiar/Fechar; an old server shows "O servidor ainda não tem essa
  opção. Atualize o servidor." Undo: revert `8c193d7`.

## Queue for the user (with my recommendation)

1. **Backend deploy** (session renewal + admin reset; one restart, no migration). Recommend: `--backup-now` with the new
   binary, then restart only the backend, as on 2026-11-14. Old apps keep working.
2. **App release** with everything above. Recommend: `deploy\test-build.ps1` from `main`, the M1 list below, then
   `release.ps1` from the same commit (server first).
3. **Autostart (item 3):** needs the `Win32_System_Registry` feature on `windows-sys` (no new crate) or
   `tauri-plugin-autostart`. Recommend the feature (own HKCU `Run` value, start hidden in the tray, setting in
   Configurações).
4. **Publish** `docs/releases-repo/README.md` as the README of `jpst-dev/nightjar-releases` before the first invite
   message goes out (the message links to it). Recommend: yes.
5. **`release.ps1` notes:** `--notes "Nightjar $Version — como instalar e entrar: https://github.com/jpst-dev/nightjar-releases#readme"`.
   Recommend: yes.
6. **Clean-PC install test** with a friend (audit N3). Yours.
7. **Absolute session lifetime cap** (renewal has none). Recommend: not now; revisit at the open-sourcing.
8. **Admin reset:** the temporary password stays on screen while the admin shares the screen; Windows clipboard history
   (Win+V) keeps a copied password. Recommend: accept; a later "hide while I share" if it matters.
9. **Login race (pre-existing):** a login with the old password in flight during a reset keeps a session. Recommend: a
   small backend fix in its own step (re-check the hash inside the session insert).
10. **Listen-only S2:** a dismissable shared notice (close button). Recommend: low priority.
11. **Room unread first open:** old room messages light dots once after the update. Recommend: accept.
12. **Pre-existing nits seen in QA:** a dropped person stays listed ~20–40 s until LiveKit times them out; the offline cold
    start shows "#1" in the me-bar; focus falls to `body` around admin confirms. Recommend: one small polish step.
13. **Harness:** fresh profiles now show the mic nudge on the home; consider seeding `micNudge.v1 = "done"` in
    `ui-shots.ps1` / `share-clients.ps1`. Recommend: yes (agent can do it).
14. **Clean-up:** merged branches and worktrees (`listen-only`, `rejoin-mute`, `offline-home`, `admin-reset`,
    `room-unread`, `mic-nudge`, `mic-settings-link`, `friend-kit`, `session-renewal`, `qa/combined`) can be removed;
    deleting the `probe-0.0.2` prerelease is still yours.
15. **Earlier today:** the friend-kit QA's headless Edge overwrote your Windows clipboard with a test invite message; my
    audit check logged out "Nightjar Teste" (log in again there).
16. **Definitive backend:** restarted by the QA agents (hidden, logs in the session scratchpad). It runs fine; restart
    it with `deploy\start-local.ps1` when convenient to get the usual window/logs back.
17. **Still pending from before:** the person-menu M1; the 3d M1 Test 5.
18. **Next items:** 6 (global hotkeys), N10, D6.

## What to test in the installed app (M1)

- **Listen-only:** join with no mic (works, "Sem microfone", you hear everyone); plug a headset in mid-call (the mic comes
  back by itself); mic access off in Windows → the notice and "Abrir configurações do Windows" (opens Windows Settings;
  that click is yours); unplug mid-call; PTT does nothing while listen-only; the tray shows muted; a server mute locks it.
- **Saved mute + rejoin:** mute, quit from the tray, reopen: still muted, the first join never opens your mic. A real
  server restart (LiveKit too) during a call with a friend: both come back by themselves within 2 minutes with their mute.
  A real PC sleep during a call: no rejoin on wake. PTT and the tray icon with a saved mute.
- **Friend kit:** "Copiar convite" message in WhatsApp; a friend's first start (opens on "Criar conta", hints, "Repita a
  senha").
- **Admin reset:** reset a friend's password (after the backend deploy): their app logs out, the temporary password works,
  then they change it.
- **Room unread:** a message in a room chat while you are elsewhere: the dot on the room row; a mention shows the count.
- **Mic nudge:** only on a PC that never ran Nightjar (or "Nightjar Teste" once).
- **Offline home:** turn Tailscale off: "Sem conexão agora" with the last room list; back on: the home returns.
- **Session renewal:** nothing to see; sessions just stop expiring while used (after the backend deploy).

## Suggested CLAUDE.md update (not applied)

- Replace "New-friend kit (branch `feature/friend-kit`, not merged yet; app only)" with "merged 2026-11-14 `ef1dd05`".
- New section "Audit run 2026-11-14 (merged, not released)":
  - pointer to this report and the audit;
  - `audio.v1` (global) holds the person's own mute/deafen; a rejoin only after a drop or a server restart, 120 s, never
    on app start (user, 2026-11-14);
  - listen-only: a Mic start failure never fails a join (`voice/mic-problem.ts`, `ui/listen-only.ts`);
  - `open_mic_settings` opens only `ms-settings:privacy-microphone`; agent checks set `NIGHTJAR_MIC_SETTINGS_DRY_RUN=1`;
  - sessions renew on use (one write a day); `session_ttl_days >= 2`;
  - `POST /api/users/{id}/reset-password` (admin only; never an admin or a disabled user; the password is shown once);
  - `micNudge.v1` (global) decides the first-login nudge from `session.v1` / `settings.v1` at app start;
  - room rows use `textChannelDot`; the tray keeps three states (user, 2026-11-14).

## Second run (2026-11-14, from 20h; the user authorized: backend deploy, the autostart feature, push, clean-up, Tauri windows and key injection)

| Item | Merge commit | Notes |
|---|---|---|
| Login race fix (login + change-password re-check inside `BEGIN IMMEDIATE`) + harness mic-nudge seed | `35a9aae` | backend |
| 3 Autostart with Windows (hidden in the tray, `Win32_System_Registry`) | `afbd688` | live test needs the installed app: the user's |
| N10 First close-to-tray toast (once, silent) | `7b326e6` | live toast test is the user's |
| 6 Global mute/deafen hotkeys | `35fb764` | live-tested in Tauri with `ptt-input.ps1`: all steps pass |
| D6 Go back to the chosen mic | `4d53158` | headless QA with faked devices; real unplug is the user's |

- **Backend deploy:** done after the login fix. `--backup-now` with the old binary (`app-20261114T231444Z.db`), then only the backend was restarted with the new binary (session renewal, admin reset, login race). The old exe was kept as `backend\target\debug\backend.exe.before-20261114`. LiveKit was never restarted. `/health` and `/api/setup` returned 200, and the reset route answers 401 without auth.
- **Push:** `main` was pushed to `origin`. The merged branches and worktrees were removed; `feature/presence` and the detached worktrees are not mine and were left alone.
- **Checks on `main` at `4d53158`:**
  - `npm run check`: 123 files, 1883 tests;
  - build ok;
  - Tauri `cargo test`: 199 passed at `35fb764`, clippy and fmt clean;
  - backend at `35a9aae`: lib 236 passed, clippy and fmt clean.
- **Known items:**
  - the "Atalhos" conflict banner stays after a later PTT capture;
  - Voz e áudio opened during a mic fallback shows no "até ele voltar" banner;
  - the `StartupApproved` value stays after an uninstall (harmless);
  - Focus Assist spends the tray-notice marker.
- **To test in the installed app (after the release):**
  - autostart: log off and on; the app is in the tray, no window, no focus taken; Configurações › Voz e áudio › "Iniciar com o Windows";
  - the first X shows the toast once;
  - hotkeys in a game (Configurações › Atalhos);
  - unplug the headset mid-call and plug it back: it returns by itself;
  - reset a friend's password.
