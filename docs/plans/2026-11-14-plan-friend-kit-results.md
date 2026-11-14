# New-Friend Kit — results

Branch `feature/friend-kit` (from `aa2e73d`). Plan `docs/plans/2026-11-14-plan-friend-kit.md`, design
`docs/superpowers/specs/2026-11-14-friend-kit-design.md`. App only: no backend change, no migration, no server deploy, no new
dependency. Executed natively by one developer (2026-11-14, the user away); the visual checks (Task 6, Steps 2–4) are left
for QA.

## Tasks and commits

| Task | Commit | What |
|---|---|---|
| 1 | `666135e` feat(app): mirror the account rules for live hints | `ui/auth-rules.ts` (`usernameProblem`, `passwordOk`, `registerHints`), `validateAuthForm` with `repeat` and the register rules in order, `copy.login` texts |
| 2 | `608a9f6` feat(app): login card leads new people to Criar conta and shows the rules | first start opens on "Criar conta"; invite field under the server; hints with `aria-describedby`/`aria-invalid`; "Repita a senha"; "Recebeu um convite? Criar conta" with the focus move; `.field-hint`, `.gate-switch`; contrast row |
| 3 | `44094c9` feat(app): build the pt-BR invite message | `ui/invite-message.ts` (`inviteAddress`, `invitePeople`, `inviteDeadline`, `buildInviteMessage`), `copy.admin.invites.message/hint/copyInvite`, new `copyFailed` text |
| 4 | `92329f5` feat(app): Copiar convite and the invite form first | `INVITE_DEFAULTS`, `invitesNewestFirst`; card order head → form + hint → banner → list; expired rows have "Copiar convite" disabled; old `copy: "Copiar"` removed |
| 5 | `08b3bc5` docs: friend kit notes | project `CLAUDE.md` "New-friend kit" section; the guide needed no change |
| 6 | (this file) docs: friend kit results | final checks; visual steps for QA |

## Checks (verbatim, from `app/` unless noted)

`npm run check`:

```text
 Test Files  107 passed (107)
      Tests  1618 passed (1618)
```

`npm run build`:

```text
✓ built in 385ms
(!) Some chunks are larger than 500 kB after minification. Consider:
```

(exit 0; the chunk-size warning is pre-existing.)

From the worktree root, `node design/tools/contrast.mjs --css app/src/theme/tokens.css`: exit 0; the new row:

```text
ok    5.01  (min 4.5)  danger on panel
```

Guide public-safety check (`ts\.net|100\.\d+\.\d+\.\d+|\d+\.\d+\.\d+\.\d+` over `docs/releases-repo/README.md`): no match.

## RED lines (failing first)

Task 1 (`npx vitest run src/ui/auth-rules.test.ts src/boot.test.ts`):

```text
Error: Cannot find module './auth-rules' imported from C:/Users/.../app/src/ui/auth-rules.test.ts
 FAIL  src/boot.test.ts > validateAuthForm > register_checks_rules_in_order
AssertionError: expected null to be 'Nome de usuário inválido: use de 3 a …' // Object.is equality
```

Task 3 (`npx vitest run src/ui/invite-message.test.ts`):

```text
 FAIL  src/ui/invite-message.test.ts [ src/ui/invite-message.test.ts ]
Error: Cannot find module './invite-message' imported from C:/Users/.../app/src/ui/invite-message.test.ts
```

Task 4 (`npx vitest run src/ui/admin-model.test.ts src/ui/AdminPage.test.tsx`):

```text
TypeError: invitesNewestFirst is not a function
TypeError: Cannot read properties of undefined (reading 'uses')
AssertionError: expected 657 to be less than 160
```

All GREEN afterwards: Task 1 17/17, Task 3 6/6, Task 4 full suite above.

## Review focus (where each is pinned)

1. Accent or space flagged while typing: `auth-rules.test.ts` "username with accent or space is flagged at once".
2. Username judged trimmed, password as typed (repeat must match exactly): "username is judged trimmed, password as typed".
3. Non-default port and the http test stack: `invite-message.test.ts` "address keeps the port and passes a non-https
   origin whole" (round-trips through `normalizeServerUrl`).
