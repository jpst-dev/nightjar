# New-Friend Kit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Approved (orquestrador, provisional, 2026-11-14) (the user is away; the spec's provisional decisions wait for the
user's review). Branch `feature/friend-kit`. Native execution by one developer (about 40 minutes), one commit per task.

**Goal:** "Copiar convite" copies a ready pt-BR message; the invites card puts the form first; the login card leads a
new person to "Criar conta" and shows the account rules up front, with "Repita a senha".

**Architecture:** three pure, tested modules (`ui/auth-rules.ts`, `ui/invite-message.ts`, additions to
`ui/admin-model.ts`) and the exact texts in `copy.ts`; `LoginScreen.tsx` and `AdminPage.tsx` only render them. App
only: no backend change, no migration, no server deploy, no new dependency.

**Tech Stack:** React + TypeScript, vitest (`*.test.ts` next to the code), `ui/shell.css` on the tokens.

**Spec:** `docs/superpowers/specs/2026-11-14-friend-kit-design.md` (exact texts and acceptance criteria). The guide draft
`docs/releases-repo/README.md` is already written; Task 5 only re-reads it against the final texts.

## Global Constraints

- UI text pt-BR, only in `app/src/copy.ts`; code, identifiers, commits in English. Every text below is verbatim from the
  spec.
- Styling only in `app/src/ui/shell.css`, class-based, on the tokens; no inline styles. `ui/shell-css.test.ts` stays
  green: font sizes only `var(--t-*)`/`var(--d-*)`, the accent never a text color, motion ≤ 200 ms, no border on
  in-flow elements.
- The app's rules mirror `backend/src/auth/mod.rs` exactly (3–32 chars, ASCII letters/digits and `. - _`; reserved
  `todos`/`admin`/`system`, case-insensitive; password 8–128 code points). The backend stays the authority.
- Visual checks only on the test stack (`backend/config.e2e.local.toml`, test accounts), headless Edge through
  `app/scripts/ui-shots.ps1` (temporary profiles, sounds dry run). Leave the definitive stack running at the end. Never
  touch `tailscale serve`; no input injection; no real accounts.
- Commit on the branch freely; merge, push and any change to `deploy/release.ps1` wait for the user.

## Review Focus

1. **A name with an accent or a space** ("joão", "joao silva") must be flagged while typing, before any submit. →
   Task 1: `username with accent or space is flagged at once`.
2. **Spaces around the username** must not fail the rule (the screen sends it trimmed), but the password is sent as
   typed, so the repeat must match exactly, spaces included. → Task 1: `username is judged trimmed, password as typed`.
3. **A server on a non-default port or the http test stack**: the copied address must still work when typed in
   "Endereço do servidor". → Task 3: `address keeps the port and passes a non-https origin whole`.
4. **A partly used invite** must say how many people it still lets in, not its total. → Task 3:
   `people counts the uses left`.
5. **A deadline near midnight or read in another time zone**: the date and hour must be the admin's local ones and in
   24 h. → Task 3: `deadline is local, 24 h, day/month` (fixed `timeZone` in the test).

---

### Task 1: account rules in one place

**Files:**
- Create: `app/src/ui/auth-rules.ts`, `app/src/ui/auth-rules.test.ts`
- Modify: `app/src/boot.ts:36-45` (`validateAuthForm`), `app/src/boot.test.ts:50-61`, `app/src/copy.ts` (`login`)

**Interfaces:**
- Produces:
  - `type UsernameProblem = "chars" | "length" | "reserved"`
  - `usernameProblem(raw: string): UsernameProblem | null` (judges `raw.trim()`; `chars` before `length` before
    `reserved`)
  - `passwordOk(password: string): boolean`
  - `type FieldHint = { text: string; bad: boolean } | null`
  - `registerHints(f: { username: string; password: string; repeat: string }, touched: { username: boolean; password: boolean; repeat: boolean }): { username: { text: string; bad: boolean }; password: FieldHint; repeat: FieldHint }`
  - `validateAuthForm(mode, f: { username; password; repeat: string; invite; needsFirstUser })` (new `repeat` field)
  - `copy.login`: `usernameHint`, `passwordWithRule`, `repeatPassword`, `passwordMismatch`, `invitePlaceholder`,
    `haveInvite`, `haveInviteAction` (Task 2 uses the last two and the placeholder).

