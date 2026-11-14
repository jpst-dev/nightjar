# Call Band Only on My Room's Chat, and the Call Row in My Bar — Results

Plan: `docs/plans/2026-11-13-plan-call-row.md`. Design: `docs/superpowers/specs/2026-11-13-call-row-design.md` (option
C2, user, 2026-11-13). Branch `feature/call-row` from `main` `0864d95`. App only: no backend change, no migration, no new
dependency, no server deploy.

## What was built

- **Layout:** during a call my call's band shows only above my room's chat. A text channel or another room's chat gets
  the new layout `stage-in-call`, with its own head as out of a call. That head has no connection mark, and my room's
  chat button (with the dot or the mention count) sits before the X.
- **Call row:** my bar (`.me-bar`) gains a call row on top during a call (`CallRow`, design "C2"):
  - left, stacked: the connection (dot and short text, full text in the tooltip) and my room (a click goes back to the
    call);
  - right: share, noise suppression (a menu: Desligada, Padrão, Forte) and leave.
- **My row's second line** shows my status during a call too.
- **Noise mode:** `applyNoiseMode` saves `settings.v1.noiseMode` and applies it live to the call's Mic, from outside
  Settings.

## Commits

| Commit | Task |
|---|---|
| `b1c952c` | 1. Another chat in a call gets its own layout (`stage-in-call`), and back-to-call |
| `56846a9` | 2. Short call status for the call row |
| `889b64c` | 3. Apply a noise mode change to the call's mic from anywhere |
| `e2169c4` | 4. Call row in my bar, and heads without the connection in a call |
| `d09b57c` | 4 (review fix). The call row spans the bar's full width |
| `c0f95f9` | 5. Shell shows the call band only on my room's chat and feeds the call row |
| (next) | 6. This file, the spec amendment and the CLAUDE.md note |

Plan text vs code (ruling, Task 4 review): the plan says `.call-row` uses `flex-basis: 100%`. The code uses
`flex: 1 0 100%`. With global `border-box`, `flex-basis: 100%` plus the negative margins left the row 12 px short of the
bar, and the design wants it edge to edge. The visual check below confirms the edges match.

## Checks (2026-11-14, worktree `app`)

- `npm run check`: `tsc --noEmit` clean; vitest: `Test Files 99 passed (99)`, `Tests 1464 passed (1464)`. Exit 0.
- `npm run build`: `✓ built in 254ms`. The usual warning about a chunk over 500 kB remains (1,021.88 kB). Exit 0.
- `node design/tools/contrast.mjs --css app/src/theme/tokens.css`: exit 0 (no token changed).
- Backend not touched.

## Visual check (2026-11-14, test stack, headless Edge on vite)

**Stack:**
- Before switching, the definitive stack was checked for a call. The first check found the user's "Nightjar Teste" in a
  call (a LiveKit signalling connection through `tailscale serve` 8443), so the check waited for the user. The user
  left the call and gave the ok in chat. On the re-check, no 8443 connection and no `patio.exe` were left.
- The definitive backend (pid 32660) was stopped, and the test backend (`config.e2e.local.toml`) started hidden
  (pid 32888).
- At the end the definitive backend started again hidden (pid 12972, `listening on 127.0.0.1:3100`, `/api/setup`
  200).
- LiveKit (pid 29040) and `tailscale serve` were untouched.

**Harness:**
- `app/scripts/ui-shots.ps1 -Start -Clients 2` at 1280x800, then again at 960x600. The 960x600 size check passed on
  the first try, and both pages measured 960x600 again after login.
- Accounts: e2e-admin (A, 9231) and e2e-member (B, 9232), logged in by REST login and `session.v1`.
- Page-only CDP: element `click()`, no input injection. Sounds were dry-run, set by the script.
- B's message to my room was posted with B's own token from B's page.
- The long names were set on the test stack and then restored ("E2E voice", "Admin Ágata").

