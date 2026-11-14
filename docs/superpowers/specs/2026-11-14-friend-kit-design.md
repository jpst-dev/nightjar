# New-friend kit — design

Status: Approved (orquestrador, provisional, 2026-11-14). The user is away; the decisions marked
"(orquestrador, provisional, 2026-11-14)" wait for the user's review, those marked "(user, 2026-11-14)" are the user's.

Sources: UX audit `docs/plans/2026-11-14-ux-audit.md`, rows N1, N2, N4, N5 and A5; main spec "Group model" and
"Hosting → Home PC". Plan: `docs/plans/2026-11-14-plan-friend-kit.md`.

## Intent

A new friend today gets a bare invite code by hand, has to be told separately the server address, where to download,
how to get past SmartScreen and how Tailscale works, then lands on the "Entrar" tab with no hint that the invite goes
under "Criar conta", and learns the username rules ("joão" is refused) only from a failed submit. The kit makes the
admin's one click produce everything the friend needs, makes the login card lead a new person to "Criar conta", shows
the rules before the submit, and gives the group a public pt-BR guide that carries no private address.

App only. No backend change, no migration, no server deploy, no new dependency.

## Decisions

### N1 — "Copiar convite" copies a ready message

- The row button "Copiar" becomes **"Copiar convite"** (copied state "Copiado"), and copies a pt-BR message, not the
  code (orquestrador, provisional, 2026-11-14).
- The server address goes **only** in that copied message, never on a public page (user, 2026-11-14).
- The address is the one the friend types in "Endereço do servidor", taken from the app's current server origin
  (`serverUrl`): for `https:` it is the host with its port when there is one (`meu-pc.tailnet.ts.net`,
  `meu-pc.tailnet.ts.net:8443`; the login field adds `https://` by itself, `normalizeServerUrl`); any other origin
  (only the `http://127.0.0.1:<port>` dev/test stack) goes in whole (orquestrador, provisional, 2026-11-14).
- "Vale para N pessoas" counts the uses left (`max_uses - uses`). The deadline is an absolute local date and time
  (`dd/mm às hh:mm`, 24 h, the admin's time zone, no year: an invite lasts at most 30 days), because the message is
  read later than it is sent (orquestrador, provisional, 2026-11-14).
- Download link `https://github.com/jpst-dev/nightjar-releases/releases/latest` (user, 2026-11-14; the app's
  `RELEASES_URL`). The guide link `https://github.com/jpst-dev/nightjar-releases#readme` (orquestrador, provisional,
  2026-11-14: it points at the draft README below once the user publishes it).
- Tailscale by sharing the machine (node sharing): the friend makes their own free account; the admin shares the
  server machine and sends the share link separately (the app cannot know it) (user, 2026-11-14).
- Plain text: no WhatsApp markup (asterisks show up literally elsewhere), one step per line so it reads on a phone;
  WhatsApp turns the full `https://` URLs into links (orquestrador, provisional, 2026-11-14).
- An expired row (still on screen, "vencido") has its "Copiar convite" disabled (orquestrador, provisional,
  2026-11-14).
- Rejected: a `nightjar://` deep link (needs a new dependency and installer registration; out of scope, user,
  2026-11-14); copying the code plus a separate "Copiar mensagem" (two buttons per row for one job).

Exact message, server named "Os Amigos", 1 use left, deadline 21/11 14:30:

```text
Convite para o servidor "Os Amigos" no Nightjar (voz e tela do grupo).

1. Instale o Tailscale (https://tailscale.com/download) e crie uma conta grátis. Depois abra o link de compartilhamento do Tailscale que vou te mandar e aceite.
2. Baixe o Nightjar: https://github.com/jpst-dev/nightjar-releases/releases/latest
Se o Windows avisar que protegeu o computador, clique em "Mais informações" e depois em "Executar assim mesmo".
3. Abra o Nightjar, clique em "Criar conta" e preencha:
Endereço do servidor: meu-pc.tailnet.ts.net
Código de convite: K7MPQ2XRTA
4. Em Configurações → Voz e áudio, use "Testar microfone".

O convite vale para 1 pessoa, até 21/11 às 14:30.
Passo a passo: https://github.com/jpst-dev/nightjar-releases#readme
```

- With no server name (`server.name === null`) the first line is `Convite para o Nightjar (voz e tela do grupo).`
- More than one use left: `O convite vale para 3 pessoas, até 21/11 às 14:30.`
- Lines end with `\n`; no trailing newline.

### A5 — the invites card

- The form goes **above** the list: card head, then the form row, then the error banner, then the list
  (orquestrador, provisional, 2026-11-14). The list shows the **newest first** (the app sorts; the backend order
  stays), so a just-created invite is right under the form.
- Defaults stay **1 use, 168 h** (a week; the same as `invite_default_hours` in `config.example.toml`), now named
  `INVITE_DEFAULTS` in `admin-model.ts` instead of two literals. The app keeps sending both numbers; reading the
  server's `invite_default_hours` would need a new route (backend change, not worth it) (orquestrador, provisional,
  2026-11-14).