- [ ] **Step 1: Add the texts to `copy.login`** (verbatim): `usernameHint: "3 a 32 caracteres: letras sem acento, números, ponto, hífen ou sublinhado."`, `passwordWithRule: "Senha (pelo menos 8 caracteres)"`, `repeatPassword: "Repita a senha"`, `passwordMismatch: "As senhas não são iguais."`, `invitePlaceholder: "Está na mensagem do convite"`, `haveInvite: "Recebeu um convite?"`, `haveInviteAction: "Criar conta"`.

- [ ] **Step 2: Write the failing tests** in `auth-rules.test.ts`:

```ts
it("username with accent or space is flagged at once", () => {
  expect(usernameProblem("joão")).toBe("chars");
  expect(usernameProblem("joao silva")).toBe("chars");
  const h = registerHints({ username: "jo", password: "", repeat: "" }, { username: false, password: false, repeat: false });
  expect(h.username).toEqual({ text: copy.login.usernameHint, bad: false }); // length waits for the blur
  expect(registerHints({ username: "joã", password: "", repeat: "" }, { username: false, password: false, repeat: false }).username.bad).toBe(true);
});
it("username limits mirror the backend", () => {
  expect(usernameProblem("ab")).toBe("length");
  expect(usernameProblem("a".repeat(33))).toBe("length");
  expect(usernameProblem("a.b-c_9")).toBeNull();
  expect(usernameProblem("a".repeat(32))).toBeNull();
  for (const r of ["todos", "Admin", "SYSTEM"]) expect(usernameProblem(r)).toBe("reserved");
});
it("username is judged trimmed, password as typed", () => {
  expect(usernameProblem("  ana  ")).toBeNull();
  expect(passwordOk("1234567")).toBe(false);
  expect(passwordOk("12345678")).toBe(true);
  expect(passwordOk("x".repeat(129))).toBe(false);
  expect(passwordOk("ção".repeat(3))).toBe(true); // 9 code points
  const h = registerHints({ username: "ana", password: "12345678 ", repeat: "12345678" }, { username: true, password: true, repeat: true });
  expect(h.repeat).toEqual({ text: copy.login.passwordMismatch, bad: true });
});
it("blur shows length, reserved and password problems", () => {
  const t = { username: true, password: true, repeat: false };
  expect(registerHints({ username: "ab", password: "", repeat: "" }, t).username).toEqual({ text: copy.login.usernameHint, bad: true });
  expect(registerHints({ username: "admin", password: "", repeat: "" }, t).username).toEqual({ text: copy.errors.byCode.reserved_username, bad: true });
  expect(registerHints({ username: "ana", password: "1234567", repeat: "" }, t).password).toEqual({ text: copy.errors.byCode.invalid_password, bad: true });
  expect(registerHints({ username: "ana", password: "", repeat: "" }, t).password).toBeNull(); // empty: the submit says "Preencha"
});
it("repeat mismatch shows after its blur or once it is as long as the password", () => {
  const no = { username: false, password: false, repeat: false };
  expect(registerHints({ username: "", password: "12345678", repeat: "1234" }, no).repeat).toBeNull();
  expect(registerHints({ username: "", password: "12345678", repeat: "12345679" }, no).repeat?.bad).toBe(true);
  expect(registerHints({ username: "", password: "12345678", repeat: "1234" }, { ...no, repeat: true }).repeat?.bad).toBe(true);
  expect(registerHints({ username: "", password: "12345678", repeat: "12345678" }, { ...no, repeat: true }).repeat).toBeNull();
});
```

  In `boot.test.ts`, add `repeat: "12345678"` to `ok` and a test `register_checks_rules_in_order`:
  `{ ...ok, username: "joão" }` → `copy.errors.byCode.invalid_username`; `{ ...ok, username: "admin" }` →
  `reserved_username`; `{ ...ok, password: "1234567", repeat: "1234567" }` → `invalid_password`;
  `{ ...ok, repeat: "x" }` → `copy.login.passwordMismatch`; `{ ...ok, repeat: "x", invite: "" }` → mismatch (repeat
  before invite); and `validateAuthForm("login", { ...ok, username: "joão", repeat: "" })` → `null` (login never judges).

