# Admin Password Reset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Approved (orquestrador, provisional, 2026-11-14).

**Goal:** The admin resets a member's password from Administração → Usuários and sees the temporary password once, with "Copiar" (audit A1).

**Architecture:** A new admin route `POST /api/users/{id}/reset-password` in `backend/src/users.rs` shares the write step (hash replaced, sessions deleted, one `BEGIN IMMEDIATE`) with the CLI `reset_password`. It returns `ResetPasswordResponse { temporary_password }` with `Cache-Control: no-store`. The app adds `AdminApi.resetPassword` and `resetPasswordErrorText` (admin-model) and a confirm row plus a one-time result row in `UsersCard`.

**Tech Stack:** Rust (axum, sqlx/SQLite, ts-rs), React + TypeScript (vitest).

**Spec:** `docs/superpowers/specs/2026-11-14-admin-reset-design.md`.

**Branch / worktree:** `feature/admin-reset` in `.claude/worktrees/admin-reset`.

## Global Constraints

- UI text in pt-BR exactly as in the spec, in `copy.admin.users`; code, logs and commits in English; commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No new dependency, no migration, no new crate feature; `API_VERSION_*` stays `1`.
- Errors are `{"code": "..."}`; read-then-write transactions use `BEGIN IMMEDIATE`; the password is never logged.
- Regenerate types with `$env:UPDATE_API_TYPES="1"; cargo test --test api_types` from `backend/`, then unset it.
- Backend builds with `CARGO_TARGET_DIR = <main checkout>\backend\target\agent`.
- Files out of scope: `Shell.tsx`, `app/src/voice/*`, `Home.tsx`.

## Task 1: Backend route (TDD)

**Files:** `backend/src/api.rs`, `backend/src/users.rs`, `backend/src/lib.rs`, `backend/tests/users.rs`, `api-types/ResetPasswordResponse.ts`.

- [ ] Step 1: tests in `backend/tests/users.rs`:
  - `admin_resets_member_password`: `200`, `Cache-Control: no-store`, 16 alphanumeric chars, login with it `200`, old password `401`, sessions of the member `0` before the new login, and the admin's own session still valid.
  - `reset_password_route_refusals`: member caller `403 {"code":"forbidden"}`; no token `401`; unknown id `404 {"code":"not_found"}`; non-numeric id `404`; admin target (self) `409 {"code":"cannot_reset_admin"}`; disabled member `409 {"code":"user_disabled"}`; the refused targets' hashes unchanged.
- [ ] Step 2: run `cargo test --test users reset` → RED (route missing: 404 / 405).
- [ ] Step 3: `ResetPasswordResponse` in `api.rs` (+ `export_all`); `users::reset_password_route` handler; shared `replace_password(tx, id, hash)` used by the CLI path; route in `lib.rs`.
- [ ] Step 4: tests GREEN; regenerate `api-types/`; full backend tests, clippy, fmt. Commit.

## Task 2: App model (TDD)

**Files:** `app/src/ui/admin-model.ts`, `app/src/ui/admin-model.test.ts`, `app/src/copy.ts` (admin.users only).

- [ ] Step 1: tests: `resetPassword(4)` posts `/api/users/4/reset-password` with no body and returns the password string; `resetPasswordErrorText` maps `404` and `405` to `serverTooOld`, `cannot_reset_admin` and `user_disabled` to their texts, other errors to `adminErrorText`.
- [ ] Step 2: `npx vitest run src/ui/admin-model.test.ts` → RED.
- [ ] Step 3: implement; GREEN. Commit.

## Task 3: Users card UI

**Files:** `app/src/ui/AdminPage.tsx`, `app/src/ui/AdminPage.test.tsx`, `app/src/copy.ts`, `app/src/ui/shell.css` (only if needed).

- [ ] Step 1: static-markup tests: a non-admin active row has "Redefinir senha", an admin row has none; the exported `ResetResultRow` shows the name, the password, the once-only note, "Copiar" and "Fechar"; the hint names "Redefinir senha" and still `--reset-password`.
- [ ] Step 2: RED, then implement: `UsersCard` state `mode: {kind: "disable" | "reset", id} | null` and `result: {id, name, password} | null`; confirm row; result row; copy on click only; "Fechar" sets `result` to null; opening any confirm clears `result`.
- [ ] Step 3: GREEN; `npm run check`, `npm run build`. Commit.

## Task 4: Results

- [ ] `docs/plans/2026-11-14-plan-admin-reset-results.md`: commits, RED lines, check lines, deviations, known items, "For QA" (headless on the test stack), deploy note. Commit.
