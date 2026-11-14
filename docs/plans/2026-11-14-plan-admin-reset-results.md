# Admin password reset (audit A1) — results

Plan `docs/plans/2026-11-14-plan-admin-reset.md`; spec `docs/superpowers/specs/2026-11-14-admin-reset-design.md` (both
approved by the orquestrador, provisional, 2026-11-14). Branch `feature/admin-reset` from `main` `ef1dd05`. Not merged,
not deployed.

## Commits

- `0445d30` docs: admin password reset design and plan (audit A1)
- `2969b0c` feat(backend): admin resets a member's password (POST /api/users/{id}/reset-password)
- `df45ce6` feat(app): admin model resets a password and names its errors
- `bd38076` feat(app): "Redefinir senha" on member rows shows the temporary password once
- this file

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

## Known items

- The WebSocket close (`4001` within 20 s) after the route is not tested separately: the route uses the same
  `replace_password` step as the CLI, whose close is covered by `tests/ws_sessions.rs::reset_password_closes_all_sockets`.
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