4. Partly used invite: "people counts the uses left".
5. Deadline near midnight / time zone: "deadline is local, 24 h, day/month" (`America/Sao_Paulo`, 02:05 UTC → `31/10 às
   23:05`).

## Deviations

- `copy.admin.invites.copyFailed` keeps its key; only its text changed to the spec's (the plan names it "the new
  `copyFailed`"). No other code used the old text.
- The whole-message test compares with the spec block written as a template literal in the test (`SPEC_MESSAGE`), with a
  `\r\n` → `\n` normalisation in case a checkout turns the test file to CRLF (the template literal would then carry `\r`).
- `boot.ts` now imports `ui/auth-rules.ts` (rules live in `ui/` as the plan says; `auth-rules` imports only `copy`).
- A process slip, no product effect: one failed PowerShell `[IO.File]::WriteAllText` call with a relative path wrote an
  empty `copy.ts` in the main checkout root (17:52); the manager removed it, and the main checkout is clean again (`git
  status` empty). Every later command used absolute paths.

## Known items

- The hint `<p>` sits inside the field's `<label>` (as the plan says). Browsers accept it, but strictly `<label>` takes
  phrasing content only; switching to a `<span className="field-hint">` would be a one-line change if a validator
  complains.
- `invite-message.ts` imports `RELEASES_URL` from `UpdateNotice.tsx` (the one download link), so the pure module pulls
  that component's imports; harmless in tests and the bundle.
- The deadline uses the admin's local zone at copy time; an invite copied by an admin abroad shows that admin's local
  time (as designed).
- "Copiado" still keys on the code and lasts 1.5 s, as before.

## For QA (Task 6, Steps 2–4: not run here)

Test stack only (`deploy/stop-local.ps1`, then `deploy/start-local.ps1 -Config backend\config.e2e.local.toml`), headless
Edge through `app/scripts/ui-shots.ps1 -Start` (1280x800, then `-Size 960x600`); test accounts only; put the definitive stack
back at the end (`deploy/stop-local.ps1`, `deploy/start-local.ps1`).

1. Login card, fresh profile: opens on "Criar conta"; order server → invite (placeholder "Está na mensagem do convite") →
   username + hint → "Senha (pelo menos 8 caracteres)" → "Repita a senha".
2. Over CDP (`Input.insertText`, no OS input): `joão` → hint turns `--danger` at once; `ab` + blur → bad; `admin` + blur →
   "Esse nome de usuário é reservado."; a 7-char password + blur → "A senha precisa ter de 8 a 128 caracteres."; a
   different repeat → "As senhas não são iguais.". Check `aria-invalid` and `aria-describedby` on the inputs.
3. Submit with a problem → banner text, and no `/api/auth/register` request in the network log.
4. "Entrar" (after a login with `e2e-member` and a logout): the "Recebeu um convite? Criar conta" line under the button; its
   button opens "Criar conta" with the focus in the first empty of server/invite, else username. "Entrar" shows no hints,
   no repeat.
5. At 960x600: record whether the "Criar conta" submit is in view without scrolling
   (`getBoundingClientRect().bottom <= innerHeight`), with and without the server field. If not, the spec's fallback is to
   accept the scroll (user decides later).
6. Invites card as `e2e-admin`: form first (1 / 168), the hint with `http://127.0.0.1:<port>`, list newest first; a new
   invite shows on top; an expired row's "Copiar convite" is disabled.
7. "Copiar convite" over CDP: "Copiado" shows; read the clipboard (`Browser.grantPermissions` `clipboardReadWrite`, then
   `navigator.clipboard.readText()`) and compare with the spec's layout; if the headless clipboard refuses, record it and
   rely on `invite-message.test.ts`.

## For the user

- Review the spec's provisional decisions (texts, first-start tab, "Repita a senha", form first, defaults 1 / 168 h).
- Publish `docs/releases-repo/README.md` as the README of `jpst-dev/nightjar-releases` before the first invite message goes
  out (the message links to it). It was re-read against the final texts: no change needed.