- [ ] **Step 3: Run to see them fail** — from `app/`: `npx vitest run src/ui/auth-rules.test.ts src/boot.test.ts`.
  Expected: FAIL (module not found / wrong results).

- [ ] **Step 4: Implement** `auth-rules.ts` (constants `USERNAME_LENGTH = { min: 3, max: 32 }`,
  `PASSWORD_LENGTH = { min: 8, max: 128 }`, `RESERVED_USERNAMES = ["todos", "admin", "system"]`, characters
  `/^[A-Za-z0-9._-]*$/`, lengths with `[...s].length`; a comment pointing at `backend/src/auth/mod.rs`). In
  `registerHints`: username `bad` = `chars` always, `length`/`reserved` only when `touched.username`, and the reserved
  text replaces the hint; password hint only when `touched.password && password !== "" && !passwordOk`; repeat hint
  only when `repeat !== "" && repeat !== password && (touched.repeat || [...repeat].length >= [...password].length)`.
  `validateAuthForm`: missing fields first (unchanged), then for `register` only: username problem →
  `invalid_username`/`reserved_username`, `!passwordOk` → `invalid_password`, `repeat !== password` →
  `passwordMismatch`, then the invite rule (unchanged).

- [ ] **Step 5: Run the tests** — same command. Expected: PASS. (`tsc` fails in `LoginScreen.tsx` until Task 2 passes
  `repeat`; pass `repeat: password` there for now so `npm run check` stays green at this commit.)

- [ ] **Step 6: Commit** — `feat(app): mirror the account rules for live hints`.

### Task 2: the login card (default tab, invite line, field order, hints, repeat)

**Files:**
- Modify: `app/src/ui/LoginScreen.tsx`, `app/src/ui/shell.css` (gate section, ~2622-2660), `design/tools/contrast.mjs`
  (`APP_CONTRAST_CHECKS`)

**Interfaces:**
- Consumes: Task 1's `registerHints`, `validateAuthForm` (with `repeat`), the `copy.login` texts.

Purely visual wiring of tested logic: checked in Task 6, no new unit test.

- [ ] **Step 1: Default tab** — `useState<AuthMode>(initialServerUrl ? "login" : "register")`.
- [ ] **Step 2: State** — `repeat` (string) and `touched` (`{ username, password, repeat }`, set on each field's blur;
  a submit sets all three). Switching tabs clears `repeat` and `touched` with the error. `edited` stays the change
  handler.
- [ ] **Step 3: Order on "Criar conta"** — server field (or the saved-server line), then the invite field (when
  `!needsFirstUser`, placeholder `copy.login.invitePlaceholder`), username, password, repeat. "Entrar" keeps server,
  username, password.
- [ ] **Step 4: Hints (register only)** — under the username input `<p id="reg-user-hint" className={bad ? "field-hint bad" : "field-hint"}>`; password label `copy.login.passwordWithRule`, its hint `reg-pass-hint` only when `registerHints(...).password` is non-null; repeat field `copy.login.repeatPassword` (`type="password"`, `autoComplete="new-password"`), hint `reg-repeat-hint` when non-null. Each input gets `aria-describedby` for its shown hint and `aria-invalid` when `bad`. The hint `<p>` sits inside the field's `<label>` after the input.
- [ ] **Step 5: The invite line on "Entrar"** — after the submit button: `<p className="gate-switch">{copy.login.haveInvite} <button type="button" onClick={toRegister}>{copy.login.haveInviteAction}</button></p>`. `toRegister` sets the mode like the tab does, then (after render, `useEffect` on a `focusNext` flag, or `requestAnimationFrame`) focuses the first empty of the server input (when shown) and the invite input, else the username input, through refs.
- [ ] **Step 6: CSS** — `.field-hint { margin: 0; font-size: var(--t-xs); color: var(--muted); }`,
  `.field-hint.bad { color: var(--danger); }`, `.gate-switch { margin: 0; font-size: var(--t-sm); color: var(--muted); justify-self: center; }`, and add `.gate-switch button` to the `.gate-server button` and `.gate-server button:hover` selectors (underlined text button). No border, no new font size.
