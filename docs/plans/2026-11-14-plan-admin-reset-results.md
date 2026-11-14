# Admin password reset (audit A1) — results

Plan `docs/plans/2026-11-14-plan-admin-reset.md`; spec `docs/superpowers/specs/2026-11-14-admin-reset-design.md` (both
approved by the orquestrador, provisional, 2026-11-14). Branch `feature/admin-reset` from `main` `ef1dd05`. Not merged,
not deployed.

## Commits

- `0445d30` docs: admin password reset design and plan (audit A1)
- `2969b0c` feat(backend): admin resets a member's password (POST /api/users/{id}/reset-password)
- `df45ce6` feat(app): admin model resets a password and names its errors
- `bd38076` feat(app): "Redefinir senha" on member rows shows the temporary password once
- `6499def` docs: admin password reset results
- review fixes (final review, 2026-11-14): see "Review fixes" below

## RED lines (before the code)

Backend (`cargo test --test users reset`):

```
test admin_resets_member_password ... FAILED
test reset_password_route_refusals ... FAILED
thread 'admin_resets_member_password' (5556) panicked at tests\users.rs:514:5:
  left: 404
 right: 200
thread 'reset_password_route_refusals' (8392) panicked at tests\users.rs:550:5:
  left: 404
 right: 403
test result: FAILED. 3 passed; 2 failed; 0 ignored; 0 measured; 19 filtered out; finished in 2.21s
```

App model (`npx vitest run src/ui/admin-model.test.ts`):

```
TypeError: resetPasswordErrorText is not a function
 Test Files  1 failed (1)
      Tests  4 failed | 36 passed (40)
```

App UI (`npx vitest run src/ui/AdminPage.test.tsx`):

```
 FAIL  src/ui/AdminPage.test.tsx > AdminPage users card > only a member's row offers Redefinir senha; the hint keeps the CLI for the admin
AssertionError: expected '<li class="r user"><div class="main">…' to contain '>Redefinir senha</button>'
 FAIL  src/ui/AdminPage.test.tsx > AdminPage users card > the result row shows the password once, with Copiar and Fechar
Error: Element type is invalid: expected a string (for built-in components) or a class/function (for composite components) but got: undefined. ...
      Tests  2 failed | 10 passed (12)
```

## Checks (final, `CARGO_TARGET_DIR = <main checkout>\backend\target\agent`)

- `cargo test --manifest-path backend/Cargo.toml`: every binary `ok`, no failure (lib `226 passed`; `tests/users.rs`
  `24 passed`).
- `cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings`:
  `Finished \`dev\` profile [unoptimized + debuginfo] target(s) in 9.02s`
- `cargo fmt --manifest-path backend/Cargo.toml --check`: exit 0.
- `api-types/` regenerated (`$env:UPDATE_API_TYPES="1"; cargo test --test api_types`): new `ResetPasswordResponse.ts`,
  `index.ts` export line; `api_types_are_up_to_date` passes.
- `npm run check` (app): `Test Files  108 passed (108)`, `Tests  1639 passed (1639)`.
- `npm run build` (app): `✓ built in 335ms` (the usual chunk-size warning only).

## What was built

- Backend: `POST /api/users/{id}/reset-password` (`users::reset_password_by_admin`, `AdminUser`), `200
  {"temporary_password": "..."}` with `Cache-Control: no-store`. `404 not_found` for an unknown/non-numeric id, `409
  cannot_reset_admin` for any admin (self included), `409 user_disabled` for a disabled person. The CLI and the route share
  `new_temp_password` (hash before the write lock) and `replace_password` (hash replaced + sessions deleted, inside one
  `BEGIN IMMEDIATE`). Log `password reset by admin {admin_id} for user {id}`; the password is never logged; the response
  type's `Debug` redacts it.
- App: `AdminApi.resetPassword(id)`, `resetPasswordErrorText`; in Usuários, "Redefinir senha" on active non-admin rows, a
  confirm row, then `ResetResultRow` (password in `.code`, "Copiar"/"Copiado", "Fechar"). The password lives only in
  `UsersCard` state; "Fechar", opening any other confirm, or leaving the page drops it. Clipboard only on "Copiar".
- Texts (pt-BR, verbatim, `copy.admin.users`): as in the spec's "App" section; the hint now reads
  `Desativar encerra as sessões da pessoa e tira ela da chamada na hora. O nome continua reservado. "Redefinir senha" gera uma senha temporária para a pessoa. Esqueceu a sua senha de admin? Rode --reset-password no PC do servidor.`

## Deviations from the plan

- Handler named `reset_password_by_admin` (plan: `reset_password_route`).
- `useAction().run` in `AdminPage.tsx` takes an optional error-text mapper (default `adminErrorText`) so the reset maps
  `404`/`405`/`409` to its own texts. Same file, no new pattern.
- CSS: two rules for `.r.reset-result` (the note takes its own line). No new token, no border, no motion.

## Review fixes (final review, 2026-11-14)

- Criterion 5 is now tested on state: the users card's transitions are the pure reducer `usersPanel` (`admin-model.ts`,
  used by `UsersCard` through `useReducer`): "ask" (any confirm drops a shown password), "cancel", "disabled",
  "reset_done", "close_result" ("Fechar"), "copied"/"copy_expired", and "active" (the confirm or result of a person who
  left the active list, i.e. disabled meanwhile, is dropped; an unchanged list returns the same object).
  `copyResetPassword` maps a refused clipboard to `Não foi possível copiar. Selecione a senha e use Ctrl+C.`
  RED: `TypeError: usersPanel is not a function`, `Tests  11 failed | 40 passed (51)`. A mutation check (keeping the
  result on "ask", never dropping it on "active") fails `another row's confirm drops the shown password` and
  `the result is dropped when its person leaves the active list (disabled meanwhile)`.
