# Offline home (audit D2) — design

Status: Approved (orquestrador, provisional, 2026-11-14). App only: no backend change, no migration, no new dependency.

## Intent
While the app has no WebSocket connection (status `connecting` or `offline`), the out-of-call stage is empty today:
`homeChannels` returns null unless the status is `online`, and `Home` renders nothing. The stage head only says "Sem
conexão com o servidor. Tentando de novo...". A friend with a saved session never sees the Tailscale hint that the login
screen gives. The home stage should say, calmly, what is going on and what to check, and keep showing the room list it
last knew (read-only) so the screen does not look broken.

## Decisions (orquestrador, provisional, 2026-11-14)
1. **One "away" state for `connecting` and `offline`.** The reconnect loop flips `offline` → `connecting` → `offline`
   on every attempt (`lib/ws.ts`), so two texts would blink. The home shows one state for both; the stage head keeps
   telling them apart, as it does today.
2. **Grace of 2 s (`AWAY_GRACE_MS = 2000`).** The away state shows only after the connection has been missing for 2 s
   in a row (counted while the home is on screen). A fast cold start (`connecting` → `online` in well under 2 s) and a
   blip (server restart, first backoff step is 1 s) show the same empty stage as today: no flash. The timer restarts
   when the home goes back to `online` or unmounts.
3. **Last known list, read-only.** Shell already keeps the last server state across a drop; the home reads it as it
   is (no own cache, nothing saved to disk). The list shows every room (no "primary" room, no headline count), with its
   people as last seen and **no "Entrar" button**. A caption says the list is from the last connection. On a cold start
   (no state yet) or with no rooms, only the message shows.
4. **Nothing focusable, no live region.** The away state has no button or link, and no `role="status"`: the stage
   head is already the status line, and a second announcement would repeat it.
5. **The fix lives in `home-model.ts` / `Home.tsx` only.** `Shell.tsx` keeps calling
   `homeView(homeChannels(props.status, channels), me.is_admin)`. `homeChannels` now returns either the live list (or
   null) when online, or an away marker `{ kind: "away", last }` otherwise; `homeView` turns that into
   `{ kind: "away", rooms }`.
6. **Look:** same `.home` layout and logo; the read-only rows use the existing `.home-room` style without the button,
   and the whole list is `--muted` (class `home-rooms stale`). No border, no motion, font sizes from tokens.

## Texts (pt-BR, `copy.home.away`)
- Title (h1): `Sem conexão agora`
- Hint (p): `Confira se o Tailscale está ligado e conectado. O Nightjar volta sozinho quando o servidor responder.`
- Caption above the list (p): `Na última conexão:`
- An empty room in the list keeps `copy.home.empty` (`ninguém`).

## Acceptance criteria
- [ ] `homeChannels("online", list)` is still the list; `connecting` / `offline` give the away marker with the last
      known list (or null).
- [ ] `homeView` of the away marker is `{ kind: "away", rooms }`; `rooms` is null when there is no list or it is empty.
- [ ] The away view renders the title, the Tailscale hint and, with rooms, the caption and the rows (names and
      people), with no `<button>` and no `role="status"`.
- [ ] `Home` with an away view renders nothing before the grace ends (no flash on a fast start or blip).
- [ ] Online views (`loading`, `no-rooms`, `rooms`) render as before.
- [ ] `npm run check` and `npm run build` pass; `shell-css.test.ts` guards still pass.