Shots in the session scratchpad (`shots-callrow\`), not in the repo.

| Case | Result |
|---|---|
| 1280 perch in a call (`01-a-1280-perch-call-row`) | ok: the call row reads "Conectado" over "E2E voice", then share, noise and red leave. My row below is unchanged; its second line is "Disponível" |
| `.call-row` vs `.me-bar` edges (1280 and 960) | ok: bar 16–260, row 16–260 (244 px) at both sizes. Row top = bar top (678.3 at 1280, 478.3 at 960); 48 px tall |
| 1280 my room's chat (`02-a-1280-my-room-chat-band`) | ok: the band as before (connection mark, controls, my chat button lit). Exactly one `role="status"` on the page |
| 1280 text channel in a call, B posted to my room (`03-a-1280-text-channel-in-call`) | no band; head "# geral", "canal de texto", Pessoas, my chat button with the dot, X; one `role="status"` (the call row's). **Defect 1:** Pessoas (680–720) and the chat button (728–768) float mid-row, 224 px left of the X (992–1032) |
| 1280 another room's chat in a call (`04-a-1280-other-room-chat-in-call`) | that room's band: "TESTE", Pessoas, Entrar, my chat button with the dot, X; no connection mark. **Defect 2:** the controls sit packed on the left (356–609); out of a call the same band ends at the right edge (823–1032, `09-…`) |
| Back to the call (the call row's room) | ok: from another room's chat it lands on the perch (no band, no chat title), as designed |
| 1280 sharing live (`05-a-1280-sharing-live`, `05b-a-1280-share-menu`) | ok: the share button goes to the live look; its menu (Trocar o que compartilho, Estatísticas, Parar de compartilhar) spans the bar, 16–260, above the row |
| 1280 noise menu (`06-a-1280-noise-menu`) | ok: Desligada, Padrão, Forte with their hints, a check on Padrão; spans 16–260 above the row. The menu's `aria-label` is "Supressão de ruído: Padrão" |
| Noise through the bar and Settings (`06b`, `06c`, `06d`) | ok: Forte gives `settings.v1.noiseMode = "strong"`, the button label "Supressão de ruído: Forte" and Settings showing Forte checked. Padrão then gives `"standard"` and Settings showing Padrão. No fallback notice: RNNoise loaded |
| 1280 long names (`07-a-1280-long-names`) | ok: a 40-character room name and a 32-character display name both end in "…" (room 239/132 px, name 228/94 px scroll/client). The row stays 244 wide; the bar does not scroll (244/244) |
| Leave from the call row | ok: the call row goes away; my bar's second line stays "Disponível" |
| 960 perch (`11-a-960-perch-call-row`) | ok, as at 1280; the column is under the head (`people-under-head`) |
| 960 my room's chat (`12-a-960-my-room-chat-band`) | ok, unchanged: the band, with the column from 177 |
| 960 text channel in a call (`13-a-960-text-channel-in-call`) | head 54–110, column 730–950 from 177: a 67 px gap that covers nothing (the X at 902–942 and the toggle are clear). It looks like the out-of-call text channel, where the same head and the same 177 px were accepted earlier (presence results, f04). Defect 1 shows here too (toggle 635–675, chat 683–723, X 902–942) |
| 960 another room's chat in a call (`14-a-960-other-room-chat-in-call`) | band 32–92, column from 177: an 85 px gap that covers nothing; the "Novas mensagens" pill ends above the column. Defect 2 shows here too |
| 960 sharing live and share menu (`15`, `15b`) | ok: the menu spans 16–260 (y 343–470) |
| 960 noise menu (`16-a-960-noise-menu`) | ok: 16–260 (y 236–470), nothing cut |
| 960 long names (`17-a-960-long-names`) | ok: as at 1280 |

Out-of-call comparisons: `08-a-1280-text-channel-out-of-call` (toggle 944–984 next to the X 992–1032) and
`09-a-1280-other-room-chat-out-of-call`.

### Findings

1. **In a call, a text channel's head floats its buttons mid-row** (both sizes).
   - Cause: `.chat-title .people-toggle` and `.chat-title-x` both have `margin-left: auto`. The
     `.people-toggle + .chat-title-x { margin-left: 0 }` rule stopped matching once my room's chat button sat between
     them, so the two auto margins split the free space.
   - The final branch review found the same issue (Important 1); its fix wave comes after this task.
2. **In a call, another room's band packs its controls on the left** (both sizes).
   - Cause: out of a call, `.chat-band .net { margin-left: auto }` pushes the controls right. The in-call band has no
     `.net`, so nothing does.
   - Same as the final review's Important 2.
3. **The people column below 1096 px in `stage-in-call`** keeps its 177 px top. With one head row there is a 67 px gap
   (text channel) or an 85 px gap (another room's band), but nothing is covered, and the out-of-call text channel
   already looks the same. The 177 px comment in `shell.css` still describes a band plus a title row: a stale comment,
   noted by the final review.

No product code was changed in this task.

## Final review fixes

- **Heads and bands (Important 1 and 2).** `.chat-title .call-chat { margin-left: auto }`, with
  `.people-toggle + .call-chat` and `.call-chat + .chat-title-x` at 0; `.band-where + .band-ctl, .band-roost + .band-ctl
  { margin-left: auto }`. Measured with the real `shell.css` in headless Edge (temporary profile, sync off), rows of
  900 and 600 px: in a text head the toggle, my chat button and the X end 104/56/8 px from the right edge (with no
  toggle, 56/8; the plain X and the out-of-call head with the net mark are unchanged, 8 and 56/8); an in-call band
  without the net mark ends its controls at the right (X 8 px from the edge), and the band with the net mark is
  unchanged (X 8, the people toggle 151).
- **A noise pick while the Mic starts (Important 3).** `startMicCaughtUp` (`voice/apply-settings.ts`) remembers the
  settings the Mic really started with (the fallback ones after a fallback) and applies the difference to the live
  settings once it resolves; a failed catch-up is logged and the Mic is still returned. Shell's start path uses it.
- **Short status while the server connects (4).** Ruling: the call row's short text is "Conectando..." (the tooltip stays
  "Conectando ao servidor..."): `copy.shell.callRow.serverConnecting`.
- **A failed noise pick from the bar (5).** Ruling: the `inputFailed` notice shows only if the failed pick is still the
  saved mode (the dialog's stale check); the console warning stays.
- Polish: the admin page announces the connection in a call; the room button's accessible name is "Voltar para a
  chamada: {room}"; the Sidebar test pins `title={status.full}`; stale comments fixed (the 177 px value is unchanged);
  the unread dot has no ring in a text head (the button has no fill there; measured `box-shadow: none`, the hover ring
  still matches the hover fill).
- The import cycle `Sidebar` -> `CallRow`/`ChatBand` -> `Stage` -> `Sidebar` (via `SHARE_MENU`) went to the user, who
  approved the refactor (2026-11-14): `SHARE_MENU` now lives in `shell-model.ts` beside `DockShare`, like
  `noiseMenuItems` in `settings-model.ts`; `Stage`, `ChatBand` and `CallRow` import it from there.

## Status

- Review fix wave done (`ba26785`, `243f1c2`, `a68ee40`); its scoped re-review found all items addressed.
- Merged into `main` (fast-forward to `f2151a3`, user, 2026-11-14); `npm run check` 1468 tests and `npm run build`
  green on the merged result.
- **M1 ok (user, 2026-11-14):** test build `Nightjar-Teste_0.2.2_f2151a3_x64-setup.exe`, a real call; the user tried
  the call row and the chats during a call: all ok.
- Left: no server deploy; the app release stays with the user (`deploy/release.ps1`).