- Criterion 3: `tests/ws_sessions.rs::admin_reset_route_closes_all_sockets` calls the route and expects `4001` on both of
  the member's sockets within 25 s (the session check, `ws/mod.rs::session_gone_later_closes_4001`'s path). It passed on
  first run: a characterization test, not a RED one.
- "Copiar" takes the focus when the result row mounts; its label sits in `<span aria-live="polite">` ("Copiar" →
  "Copiado"); the password itself is never in a live region (a test counts one `aria-live`).
- `ResetPasswordResponse` derives only `Serialize, TS` (no `Deserialize`, no `Clone`); `.reset-pw { user-select: text; }`.
- Checks after the fixes: `cargo test` every binary `ok` (lib `226 passed`; `ws_sessions` `5 passed ... finished in
  23.99s`); clippy `Finished \`dev\` profile [unoptimized + debuginfo] target(s) in 7.38s`; `fmt --check` exit 0;
  `api-types/` unchanged by the derive trim; `npm run check` `Test Files  108 passed (108)`, `Tests  1650 passed (1650)`;
  `npm run build` `✓ built in 364ms`.

## Known items

- Windows clipboard history (Win+V), when the person has it on, keeps the copied temporary password after the app drops
  it; the app cannot clear that history. It stops working at the member's first password change.
- Left for the user's queue (review, 2026-11-14): the password stays on screen while the admin shares the screen; the
  pre-existing login race named in that review. The wasted hash on a refused request stays too.
- A `404` for an unknown id shows the "Atualize o servidor" text too (the list comes from the store; users are never deleted).
- If the person is disabled while the result row is shown, the row leaves the active list but the password stays in the
  card's state until "Fechar"/another confirm/leaving the page.
- Not seen in a real window or headless yet (no visual check run here).

## For QA (headless, test stack only)

1. Start the test stack (`deploy\start-local.ps1 -Config backend\config.e2e.local.toml`, this branch's backend binary) and
   `app/scripts/ui-shots.ps1 -Start` on vite; log in as the e2e admin (`backend/scripts/e2e.ps1` for tokens).
2. Administração → Usuários: the admin row has no "Redefinir senha"; a member row has it (rows wrap at 960 px).
3. Click it: the confirm text; "Cancelar" returns the row; "Redefinir senha" shows the result row with 16 characters,
   the once-only note, "Copiar" (→ "Copiado" for 1.5 s) and "Fechar" (row back to normal; the password gone).
4. The member's second client is logged out within 20 s (`4001`); logging in with the temporary password works.
5. Against the current `main` backend (no route): the Banner reads `O servidor ainda não tem essa opção. Atualize o servidor.`
6. Switch back to the definitive stack at the end.

## Deploy (with the user)

- Backend: new binary and restart; no migration, no config change (`--backup-now` optional, nothing to migrate).
- App: next release (`deploy/release.ps1`, by the user). An older app has no button; this app on an older server shows the
  update text.

## QA visual (2026-11-14)

Headless (`ui-shots.ps1 -Start -Clients 2`, 1280x800 and 960x600), test stack, branch `qa/combined` (`85c8cee`), backend
`backend\target\agent\debug\backend.exe`. Screenshots in `C:\Users\JOOTEI~1\AppData\Local\Temp\claude\c52ebde6d5acac8f\ac476760-236b-4bab-b7aa-f986f4a80510\scratchpad` (`ar-*.png`).

- Admin row has no "Redefinir senha" (its "Desativar" is disabled); the three member rows have it: pass (`ar-1-rows.png`).
- Rows wrap at 960x600 (admin and `@e2e-member` rows on two lines, nothing cut): pass (`ar-6-960-rows.png`).
- Confirm text "Redefinir a senha de Membro Mariana Albuquerque? A pessoa sai de todas as sessões e só entra de novo com a
  senha temporária.", "Redefinir senha" + "Cancelar"; "Cancelar" returns the row: pass (`ar-2-confirm.png`).
- Result row: 16 characters, once-only note, "Copiar" / "Fechar"; focus on "Copiar" after a real (CDP mouse) click: pass
  (`ar-3-result.png`).
- "Copiar" with `navigator.clipboard.writeText` stubbed over CDP (the real clipboard never touched): one write of the
  16-character password, label "Copiado", back to "Copiar" after ~1.5 s: pass.
- "Fechar": result row gone, the member row back to normal, password no longer in the DOM: pass.
- Member's second client: back on the login screen with "Sua sessão terminou. Entre de novo." within the 25 s wait; old
  password `401`; the temporary password logs in: pass.
- Nit: focus goes to `<body>` when the confirm opens and after "Fechar" (after "Cancelar" it landed on "Remover nome" of
  the same row). Same as the existing confirm rows (no focus handling there); keyboard users lose their place.
- Not checked: step 5 (old backend without the route, Banner text).
- Restore: the member was reset twice (the first "Fechar" check clicked the page's own "Fechar" by mistake); each time the
  temporary password went through `POST /api/me/password` back to the e2e password. `backend/scripts/e2e.ps1` gives both
  tokens at the end.
