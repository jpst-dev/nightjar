# Plan 3a — results

Branch `plan-3/app`. Filled in as the manual checks run.

## Checkpoint C1 (after Task 12)

### Echo with `webAudioMix` — not tested
- **Status:** ⚠️ not tested (user decision, 2026-11-09).
- **Reason:** nobody in the group has or uses speakers; everyone uses headphones.
- **Kept as is:** `webAudioMix: true` (as planned) and echo cancellation on by default.
- **Watch item:** if someone in the group starts using speakers, redo the plan's C1 Step 2 (speakers at normal volume vs headphones, volume 100 % and 200 %, plus the `webAudioMix` off data point) and bring any echo to the user before changing anything.
- The Task 15 repeat (Step 2b) was removed from the plan for the same reason.

### Gate levels (automatic mode, current values: floor = min over 8 s, +12 dB, threshold −65…−20)
"medir 5 s" per person; levelDb min / median / max, then floorDb and thresholdDb at the end.

| person | situation | levelDb min / median / max | floorDb | thresholdDb |
|---|---|---|---|---|
| user (fan on) | normal | −71.3 / −41.4 / −19.1 | −69.4 | −57.4 |
| user | soft | −64.1 / −30.2 / −20.9 | −68.2 | −56.2 |
| user | silent | −67.7 / −62.1 / −45.7 | −67.4 | −55.4 |
| cri (room unknown) | normal | −91.6 / −26.5 / −14.5 | −97.5 | −65.0 |
| cri | silent | −88.2 / −70.6 / −46.6 | −89.2 | −65.0 |

In use: cri heard neither the user's keyboard nor the fan, and the user's voice arrived well. The user heard cri's keyboard a lot; cri's voice quality was good.
Reading (user): voice passes with margin (the −20 dB ceiling fear did not materialize); the threshold is too low where silence is very clean — cri's floor of −97 makes the −65 lower bound rule, and his keyboard (peaks −46.6) passes ~18 dB above it. New gate values: **P3 approved by the user (2026-11-09)** and applied (Task 10b, `9761a9c`, `056aa59`):
- floor = minimum over 8 s (unchanged), +12 dB, auto threshold clamp **[−55, −20]**;
- opening needs **30 ms** (3 consecutive 10 ms windows) at or above the threshold, in auto and manual; HOLD→OPEN stays immediate;
- **30 ms lookahead** (1440-sample output delay): word onsets come out at gain 1; cost +30 ms voice latency;
- gain rises over 1 ms (48 samples) to avoid clicks (controller ruling; the brief's "keep the ramp limit" conflicted with "onset at gain 1");
- side effect: the audible tail after speech is ~230 ms (was ~260 ms), because decisions now apply 30 ms earlier in the audio; hold stays 250 ms.
- Accepted limit (user): typing while talking still passes, until RNNoise (3c).
- With these numbers: user threshold ≈ −55 (silent and talking), cri −55 (was −65).

#### Retest with P3 (2026-11-09, cri typing without speaking, "medir 5 s")
| levelDb min / median / max | floorDb | thresholdDb |
|---|---|---|
| −75.5 / −39.2 / −23.5 | −73.4 | −55.0 |

- The user heard all of it (keyboard and mouse clicks), as sensitive as before; cri's voice is normal; the 30 ms lookahead was not noticed.
- Reading (user): cri's typing is at voice level (median −39 vs the user's speech at −41); hold and hysteresis keep the gate open during continuous typing, so the threshold and the 30 ms rule don't solve it. Suspect: AGC stuck on (bug below) amplifies the keyboard in the pauses. **Gate not changed now.**
- **Known issue (user decision 2026-11-09: gate stays as P3; watch in real use):** cri's keyboard passes because it is at voice level (median −39) and hold keeps the gate open during continuous typing. Mapped paths, none applied now: AGC can now really be turned off (may lower it — the stuck-on AGC was a bug, fixed in Task 11b); Manual mode in the settings; the Windows mic boost/enhancements; RNNoise in 3c. No further C1 retests with cri.

