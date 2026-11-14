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

## Review fixes (2026-11-14)
Commit `e3393e9` fix(home): testable away grace, empty cold start, no stale self, dimmed avatars.

1. **The grace is testable.** The old `Home.test.tsx` "renders nothing while away" test proved nothing
   (`renderToStaticMarkup` runs no effects) and is removed. The rules now live in `createAwayGrace(onChange, timers)` in
   `home-model.ts` (injected `TimerLike`, like `lib/ws.ts`). `Home` keeps one instance for its life (`useAwayGrace`:
   `update` in an effect, `dispose` on unmount, re-render on `onChange`). Fake-timer tests: shown after 2 s; a reconnect
   before the end shows nothing and resets it; `connecting` ↔ `offline` flips keep one timer; a reconnect hides it; dispose
   drops the timer. The grace now counts from the first non-online status while the home is mounted (it used to count from
   the away view's mount; same thing in practice).
2. **Cold start** (orquestrador, provisional, 2026-11-14; spec decision 2b). With no state yet (`last === null`) and
   `connecting`, the stage stays empty: no "Sem conexão agora" under "Conectando ao servidor...". The away state shows on
   `offline`, or on `connecting` with a last list. A failed try keeps it through the next `connecting` until `online`
   (no blink on retries). If the failure comes after the 2 s, it shows at once. The away view now carries `status`, and
   `rooms` is null only with no state (`[]` = a known empty list: message only).
3. **No stale self.** `withoutMe(rooms, meId)` drops my row from the away list (tested). Shell does not hand the home my
   id and `Shell.tsx` is off limits on this branch, so `Home` reads the saved session's `userId` (`loadSession`,
   try/catch; null in tests) — a new pattern (the home reading storage) flagged here; follow-up when Shell is free: pass
   `me.id` from Shell and drop `savedUserId`.
4. **Avatars dimmed** in `.home-rooms.stale` (`opacity: 0.55`; CSS only, guards pass).
5. **Duplicate constant test removed** (`AWAY_GRACE_MS` is now covered by the 2000 ms delay in the grace tests).

RED lines:
```
 ❯ src/ui/home-model.test.ts (31 tests | 16 failed) 16ms
AssertionError: expected { kind: 'away', …(1) } to deeply equal { kind: 'away', …(2) }
TypeError: createAwayGrace is not a function
 ❯ src/ui/Home.test.tsx (4 tests | 1 failed) 12ms
AssertionError: expected '<div class="home"><div class="home-te…' not to contain 'Na última conexão:'
```
Checks (from `app/`):
```
npm run check
 Test Files  106 passed (106)
      Tests  1622 passed (1622)
EXIT check 0

npm run build
✓ built in 297ms
EXIT build 0
```

### More known items for QA
- 960x600 with the people column open: the home logo may sit under the overlaid column (the away state uses the same
  `.home` layout as the online home).
- A long room list in the away state scrolls in `.stage-body` (no cap on rows; same as the online list).
- QA step 5 (cold start) now reads: backend stopped, reload with a saved session: the stage stays empty while the head
  says "Conectando ao servidor..."; once a try fails (head "Sem conexão com o servidor. Tentando de novo...") and 2 s
  have passed, the message shows, without a list, and stays through the retries.

## QA visual (2026-11-14)

Headless (`ui-shots.ps1 -Start -Size 960x600`), test stack, branch `qa/combined` (`85c8cee`), e2e-admin on the home stage
out of a call; "unreachable" = the test backend process stopped (LiveKit untouched). Screenshots in `C:\Users\JOOTEI~1\AppData\Local\Temp\claude\c52ebde6d5acac8f\ac476760-236b-4bab-b7aa-f986f4a80510\scratchpad` (`oh-*.png`).

- Grace: 0.8 s after the stop the stage shows only the head ("Sem conexão com o servidor. Tentando de novo..."): pass.
- After ~4 s: "Sem conexão agora", the Tailscale hint, "Na última conexão:" and the three rooms with "ninguém" and no
  "Entrar"; caption and list clear of the people column at 960x600: pass (`oh-1-960-away.png`).
- Tab: the only focusable element in the stage area is the "Pessoas" button in the head; nothing in the away stage: pass.
- Backend back: normal home with "Entrar" after ~14 s (a backoff step): pass.
- Cold start (backend down, page reloaded): empty stage at 1 s, then the message with no list: pass (`oh-2-cold-1s.png`,
  `oh-3-cold-4s.png`). Recovered in ~13 s once the backend started.
- Nit (probably pre-existing, not from this branch): on the cold start the me-bar shows "#1" with a "#" avatar and the
  server title "Nightjar" until `/me` loads.
- Not checked: 1280x800 away view; the list with people in a room (no second client in a call); "fast start shows no flash".
