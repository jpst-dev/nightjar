# Admin password reset in the app (audit A1) — design

**Status:** Approved (orquestrador, provisional, 2026-11-14). Plan: `docs/plans/2026-11-14-plan-admin-reset.md`.

## Problem

Today a forgotten password is only `--reset-password <user>` on the server PC (audit `docs/plans/2026-11-14-ux-audit.md`,
row A1; N11). When the admin is away from that PC, a friend who forgot the password has no way back in.

## Decision (user, 2026-11-14)

The admin can reset a person's password from the app. The temporary password is shown once to the admin, with a copy button.

## Approaches considered (orquestrador, provisional, 2026-11-14)

- **A. Server generates the password, returns it once (picked).** Same generator and transaction as the CLI; the admin
  never invents a password; the server never stores it in plain text.
- B. Admin types the new password. More typing, weak passwords, and the admin has to send it anyway; no gain.
- C. One-time reset link/code the person redeems. Needs a table (migration), a redeem screen on the login page and expiry
  rules: too much for a group of friends.

## Backend (orquestrador, provisional, 2026-11-14)

- `POST /api/users/{id}/reset-password`, no body, admin only (`AdminUser` extractor: `401` without a session, `403
  forbidden` for a member). Answer `200 {"temporary_password": "..."}` (`ResetPasswordResponse`, ts-rs) with
  `Cache-Control: no-store`.
- Same password as the CLI (16 characters from `[A-Za-z0-9]`, OS RNG), hashed before the write lock; one `BEGIN IMMEDIATE`
  transaction replaces the hash and deletes all the person's sessions. The CLI and the route share the write step.
  The WebSocket session check then closes the person's connections with `4001` within 20 s (as after the CLI).
- Unknown or non-numeric id: `404 not_found`.
- **An admin's password is never reset from the app:** `409 cannot_reset_admin` (the admin's own included). An admin who
  knows the password uses Configurações → Conta; a forgotten admin password stays the CLI. Reason: one admin must not be
  able to take over another admin's account, and resetting yourself from a live session gains nothing.
- **A disabled person is refused:** `409 user_disabled` (the account cannot log in, so a temporary password helps no one;
  reactivate first). The CLI keeps working for disabled users.
- Log `password reset by admin {admin_id} for user {id}` (info). The password is never logged.
- No rate limit (admin only). No migration, no new dependency, `API_VERSION` unchanged.

## App (orquestrador, provisional, 2026-11-14)

- Administração → Usuários: each active non-admin row gets **"Redefinir senha"** (`btn`). Admin rows show no such button;
  disabled rows keep only "Reativar".
- Click → the row turns into a confirm row (like "Desativar"):
  - text: `Redefinir a senha de {nome}? A pessoa sai de todas as sessões e só entra de novo com a senha temporária.`
  - buttons: "Redefinir senha" (danger) and "Cancelar".
- Success → the row turns into a one-time result row:
  - `Senha temporária de {nome}:` then the password (monospace, selectable);
  - `Ela aparece só agora. Mande para a pessoa; ela troca em Configurações → Conta.`
  - buttons: "Copiar" ("Copiado" for 1.5 s) and "Fechar".
  - Copy failure: `Não foi possível copiar. Selecione a senha e use Ctrl+C.`
- The clipboard is written only on the "Copiar" click. "Fechar", opening another row's confirm, or leaving the page drops the
  password from the component state (it lives nowhere else: no store, no storage, no log).
- Errors (Banner in the card):
  - `404`/`405` (an older server without the route): `O servidor ainda não tem essa opção. Atualize o servidor.`
    (A `404` for an unknown id is not told apart: the list comes from the store and users are never deleted.)
  - `409 cannot_reset_admin`: `A senha de um admin não pode ser redefinida por aqui.`
  - `409 user_disabled`: `Reative a pessoa antes de redefinir a senha.`
  - anything else: the usual `adminErrorText`.
- The card hint keeps the CLI for the admin's own password:
  `Desativar encerra as sessões da pessoa e tira ela da chamada na hora. O nome continua reservado. "Redefinir senha" gera uma senha temporária para a pessoa. Esqueceu a sua senha de admin? Rode` `--reset-password` `no PC do servidor.`

## Acceptance criteria

1. An admin's `POST /api/users/{member}/reset-password` answers `200` with a 16-character alphanumeric
   `temporary_password` and `Cache-Control: no-store`; the member logs in with it, the old password fails, and the member's
   sessions are gone.
2. A member gets `403 forbidden`; no session gets `401`; an unknown id gets `404 not_found`; an admin target (self included)
   gets `409 cannot_reset_admin`; a disabled target gets `409 user_disabled`. Nothing changes on a refusal.
3. The member's open WebSocket is closed with `4001` within 20 s (existing session check).
4. The CLI `--reset-password` behaves as before (disabled users included).
5. The app shows the confirm, then the password once with "Copiar"; "Fechar" clears it; the texts above are verbatim; an
   older server shows the update text.
6. `api-types/` regenerated and committed; backend tests, clippy, fmt, `npm run check`, `npm run build` green.

## Deploy

Backend restart (new binary, no migration) and an app release, both with the user. An older app simply has no button; a newer
app on an older server shows the update text.
