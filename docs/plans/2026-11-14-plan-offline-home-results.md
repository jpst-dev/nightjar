# Plan offline home (audit D2) — results

Branch `feature/offline-home` (from `main` `85ece05`). Spec `docs/superpowers/specs/2026-11-14-offline-home-design.md`,
plan `docs/plans/2026-11-14-plan-offline-home.md`. App only: no backend change, no migration, no new dependency.
`Shell.tsx` and `Stage.tsx` are not touched (Shell keeps `homeView(homeChannels(props.status, channels), me.is_admin)`).

## Commits
- `45f4e95` docs: offline home design and plan (audit D2)
- `e8a6d97` feat(home): away view model for a missing connection
- `bdcef2d` feat(home): show the offline state and the last room list
- (this file) docs: offline home results

## What changed
- `home-model.ts`: `homeChannels` returns the live list (or null) when `online`, and `{ kind: "away", last }` for
  `connecting` and `offline` (one state: the reconnect loop flips between them). `homeView` turns it into
  `{ kind: "away", rooms }` (`rooms` null with no list or an empty one). `AWAY_GRACE_MS = 2000`.
- `Home.tsx`: the away view mounts `HomeAwayAfterGrace`, which renders nothing for 2 s and then `HomeAway`: title, the
  Tailscale hint and, with a last list, the caption and read-only rows (name + people, no button). Nothing focusable,
  no `role="status"`. The people cell is shared with the online rows (`RoomWho`).
- `copy.ts`: `copy.home.away` (provisional): title `Sem conexão agora`; hint `Confira se o Tailscale está ligado e
  conectado. O Nightjar volta sozinho quando o servidor responder.`; caption `Na última conexão:`.
- `shell.css`: `.home .home-caption` (32 px above, `--t-sm`), `.home-rooms.stale` (4 px above, names `--muted`). No
  border, no motion.

## RED lines
Task 1 (`npx vitest run src/ui/home-model.test.ts`):
```
 ❯ src/ui/home-model.test.ts (20 tests | 5 failed) 9ms
AssertionError: expected null to deeply equal { kind: 'away', …(1) }
AssertionError: expected undefined to be 2000 // Object.is equality
```
Task 2 (`npx vitest run src/ui/Home.test.tsx`):
```
 ❯ src/ui/Home.test.tsx (5 tests | 3 failed) 9ms
Error: Element type is invalid: expected a string (for built-in components) or a class/function (for composite
components) but got: undefined. You likely forgot to export your component from the file it's defined in, or you might
```
("renders nothing while away until the grace ends" and "online rooms still offer Entrar" passed before the change: they
pin today's behaviour.)

## Checks (from `app/`)
```
npm run check
 Test Files  106 passed (106)
      Tests  1612 passed (1612)
EXIT check 0

npm run build
✓ built in 282ms
EXIT build 0
```
(The build prints the usual "Some chunks are larger than 500 kB" warning.)

## Deviations from the plan
- Task 1 also changed one line of `Home.tsx` (`away` renders null, like `loading`) so its commit typechecks; Task 2
  replaced it.
- The grace hook is `useElapsed(ms)` (counts from mount), not `useAfter(active, ms)`: the component is mounted only
  while away, so an `active` flag was dead.

## For QA
Not seen on screen by this agent (no servers, no app runs allowed in this block). To see it headless, on the **test
stack only** (CLAUDE.md, "Local dev stack"):
1. Switch to the test stack (`deploy\stop-local.ps1`, then `deploy\start-local.ps1 -Config backend\config.e2e.local.toml`).
2. `app\scripts\ui-shots.ps1 -Start` from this worktree, log in with the e2e admin (tokens via `backend\scripts\e2e.ps1`),
   stay out of a call on the home stage (create a room or two first if the test db has none, and join one with a second
   client to see people in the list).
3. Stop only the test backend process (leave LiveKit running). After ~2 s the stage shows `Sem conexão agora`, the
   Tailscale hint, `Na última conexão:` and the rooms with no `Entrar`. The head still reads `Sem conexão com o
   servidor. Tentando de novo...` / `Conectando ao servidor...`.
4. Start the backend again: within a backoff step the normal home comes back (with `Entrar`).
5. Cold start: with the backend stopped, reload the page with a saved session: 2 s empty stage, then the message
   without a list. A fast start (backend up) shows no flash.
6. At the end, put the definitive stack back (`deploy\start-local.ps1`).
Things to look at: spacing of the caption and the list at 960x600 and 1280x800; that Tab never lands in the away stage.

## Known items
- The grace counts while the home is on screen: opening a chat and coming back during an outage shows 2 s of empty
  stage again (the outage start is not known without changing Shell).
- The list shows people as last seen; after a long outage they may have left. The caption says it is the last
  connection's list. A cold start has no list (nothing is saved to disk).
- A blip shorter than 2 s still empties the home for that moment, as before.
- Texts are provisional (orquestrador); the stage head keeps its own text.
