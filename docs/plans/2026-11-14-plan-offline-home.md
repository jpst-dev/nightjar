# Plan: offline home (audit D2)

Status: Approved (orquestrador, provisional, 2026-11-14).
Spec: `docs/superpowers/specs/2026-11-14-offline-home-design.md`.

**Goal:** while the connection is missing for more than 2 s, the out-of-call stage shows "Sem conexão agora", the
Tailscale hint and the last known room list, read-only.

**Architecture:** pure model in `app/src/ui/home-model.ts` (away marker and view), rendering and the 2 s grace in
`app/src/ui/Home.tsx`. `Shell.tsx` and `Stage.tsx` are not changed (other branches edit Shell).

**Files:** `app/src/ui/home-model.ts`, `app/src/ui/home-model.test.ts`, `app/src/ui/Home.tsx`,
`app/src/ui/Home.test.tsx` (new), `app/src/copy.ts` (`home.away` only), `app/src/ui/shell.css` (`.home-rooms.stale`).

All commands from `app/` in the worktree.

## Task 1: model (TDD)
1. In `home-model.test.ts`, replace the two `homeChannels` "hides them" tests with: `connecting` / `offline` give
   `{ kind: "away", last }` (the list as is, or null). Add `homeView` tests: away with a list gives
   `{ kind: "away", rooms: [...] }` in list order with people; away with null or `[]` gives `rooms: null`.
2. `npx vitest run src/ui/home-model.test.ts` → RED.
3. Implement `HomeAway`, the `away` view kind and `AWAY_GRACE_MS = 2000`; `homeView` accepts
   `SidebarChannel[] | null | HomeAway`.
4. Same command → GREEN. Commit `feat(home): away view model for a missing connection`.

## Task 2: rendering and grace (TDD)
1. New `Home.test.tsx` (`renderToStaticMarkup`, like `Avatar.test.tsx`): `HomeAway` (exported) renders the title, hint,
   caption and rows with no `<button>` and no `role="status"`; without rooms, no caption and no list; `Home` with an
   away view renders an empty string (grace); `Home` with a rooms view still renders "Entrar".
2. `npx vitest run src/ui/Home.test.tsx` → RED.
3. Add `copy.home.away`, `HomeAway`, the `useAfter(active, ms)` hook in `Home.tsx`, and `.home-rooms.stale` in
   `shell.css` (colour only).
4. Same command → GREEN. Commit `feat(home): show the offline state and the last room list`.

## Task 3: checks and results
1. `npm run check`, `npm run build`.
2. Write `docs/plans/2026-11-14-plan-offline-home-results.md` (commits, RED lines, check lines, deviations, For QA,
   known items). Commit `docs: offline home results`.