- Decide whether `deploy/release.ps1` `--notes "Nightjar $Version"` becomes
  `--notes "Nightjar $Version — como instalar e entrar: https://github.com/jpst-dev/nightjar-releases#readme"` (not done).
- Merge, the release, and the real install on a friend's clean PC (audit N3).
- Merge note: `feature/listen-only` also edits `app/src/copy.ts`; this branch only touched the `login` and `admin.invites`
  sections, and appended one section at the end of `CLAUDE.md`.

## Review fixes (2026-11-14, after the manager's review; nothing blocking)

| # | Commit | What |
|---|---|---|
| 7 | `c040ab9` refactor(app): RELEASES_URL in a plain module | `app/src/update/releases.ts`; `UpdateNotice.tsx` and `invite-message.ts` import it (closes the known item about pulling the component's imports) |
| 3 | `a093632` docs: neutral username example in the friend guide | `docs/releases-repo/README.md`: `jose` / `josé`. Internal docs and tests keep their examples (not public) |
| 5, 6 | `546f32a` feat(app): judge sign-up rules before any request; ask for the repeat | `accountFormError` in `boot.ts` (all rules but the invite one; `validateAuthForm` builds on it); `LoginScreen` runs it before `checkServer()`, so a broken rule sends no `GET /api/setup` and no register; an empty repeat says `copy.login.repeatMissing` ("Repita a senha.") |
| 2 | `cbb4de6` fix(app): sign-up hints beside their labels, as live regions | each field is a `.field-group` (label + hint sibling); hints have `aria-live="polite"` and stay mounted on "Criar conta" (empty while silent: `.field-hint:not(:empty)` takes the 5 px / 3 px spacing). Closes the `<p>`-in-`<label>` known item |
| 1, 4 | `75d9684` fix(app): an invite that expires on screen can no longer be copied | `copyInviteMessage` (`invite-message.ts`) re-checks `expires_at` at click time (`copy.admin.invites.copyExpired`: "Esse convite venceu. Gere um novo.") and reports a clipboard failure; `InviteList` extracted and exported from `AdminPage.tsx`; the invites card re-renders every 30 s (`INVITE_TICK_MS`) so an expiring row turns "vencido" and disabled |

Tests added: `LoginScreen.test.tsx` (static markup: first-start tab and field order, hints as siblings with `aria-live`,
saved address on "Entrar" with the invite line and no rules); `AdminPage.test.tsx` (`InviteList`: "Copiar convite" label,
newest first, `disabled` on an expired row, "Copiado", loading/empty); `invite-message.test.ts` (expired refused without a
write, clipboard failure, the whole message written); `boot.test.ts` (`accountFormError`, empty repeat).

RED lines:

```text
 FAIL  src/boot.test.ts > validateAuthForm > register_empty_repeat_asks_for_it
AssertionError: expected 'As senhas não são iguais.' to be undefined // Object.is equality
TypeError: accountFormError is not a function
TypeError: copyInviteMessage is not a function
Error: Element type is invalid: expected a string (for built-in components) or a class/function (for composite components) but got: undefined.
 FAIL  src/ui/LoginScreen.test.tsx > LoginScreen > hints sit beside their labels, tied by aria-describedby and live
```

(One more LoginScreen failure in that first run was a bug in the test itself, an HTML-escaped `</button>` in the
lookup. The test was fixed, not the code.)

Checks after the fixes (verbatim):

- `npm run check`: `Test Files  108 passed (108)` / `Tests  1630 passed (1630)` (exit 0)
- `npm run build`: `✓ built in 294ms` (exit 0; the pre-existing chunk-size warning only)
- `node design/tools/contrast.mjs --css app/src/theme/tokens.css`: exit 0, `ok    5.01  (min 4.5)  danger on panel`
- Guide scan (`ts\.net`, dotted IPs, `joao`/`joão`) over `docs/releases-repo/README.md`: no match.

Notes:

- With a bad server address *and* a broken rule, the banner now shows the rule first (the address is checked only after the
  rules pass). Login with empty fields also sends nothing now (it used to `GET /api/setup` first).
- For QA: also check that a screen reader (or the accessibility tree over CDP) announces the hint changes, and that the
  empty password/repeat hints add no visible gap at 960x600.

## QA and visual check (2026-11-14)

Run by a QA agent (the user away), on `0ca6460`. No product code changed. Headless only: the worktree's
`app/scripts/ui-shots.ps1` (temporary Edge profiles, sounds dry-run, updater off), driven over CDP with DOM-level calls
(native value setter + `input` event, `focus()`/`blur()`, element `.click()`); no OS input, no real account, no sound or
toast. Screenshots stayed outside the repo (`%TEMP%\nightjar-qa-friend-kit\`).

### Stack switch (backend only; LiveKit and `tailscale serve` untouched)

- 18:03:24 pre-check: established links on 7880/8443/3100 were only the definitive backend's own link to LiveKit
  (`backend` pid 2908 ↔ `livekit-server` pid 29040); no 100.x remote, no `patio.exe`. Port 1420 free; no
  `patio-ui-shots\pids.json`.
- 18:03:38 stopped the definitive backend (pid 2908, `--config backend\config.local.toml`).
- 18:03:39 started the test backend, pid 36000 (`--config backend\config.e2e.local.toml`, the main checkout's debug
  binary, hidden, logs `%TEMP%\nightjar-stack-logs\qa-friendkit-e2e-20261114-180339.*`): `listening on 127.0.0.1:3100`.
- Headless runs: 1280x800 (vite pid 37832, Edge pid 1012), then 960x600 (vite pid 28752, Edge pid 16328); both stopped
  with `ui-shots.ps1 -Stop`.
- 18:11:00 stopped the test backend (pid 36000). 18:11:01 started the definitive backend, **pid 3416**
  (`--config backend\config.local.toml`, logs `%TEMP%\nightjar-stack-logs\definitive-20261114-181101.*`): log line
  `INFO backend: listening on 127.0.0.1:3100`; `GET /api/setup` answered `needs_first_user: False`. Ports 1420 and 9231
  free afterwards.

### Checks (verbatim)

- `npm run check` (from `app/`): `Test Files  108 passed (108)` / `Tests  1630 passed (1630)` (exit 0)
- `npm run build` (from `app/`): `✓ built in 274ms` (exit 0; only the pre-existing `(!) Some chunks are larger than 500 kB`)
- `node design/tools/contrast.mjs --css app/src/theme/tokens.css` (worktree root): exit 0, `ok    5.01  (min 4.5)  danger on panel`

### Steps ("For QA" 1–7 and the review-fix additions)

| Step | Result | What was seen |
|---|---|---|
| 1 First start | pass | A fresh profile opens on "Criar conta" (`aria-selected`). Order: server (placeholder `meu-pc.tailnet.ts.net`) → invite (placeholder "Está na mensagem do convite") → Usuário + rule hint → "Senha (pelo menos 8 caracteres)" → "Repita a senha" → submit. |
| 2 Live hints | pass | `joão`: hint `field-hint bad` (`rgb(240, 73, 92)`) and `aria-invalid="true"` at once, no blur. `ab`: silent while focused; bad after the blur. `admin` and `Admin` + blur: "Esse nome de usuário é reservado.". 7-char password: silent while focused; after the blur "A senha precisa ter de 8 a 128 caracteres." (8 chars clears it). Repeat: shorter and focused → silent; same length and different → "As senhas não são iguais." at once; shorter + blur → the same text; a match clears it. Empty repeat after a blur: no hint (only the submit asks for it). |
| 2 a11y tree | pass | `Accessibility.getPartialAXTree`: Usuário `describedby="reg-user-hint"`, description = the rule text, `invalid="true"`; password and repeat get `describedby` and their hint as description only while a hint shows. The three hints are `paragraph`, `live="polite"`, `relevant="additions text"`, mounted (empty) on "Criar conta". See finding 2 for what is not announced. |
| 3 No request on a bad submit | pass | A `fetch` wrapper installed right before each click plus `performance.getEntriesByType('resource')`: `joão`, `ab`, `Admin`, 7-char password, mismatch, empty repeat and empty fields all sent **nothing** (no `/api/setup`, no `/api/auth/register`). Banners: the `invalid_username` text, "Esse nome de usuário é reservado.", "A senha precisa ter de 8 a 128 caracteres.", "As senhas não são iguais.", "Repita a senha.", "Preencha usuário e senha.". Positive control: a valid form with a bad invite did send `/api/auth/register` (both detectors saw it; banner "Convite inválido, usado ou vencido."). |
| 4 "Entrar" + switch | pass | After an `e2e-member` login and "Sair": "Entrar" with the saved-server line, no hints (`.field-hint` count 0), no repeat, no `aria-describedby`, `current-password`; "Recebeu um convite? Criar conta" centred under the button. Its button opens "Criar conta" and focuses: the invite (saved server, invite empty); Usuário (invite filled); Endereço do servidor (after "Trocar" with the field emptied). |
| 5 960x600 submit in view | **fail (fallback applies)** | `getBoundingClientRect().bottom <= innerHeight`: first start (server field) 649 > 600, gate overflow 72 px; saved server 614 > 600, overflow 37 px; "Entrar" 502, fits. Worst seen: three-line banner + red username hint, overflow 150 px; all three hints red, 113 px. The spec's fallback (accept the scroll) applies; the user decides. Empty password/repeat hints add no gap (height 0, `margin-top: 0px`; a `.field-group` measures 54 px with a silent hint, 75 px with one line). See finding 1. |
| 6 Invites card | pass | As `e2e-admin`: head → form (Usos 1, Validade 168) → full-width hint `"Copiar convite" copia uma mensagem pronta para mandar: endereço do servidor (http://127.0.0.1:3100), código, link para baixar e os passos.` → list newest first. A new invite (2 uses, 1 h) showed on top ("0 de 2 usos, vence em 1 hora"). Expired row: with the page clock moved +2 h (`Date.now` override in the page), the 30 s tick turned the row "vencido" within 7 s and its "Copiar convite" `disabled` (opacity 0.45, `not-allowed`); a click wrote nothing; "Revogar" stays enabled. At 960x600 the hint wraps to two lines, no horizontal overflow. The test invite `CWV3GSJG7X` was revoked afterwards; no other invite was touched. |
| 7 "Copiar convite" | pass | "Copiado" shows, back to "Copiar convite" after about 1.5 s. Clipboard read back (`Browser.grantPermissions` `clipboardReadWrite` with no origin + `Emulation.setFocusEmulationEnabled`; with an origin only, `readText` was refused). After CRLF→LF it equals the spec block with the test values (server "Ninho de Teste", `http://127.0.0.1:3100`, `CWV3GSJG7X`, "O convite vale para 2 pessoas, até 14/11 às 19:08." for a 1 h invite made at 18:08 `America/Sao_Paulo`): 12 lines, no trailing newline. The app writes LF (741 chars, 11 `\n`); the CRLF comes from the Windows clipboard. |

Note: headless Edge on Windows uses the real OS clipboard, so step 7 replaced the PC's clipboard with the test message
(test address and a since-revoked test code). Harmless here, but a clipboard check on the user's PC overwrites their
clipboard.

### Design and UX findings

1. **should-fix** (login card, "Criar conta", 960x600 and 1280x800): the primary button is below the fold on a first start
   at the minimum size (72 px), and at the default 1280x800 a one-line banner already pushes it out of view (the roomy
   layout applies above 792 px). The `@media (max-height: 792px)` comment in `shell.css` still says the button shows "in
   every state" with a 789 px tallest case; that is no longer true. Either raise the breakpoint to the new tallest state
   (and tighten the mast at 600 px), or accept the scroll per the spec's fallback and fix the comment. The user's call.
2. **should-fix** (a11y, Usuário hint): for a forbidden character or a bad length the hint keeps its text and only turns
   `--danger`, so the "problem" signal is colour alone (the project's Banner rule is "never color alone") and the polite
   live region announces nothing (only `aria-invalid` flips). The reserved, password and repeat cases change text and are
   fine. A text change in the bad state (for example a short lead-in before the rule) would cover both.
3. **nit** (empty repeat on submit): the banner says "Repita a senha." but the repeat field gets no hint and no
   `aria-invalid`, unlike every other rule after a submit; the focus stays where it was.
4. **nit** (banner + hint duplicate): on a bad username submit, the three-line banner repeats the rule shown in red right
   under the field; it is the largest single cause of the 150 px overflow at 960x600.
5. **nit** (layout jump, 1280x800): when the username hint goes from two lines to the one-line reserved text, the gate's
   scrollbar disappears and the centred card shifts about 5 px sideways and 3 px up. `scrollbar-gutter: stable` on
   `.gate` would hold it.
6. **nit** (invite rows): "Copiado" is narrower than "Copiar convite" (about 78 vs 115 px), so the button shrinks for
   1.5 s; a `min-width` on that button would keep the row still.

In line with the spec and the house rules: the accent is never text (gold only on the primary buttons and the focus
ring), hint sizes come from `--t-xs`, no new borders, the "Recebeu um convite?" line reads like "Trocar" (muted,
underlined), and the invites hint aligns with the field labels.

## QA fixes (2026-11-14, manager's decisions on the QA findings)

| Finding | Commit | What |
|---|---|---|
| 2, 3 | `a9b692f` fix(app): sign-up hints name the problem; an empty repeat is flagged and focused | A forbidden character now reads `copy.login.usernameBadChars` ("Sem acento, espaço ou outro símbolo: …"), a bad length `copy.login.usernameBadLength` ("Precisa ter de 3 a 32 caracteres: …"): the text changes, so the polite live region announces it and the signal is not colour alone. `registerHints` takes `touched.submitted`; after a submit an empty repeat (with a password typed) gets the hint "Repita a senha." and `aria-invalid`, and `accountErrorField` sends the focus to the repeat field |
| 1, 5, 6 | `157c7d6` fix(app): steady gate scrollbar and invite copy button; accept the gate scroll | Decision 1 (orquestrador, provisional): accept the scroll; the `@media (max-height: 792px)` breakpoint is unchanged and its comment now says the button no longer shows in every state. `.gate { scrollbar-gutter: stable }`. The invite row's copy button is `.btn.copy-invite` (`min-width: 8.5em`, centred), so "Copiado" does not shrink it |
| 1, 2, 3 | `12870ca` docs: friend kit spec records the QA decisions | spec "N5": the measurement, the accepted scroll, the two new hint texts and the empty-repeat behaviour |

Left as it is (manager): finding 4, the banner repeating the rule shown under the field.

RED lines:

```text
 FAIL  src/ui/auth-rules.test.ts > auth rules > a broken username rule changes the text, not only the colour
AssertionError: expected 1 to be 3 // Object.is equality
 FAIL  src/ui/auth-rules.test.ts > auth rules > an empty repeat is flagged after a submit only
AssertionError: expected null to deeply equal { text: 'Repita a senha.', bad: true }
TypeError: accountErrorField is not a function
```

Checks after the fixes (verbatim):

- `npm run check`: `Test Files  108 passed (108)` / `Tests  1633 passed (1633)` (exit 0)
- `npm run build`: `✓ built in 410ms` (exit 0; the pre-existing chunk-size warning only)
- `node design/tools/contrast.mjs --css app/src/theme/tokens.css`: exit 0, `ok    5.01  (min 4.5)  danger on panel`

Not checked visually after these fixes (headless re-run not done here): the two longer username texts wrap to two lines
at the 380 px card width, as the rule text already did; the `8.5em` minimum (about 119 px at 14 px) was sized from QA's
115 px measurement of "Copiar convite". A quick look at both in the next headless run is enough.