### EC/NS/AGC toggles (`getSettings()` after each change)
- Observed (user): toggling EC, NS or AGC in a call does not change the debug line; it changes only after leaving and rejoining the channel.
- **Root cause (proven):** with the previous capture of the same device still open, Chromium (WebView2/Edge 157) gives the new capture the open capture's NS/AGC processing when EC is unchanged; `mic.ts` `setInput` opened the new capture before closing the old one. The debug line had no bug.
- Evidence, in the app (user's log, instrumented build `f29827d`): EC=false requested → EC=false (16 ms); NS=false → NS=true (6 ms); AGC=false → AGC=true (7 ms); old track still live in every case. Ruled out: stale settings in the handler; a hanging getUserMedia.
- Evidence, Edge 157 + real mic (fifine): NS off with the old capture open → new track NS=true; old closed first → NS=false. Same for AGC off, and for NS+AGC back on. EC alone applies either way.
- Fix (authorized by the user): EC/NS/AGC changes close the old capture before opening the new one; a device change still opens the new one first. Task 11b (`463d066`, `40b553d`): swap logic in `voice/input-swap.ts` with order tests; `setInput` calls are serialized so two quick toggles never overlap captures; a failed close-first open retries once with the previous settings. **Verified by the user on exe 3 (2026-11-09):** EC=false, then NS=false, then AGC=false each applied immediately without leaving the channel (`gUM ok` 47.45 s EC=false NS=true AGC=true → 49.23 s NS=false → 50.79 s AGC=false); old track `ended`, new `live`, debugInfo equal to the request, context `running`. ✅

## Task 13 — login / session (manual check, user, 2026-11-09)
Stack restarted by the user with the Task 1–4 backend; migration 0002 applied (`disabled_at` NULL for e2e-admin, e2e-member, cri).
✅ wrong password → "Usuário ou senha incorretos."; ✅ wrong host → unreachable message; ✅ login → main with "conectando" then "online"; ✅ reopen → straight in; ✅ "Sair" → login; ✅ "Criar conta" requires an invite.

## Task 15 — release build and idle RAM (2026-11-09)
- Release build: NSIS `Patio_0.1.0_x64-setup.exe` 1,560,500 bytes (1.49 MiB); `patio.exe` 4,429,312 bytes. `tauri.conf.json` has `bundle.active: false`: the installer was produced with a one-off `--config` override (plan 5 must turn bundling on).
- **Idle RAM (mandatory, < 150 MB): ✅ PASS.** `app/scripts/measure-idle-ram.ps1`, release exe, 60 s warmup, 25 samples over 60 s, app + WebView2 tree (7 processes), private working set via CIM: **min 97.7 / median 98.2 / max 98.8 MB**. Session restored from the saved `session.v1` (test DB), not in a call. Verdict on the median (controller ruling; max printed with a warning when over).

## Before the first real call (2026-11-09)
- Pendings classified by the user: **A** (can show up in a real call) fixed before 2b — P6, P7, P8 (guards), P10 (NaN), P11, P12, P14, P15, P16, P17, P21, P22, plus the inverted version-screen text (plan text had the pairing swapped), idempotent invite revoke and mute-failure state (`dc4cfa8`, `8e902d9`, `2b4c3fa`, `877d313`, `8a3ea83`). **B** (cleanup/tests: P1–P5, P8 test, P9, P10 tests, P13, P18, P19, P20, P23, P24, P25) after 2b, before the final review.
- Known risk (v1): if the mic driver hangs during a same-device swap, the swap times out after 10 s, the fallback reopen on the same device can time out too → silent mic with a generic error; leave and rejoin.
- Definitive database: `backend/config.local.toml` (`data/main`), default of `deploy/start-local.ps1`; test database stays on `config.e2e.local.toml` (`data/e2e`). `e2e.ps1` refuses to create the first user without `-AllowFirstUser` (`096fd2b`).
- Release installer for the user and cri: `Patio_0.1.0_x64-setup.exe` built from `8a3ea83`, 1,562,097 bytes, SHA-256 `6CBB63D3A6F54B903A592155F4FC15921047FEC17C755D23C64C618EF3A8042B`.

## Task 15 Step 2a — solo checks (user, 2026-11-09, test stack, installer 8a3ea83)
✅ mute; ✅ fast channel switching ends on the last click; ✅ mic change + EC/NS/AGC in a call apply live, stay in the call, mute kept, one capture; ✅ Voz e áudio meter follows the real mic; ✅ admin: create channel, disable e2e-member (shown under "Desativados" with "Reativar"), its login shows "Conta desativada", re-enable restores login, `--reset-password` temp password works and can be changed in Conta. Per-person volume slider → 2b.
- ❌→✅ Bug: deafen had no visible indicator (only mute showed). Root cause: the view model carried only `micMuted` to my tile and sidebar row (deafen also mutes, so they showed "microfone desligado"); in the me-bar/dock the `headOff` glyph was hard to tell from `micOff` and the dock pill had no active state. Fixed in `5a9ae53` (my tile "áudio desligado" with crossed headphones, my row, me-bar, dock pills with an active state); checked on the test stack. Other participants' deafen isn't published (not in v1).
- Installer for the real call: `Patio_0.1.0_x64-setup.exe` from `5a9ae53`, 1,562,261 bytes, SHA-256 `83D3EDF1E60871229392954DB596780016DC9086763765CD2A4F4C11A86A4524` (supersedes the 8a3ea83 one).
- User correction: muted + deafened must show both — mic-off left, crossed headphones right (row and tile; tile text "microfone e áudio desligados"). The deafen brief had wrongly made deafened replace mute. Fixed in `b37de53`.
- Installer for the real call (final): `Patio_0.1.0_x64-setup.exe` from `b37de53`, 1,562,219 bytes, SHA-256 `994DC4AB2C5BAA2DEE5598C72977FC068D0489A76DD2353C688C0B8E341AF0EC` (supersedes 5a9ae53's).

## Task 15 Step 2b — first real call with cri (user, 2026-11-09, definitive database, installer b37de53)
- ✅ Both hear each other well.
- ✅ Speaking halo follows the speaker; slight delay to appear when someone starts talking (LiveKit ActiveSpeakers).
- ✅ cri's mute shows on his tile and in the sidebar; no halo while muted.
- ✅ Deafen on the host: cri confirmed the host stopped reaching him.
- ✅ cri's volume at 0 / 100 / 200 % works on the host.
- ✅ Escape with the volume popover open closes only the popover.
- ✅ A channel created by the host appeared for cri.
- ✅ Changing the microphone and toggling NS/AGC while talking: voice came back quickly; the host never left cri's sidebar.
- ✅ cri closed the app → left the channel within 30 s.
- Gate: cri's keyboard stopped leaking after he adjusted the gate (mode and threshold not recorded). RNNoise (3c) stays as an improvement.

### Improvements for later (not pendings)
- Faster speaking halo: drive it from the local/received audio level instead of only LiveKit's ActiveSpeakers.
- RNNoise (3c) for keyboard noise while talking.

## Closing (2026-11-09)
- Pendings B (P1–P5, P8 test, P9, P10 tests, P13, P18–P20, P23–P27) fixed in `d91129b`, `9d06a00`, `3e688ab`, `0e4babc` — incl. P27: the speaking ring never shows for anyone whose mic is off (view-model rule), and P25: a mute that fails while deafening undoes the deafen too.
- Final whole-branch review: no Critical. Fixed: capture device ending mid-call (USB headset unplugged) now falls back to the system default with the "device gone" notice (`e01b94c`); meter colour follows the gate state, not the bar position (`cda0ff5`).
- Final checks: backend fmt/clippy clean, 157 tests; app 265 tests, build ok.

### Carry into 3b
- Recovery race (rare): unplug the mic and change a voice setting within the ~1 s reopen → the recovery reports a fallback it didn't attach; the user's swap to the dead device fails → silent mic until leave/rejoin. Also: an `ended` during your own A→B switch lands on the default and overwrites B; no rate limit on ended→reopen; no integrated swapper+recovery test; the settings preview mic has no `ended` handling.
- Call drop shows no reason ("Fora de chamada" after a LiveKit restart, deleted channel, or failed reconnect).
- Before plan 4 (chat over WS): password change and `--reset-password` must also close the user's other WebSocket sessions.
- Minors: muteFailed copy doesn't say the deafen was cancelled; invite expiry 48–59 h reads "2 dias".
- Improvements: faster speaking halo from the audio level; RNNoise (3c).