- [ ] **Step 7: Contrast row** — append to `APP_CONTRAST_CHECKS`:
  `{ fg: "danger", bg: "panel", min: 4.5, what: "Regra do cadastro não cumprida" }`. Run from the repo root:
  `node design/tools/contrast.mjs --css app/src/theme/tokens.css`. Expected: exit 0, the new row `ok 5.0`.
- [ ] **Step 8: Run** from `app/`: `npm run check`. Expected: all tests pass (incl. `shell-css.test.ts`), no tsc error.
- [ ] **Step 9: Commit** — `feat(app): login card leads new people to Criar conta and shows the rules`.

### Task 3: the invite message

**Files:**
- Create: `app/src/ui/invite-message.ts`, `app/src/ui/invite-message.test.ts`
- Modify: `app/src/copy.ts` (`admin.invites`)

**Interfaces:**
- Consumes: `RELEASES_URL` from `./UpdateNotice` (the one download link); `Invite` from `@api/index`.
- Produces:
  - `GUIDE_URL = "https://github.com/jpst-dev/nightjar-releases#readme"`, `TAILSCALE_URL = "https://tailscale.com/download"`
  - `inviteAddress(serverUrl: string): string`
  - `invitePeople(inv: Invite): number` (`max(0, max_uses - uses)`)
  - `inviteDeadline(expiresAtSec: number, timeZone?: string): string` (`"21/11 às 14:30"`; `Intl.DateTimeFormat("pt-BR")`, `day`/`month` `2-digit`, `hour`/`minute` `2-digit`, `hourCycle: "h23"`; `timeZone` undefined = local)
  - `buildInviteMessage(input: { serverUrl: string; serverName: string | null; invite: Invite }, timeZone?: string): string`
  - `copy.admin.invites.message(p: { serverName: string | null; address: string; code: string; people: number; until: string; download: string; guide: string; tailscale: string }): string`, plus `copyInvite: "Copiar convite"`, `hint: (address: string) => string`, and the new `copyFailed`.

- [ ] **Step 1: Add the texts** to `copy.admin.invites` (verbatim from the spec, section "N1" and "A5"):
  `copyInvite: "Copiar convite"`; `copyFailed: "Não foi possível copiar o convite. Mande o código e o endereço do servidor à mão."`;
  `hint: (address) => \`"Copiar convite" copia uma mensagem pronta para mandar: endereço do servidor (${address}), código, link para baixar e os passos.\``;
  `message(p)`: the spec's lines joined with `"\n"`; first line `Convite para o servidor "${p.serverName}" no Nightjar (voz e tela do grupo).`
  or, with `serverName === null`, `Convite para o Nightjar (voz e tela do grupo).`; people line
  `O convite vale para ${p.people} ${p.people === 1 ? "pessoa" : "pessoas"}, até ${p.until}.`. Remove the old
  `copy: "Copiar"` once Task 4 stops using it.
- [ ] **Step 2: Write the failing tests** in `invite-message.test.ts`:

```ts
const inv = (o: Partial<Invite> = {}): Invite =>
  ({ code: "K7MPQ2XRTA", created_at: 0, expires_at: 1795282200, max_uses: 1, uses: 0, ...o }) as Invite;
const TZ = "America/Sao_Paulo";

it("address keeps the port and passes a non-https origin whole", () => {
  expect(inviteAddress("https://meu-pc.tailnet.ts.net")).toBe("meu-pc.tailnet.ts.net");
  expect(inviteAddress("https://meu-pc.tailnet.ts.net:8443")).toBe("meu-pc.tailnet.ts.net:8443");
  expect(inviteAddress("http://127.0.0.1:3100")).toBe("http://127.0.0.1:3100");
  expect(normalizeServerUrl(inviteAddress("https://meu-pc.tailnet.ts.net:8443"))?.http).toBe("https://meu-pc.tailnet.ts.net:8443");
});
it("people counts the uses left", () => {
  expect(invitePeople(inv({ max_uses: 3, uses: 1 }))).toBe(2);
  expect(invitePeople(inv({ max_uses: 2, uses: 2 }))).toBe(0);
});
it("deadline is local, 24 h, day/month", () => {
  expect(inviteDeadline(1795282200, TZ)).toBe("21/11 às 14:30");
  expect(inviteDeadline(1793498700, TZ)).toBe("31/10 às 23:05"); // 02:05 UTC on 1 Nov
});
it("builds the spec's message for a named server", () => {
  expect(buildInviteMessage({ serverUrl: "https://meu-pc.tailnet.ts.net", serverName: "Os Amigos", invite: inv() }, TZ))
    .toBe(SPEC_MESSAGE); // the spec's text block, verbatim, as a template literal in the test
});
it("unnamed server and several people", () => {
  const m = buildInviteMessage({ serverUrl: "https://meu-pc.tailnet.ts.net", serverName: null, invite: inv({ max_uses: 3 }) }, TZ);
  expect(m.split("\n")[0]).toBe("Convite para o Nightjar (voz e tela do grupo).");
  expect(m).toContain("O convite vale para 3 pessoas, até 21/11 às 14:30.");
  expect(m.endsWith("\n")).toBe(false);
});
it("links come from the releases repo", () => {
  expect(RELEASES_URL.startsWith(GUIDE_URL.replace("#readme", ""))).toBe(true);
});
```