- Under the form, one full-width hint line that also shows the admin the address the message will carry:
  `"Copiar convite" copia uma mensagem pronta para mandar: endereço do servidor (meu-pc.tailnet.ts.net), código, link para baixar e os passos.`
- The copy-failure text: `Não foi possível copiar o convite. Mande o código e o endereço do servidor à mão.`

### N4 — the login card leads a new person to "Criar conta"

- First start (no saved server address, `initialServerUrl === null`) opens on **"Criar conta"**; with a saved
  address (a logout, an expired session) it opens on "Entrar", as today (orquestrador, provisional, 2026-11-14).
- On the "Entrar" tab, under the submit button, one line: `Recebeu um convite?` followed by a text button
  `Criar conta` (underlined, like "Trocar"). It switches to "Criar conta" and moves the focus to the first empty of
  "Endereço do servidor" (when shown) and "Código de convite", else "Usuário" (orquestrador, provisional, 2026-11-14).
- On "Criar conta" the invite field moves up, right under the server address, in the message's order (address, code,
  then the account). Its placeholder: `Está na mensagem do convite` (orquestrador, provisional, 2026-11-14).

### N5 — rules up front, and "Repita a senha"

- One source in the app for the rules, mirroring `backend/src/auth/mod.rs` (`validate_username`,
  `validate_password`): username (trimmed) 3–32 characters, only ASCII letters, digits, `.`, `-`, `_`; `todos`,
  `admin`, `system` reserved (any letter case); password 8–128 characters (code points, the backend's
  `chars().count()`). Module `app/src/ui/auth-rules.ts`, tested; `validateAuthForm` uses it for "Criar conta" only
  ("Entrar" never judges a username: the server decides) (orquestrador, provisional, 2026-11-14).
- Shown up front on "Criar conta" only:
  - under "Usuário", always: `3 a 32 caracteres: letras sem acento, números, ponto, hífen ou sublinhado.`
  - the password label reads `Senha (pelo menos 8 caracteres)` (no extra line, to save height).
- Live check (orquestrador, provisional, 2026-11-14), so "joão" is caught while typing but nobody sees red after two
  letters:
  - a forbidden character marks the username hint as a problem at once;
  - a length problem shows only after the field lost the focus once (or after a submit);
  - a reserved name swaps the hint for `Esse nome de usuário é reservado.` once the field lost the focus;
  - the password shows `A senha precisa ter de 8 a 128 caracteres.` under its field after it lost the focus, while
    out of range;
  - a problem is `--danger` text (5.01:1 on `--panel`, a new contrast-gate row) plus `aria-invalid` on the input;
    hints are tied to their inputs with `aria-describedby`.
- **"Repita a senha"** is added on "Criar conta" (first account included), because a friend has no way to reset a
  forgotten password from the app; a typo at sign-up would lock them out until the admin runs `--reset-password`
  (orquestrador, provisional, 2026-11-14). Mismatch text, under the field: `As senhas não são iguais.`, shown once
  the repeat field lost the focus, or as soon as it is at least as long as the password and differs. No "show
  password" toggle (another control and an icon for the same job).
- A submit with a broken rule shows the existing server texts in the banner and sends nothing: `invalid_username`,
  `reserved_username`, `invalid_password` from `copy.errors.byCode`, and the new `copy.login.passwordMismatch`. Order:
  missing fields, username, password, repeat, invite.
