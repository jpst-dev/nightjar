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