- [ ] **Step 3: Run to see them fail** — `npx vitest run src/ui/invite-message.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** `invite-message.ts`. `inviteAddress`: `new URL(serverUrl)`; `https:` → `url.host`; any
  other protocol → `url.origin`; unparsable → `serverUrl` as is. `buildInviteMessage` fills `copy.admin.invites.message`.
- [ ] **Step 5: Run** — same command. Expected: PASS (6 tests).
- [ ] **Step 6: Commit** — `feat(app): build the pt-BR invite message`.

### Task 4: the invites card

**Files:**
- Modify: `app/src/ui/admin-model.ts`, `app/src/ui/admin-model.test.ts`, `app/src/ui/AdminPage.tsx:63, 372-492`,
  `app/src/ui/AdminPage.test.tsx`, `app/src/ui/shell.css` (`.add-row`, ~2366-2400)

**Interfaces:**
- Consumes: Task 3's `buildInviteMessage`, `inviteAddress`, `copy.admin.invites.copyInvite/hint/copyFailed`.
- Produces: `INVITE_DEFAULTS = { uses: 1, hours: 168 } as const`; `invitesNewestFirst(list: Invite[]): Invite[]`
  (new array; `created_at` descending, then `code` ascending).

- [ ] **Step 1: Write the failing tests.** `admin-model.test.ts`: `invites newest first` — three invites with
  `created_at` 1, 3, 3 and codes `"B"`, `"A"`, `"C"` → order `A, C, B`; the input array is unchanged. `INVITE_DEFAULTS`
  is within `INVITE_USES`/`INVITE_HOURS`. `AdminPage.test.tsx` (render with `serverUrl="https://meu-pc.tailnet.ts.net"`):
  `invites form comes before the list` — in `card(h, "admin-invites")`, the index of `copy.admin.invites.create` is
  below the index of `copy.admin.invites.loading`; the card contains `copy.admin.invites.hint("meu-pc.tailnet.ts.net")`
  (HTML-escaped: compare with `renderToStaticMarkup(<>{text}</>)`) and `value="168"`.
- [ ] **Step 2: Run to see them fail** — `npx vitest run src/ui/admin-model.test.ts src/ui/AdminPage.test.tsx`.
- [ ] **Step 3: Implement.** `AdminPage` passes `serverUrl={p.serverUrl}` and `serverName={p.server.name}` to
  `InvitesCard`. In the card: `useState(String(INVITE_DEFAULTS.uses))` / `hours`; render order head → `<form className="add-row lead">` (uses, hours, grow, create button, then `<p className="hint full">{t.hint(inviteAddress(serverUrl))}</p>`) → error banner → `<ul className="rows">` over `invitesNewestFirst(invites)` (`useMemo`). The row button reads `t.copyInvite` (copied state `t.copied`), writes `buildInviteMessage({ serverUrl, serverName, invite: inv })`, and is `disabled` when `inv.expires_at <= now`. `copied` keeps keying on the code.
- [ ] **Step 4: CSS** — `.add-row.lead { border-radius: 0; }` and `.add-row .hint.full { flex-basis: 100%; }` (no border).
- [ ] **Step 5: Run** from `app/`: `npm run check`. Expected: all pass.
- [ ] **Step 6: Commit** — `feat(app): Copiar convite and the invite form first`.

### Task 5: docs

**Files:**
- Modify: `docs/releases-repo/README.md` (only if a final text differs), `CLAUDE.md` (project; a short "New-friend kit"
  section: spec, plan, results, the rules mirror in `ui/auth-rules.ts` must follow `backend/src/auth/mod.rs`)

- [ ] **Step 1: Re-read the guide** against the final `copy.ts` texts (tab names, "Código de convite", "Repita a
  senha", the rules, "Testar microfone", "Reiniciar e atualizar"). Check it is public-safe:
  `rg -n "ts\.net|100\.\d+\.\d+\.\d+|\d+\.\d+\.\d+\.\d+" docs/releases-repo/README.md` → no match.
- [ ] **Step 2: Commit** — `docs: friend kit notes`.

### Task 6: QA and final checks

- [ ] **Step 1: Final checks** from `app/`: `npm run check` and `npm run build` (both exit 0; paste the summary lines).
  From the repo root: `node design/tools/contrast.mjs --css app/src/theme/tokens.css` (exit 0).
- [ ] **Step 2: Test stack and headless clients** — `deploy/stop-local.ps1`, then
  `deploy/start-local.ps1 -Config backend\config.e2e.local.toml`; `app/scripts/ui-shots.ps1 -Start` (1280x800), then
  again with `-Size 960x600`. Never the definitive database; no real accounts.
- [ ] **Step 3: Login card** — fresh profile (first start): opens on "Criar conta", order server → invite → username
  (hint) → password (label with the rule) → repeat. Type `joão` (over CDP, `Input.insertText` into the headless page:
  no OS input) → the hint turns `--danger` at once; `ab` + blur → bad; `admin` + blur → the reserved text; a 7-char
  password + blur → its text; a different repeat → the mismatch text. Submit with a problem → banner, and no
  `/api/auth/register` request in the network log. On "Entrar" (after a login with `e2e-member` and a logout): the
  `Recebeu um convite?` line; its button opens "Criar conta" with the focus in the first empty field. At 960x600, record
  whether the "Criar conta" button is in view without scrolling (`getBoundingClientRect().bottom <= innerHeight`), with
  and without the server field.
- [ ] **Step 4: Invites card** — log in as `e2e-admin`; Administração → Convites: the form first (1 / 168), the hint with
  the test stack's address (`http://127.0.0.1:<port>`), the list newest first; create an invite: it shows on top.
  Click "Copiar convite" over CDP: "Copiado" shows; read the clipboard over CDP (`Browser.grantPermissions`
  `clipboardReadWrite`, then `navigator.clipboard.readText()`) and compare with the spec's layout; if the headless
  clipboard refuses, record that and rely on Task 3's test.
- [ ] **Step 5: Results** — `docs/plans/2026-11-14-plan-friend-kit-results.md`: what was built, the 960x600 measurement,
  deviations, known items, and the user's items (below). Put the definitive stack back
  (`deploy/stop-local.ps1`, `deploy/start-local.ps1`). Commit — `docs: friend kit results`.

## For the user (not done in this plan)

- Review the provisional decisions in the spec (texts, first-start tab, repeat password, form first, defaults).
- Publish `docs/releases-repo/README.md` as the README of `jpst-dev/nightjar-releases` before the first invite message
  goes out (the message links to it).
- Decide whether `deploy/release.ps1:262` `--notes "Nightjar $Version"` becomes
  `--notes "Nightjar $Version — como instalar e entrar: https://github.com/jpst-dev/nightjar-releases#readme"`
  (a release-script change: the user's call).
- Merge, the release, and the real install on a friend's clean PC (audit N3).