- Height: the "Criar conta" tab grows by one hint line and one field. At the 960x600 minimum the gate already scrolls
  (`.gate { overflow: auto }`); the QA step measures whether the submit button is in view and the results say so. If
  it is not, the fallback (orquestrador, provisional) is to accept the scroll, not to cut the hints; the user decides
  later.
  - Measured by QA (2026-11-14): at 960x600 a first start overflows by about 72 px (37 px with a saved server; "Entrar"
    fits), and at 1280x800 a one-line banner already pushes the button below the fold. **Decided: accept the scroll**;
    the `@media (max-height: 792px)` breakpoint stays, and its comment in `shell.css` now says so (orquestrador,
    provisional, 2026-11-14). `.gate` keeps a stable scrollbar gutter, so the card does not jump sideways.
- A broken username rule changes the hint's text, not only its colour (so the live region announces it and the signal
  is never colour alone): a forbidden character reads
  `Sem acento, espaço ou outro símbolo: só letras sem acento, números, ponto, hífen ou sublinhado.`, a bad length
  `Precisa ter de 3 a 32 caracteres: letras sem acento, números, ponto, hífen ou sublinhado.` An empty repeat after a
  submit gets its own hint `Repita a senha.` with `aria-invalid`, and the focus moves to it (orquestrador, provisional,
  2026-11-14, after QA).

### N2 — a public pt-BR guide

- The guide is a draft README for the public releases repo `jpst-dev/nightjar-releases`, kept here as
  `docs/releases-repo/README.md`; the user publishes it (user, 2026-11-14). It has no IP, no tailnet or machine name and
  no real names (user, 2026-11-14); the address and code always come from the invite message.
- Content: what Nightjar is (one line); what the friend receives; Tailscale by machine share; download; SmartScreen
  ("Mais informações" → "Executar assim mesmo"); first login with the invite and the rules; "Testar microfone" in
  Configurações → Voz e áudio; updates; common problems; help = the person who invited you. Nothing is promised about
  Defender (user, 2026-11-14).
- Proposed, **for the user to decide** (not done here): `deploy/release.ps1` `--notes` from `"Nightjar $Version"` to
  `"Nightjar $Version — como instalar e entrar: https://github.com/jpst-dev/nightjar-releases#readme"`.

## Acceptance criteria

- [ ] "Copiar convite" puts the exact message above on the clipboard (address from the current origin, uses left,
      local deadline, the two links); "Copiado" shows for 1.5 s as today.
- [ ] An expired row's "Copiar convite" is disabled.
- [ ] The invites card reads: head, form (1 / 168 prefilled), the hint with the address, then the list newest first.
- [ ] A first start opens on "Criar conta"; a saved address opens on "Entrar" with the `Recebeu um convite?` line;
      its button switches tabs and moves the focus as above.
- [ ] "Criar conta" order: server (or the saved-server line), invite, username + hint, password (label with the rule),
      repeat; first account: same without the invite.
- [ ] Typing `joão` marks the username hint at once; `ab` only after the blur; `Admin` shows the reserved text after
      the blur; a 7-character password shows its text after the blur; a different repeat shows the mismatch text.
- [ ] A submit with any of those shows the banner text and makes no request.
- [ ] "Entrar" is unchanged apart from the new line (no rule hints, no repeat, username not judged).
- [ ] `npm run check` and `npm run build` pass in `app/`; `shell-css.test.ts` stays green (font sizes from tokens,
      accent never text, no border on in-flow elements); the contrast gate passes with the new row.
- [ ] `docs/releases-repo/README.md` has no IP, no `ts.net` name and no real names.

## Non-goals

- `nightjar://` deep links, DMs, anything mobile (user, 2026-11-14).
- A password reset in the app (audit A1), a second moderator (A2), the friend-PC install test (N3) and the tray notice
  (N10): separate items.
- Changing `deploy/release.ps1` (proposed above; the user's call).
- A route for the server's invite defaults; days instead of hours in the form.

## Checks

- Unit (vitest): `auth-rules.test.ts` (rules, live hints), `boot.test.ts` (`validateAuthForm` order and texts),
  `invite-message.test.ts` (address, people, deadline in a fixed time zone, whole message both ways),
  `admin-model.test.ts` (newest first), `AdminPage.test.tsx` (form before the list, button label).
- From `app/`: `npm run check`, `npm run build`; `node design/tools/contrast.mjs --css app/src/theme/tokens.css`
  (a row is added; tokens do not change).
- Visual, headless, test stack only (`app/scripts/ui-shots.ps1 -Start`, 1280x800 and 960x600): the login card on both
  tabs (first start and saved address), the hints in their problem state, the invites card; the copied message read
  back over CDP when the headless clipboard allows it.
