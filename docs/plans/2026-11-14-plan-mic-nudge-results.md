# Results: mic nudge after the first login (audit N9)

Spec `docs/superpowers/specs/2026-11-14-mic-nudge-design.md`, plan `docs/plans/2026-11-14-plan-mic-nudge.md`.
Branch `feature/mic-nudge` from `main` `de58494`. App only; no dependency added; no server, no Edge.

## What changed

- `app/src/ui/mic-nudge.ts` (+ test): `micNudge.v1` rule. `noteAppStart` sets `"pending"` only when this PC has neither
  `session.v1` nor `settings.v1`; `dismissMicNudge` sets `"done"`; storage errors show nothing.
- `App.tsx`: `noteAppStart(storage)` after `migrateToServerStorage`, before the first screen is decided.
- `ui/Home.tsx`: `MicNudge` on the info `Banner` above the headline (rooms and no-rooms views only), texts in
  `copy.home.micNudge`, `.home-nudge` in `ui/shell.css`. `onOpenSettings` goes Shell → Stage → Home; Configurações
  already opens on "Voz e áudio".

## RED (verbatim, before `mic-nudge.ts` existed)

```
 FAIL  src/ui/mic-nudge.test.ts [ src/ui/mic-nudge.test.ts ]
Error: Cannot find module './mic-nudge' imported from C:/Users/João 
Teixeira/Documents/www/discord-clone/.claude/worktrees/mic-nudge/app/src/ui/mic-nudge.test.ts
 Test Files  1 failed (1)
      Tests  no tests
```

Then GREEN: `Test Files  1 passed (1)`, `Tests  6 passed (6)`. The `MicNudge` render test in `ui/Home.test.tsx` was
written with the component (not RED first); it is a markup check, the logic is in the tested module.

## Checks (verbatim, from `app/`)

```
 Test Files  114 passed (114)
      Tests  1776 passed (1776)
check exit 0
✓ built in 281ms
build exit 0
```

The first `npm run check` failed on typing only (test fixtures missing `onOpenSettings`, a `Record` cast in the new
test); fixed, then the run above.

## Left for QA

- Fresh profile (test stack): after the first login the home shows the nudge; "Agora não" hides it and the focus lands
  on the home's main button; a restart and a logout/login do not bring it back.
- "Abrir Voz e áudio" opens Configurações on "Voz e áudio" and records nothing until "Testar microfone" is clicked.
- A profile with `settings.v1` (an existing user) never sees it.
- Look at 960x600 and with the people column open: the banner's two buttons wrap cleanly beside the logo.
- Screen reader: the banner is announced once as a status.

## QA visual (2026-11-14)

Headless only: `app/scripts/ui-shots.ps1 -Start` (1280x800, then 960x600) from this worktree, driven with
`app/scripts/cdp.mjs`, test stack (`config.e2e.local.toml`), account `e2e-member`. Fresh and existing PCs simulated by
clearing or seeding `localStorage` over CDP and reloading. "Testar microfone" was not clicked. The definitive backend was
restarted at the end (`/health` ok); Edge and vite stopped.

| Check | Result |
|---|---|
| Fresh profile + login shows the nudge above the headline (1280x800 and 960x600; `micNudge.v1` is `"pending"` at app start) | pass |
| "Agora não": banner gone, `micNudge.v1` = `"done"`, focus on "Entrar em E2E voice" (the home's main button) | pass |
| Reload after "Agora não": stays gone | pass |
| "Abrir Voz e áudio" (fresh profile again): `"done"`, Configurações opens on "Voz e áudio", focus on the dialog's close button, no recording started | pass |
| Profile seeded with `settings.v1` only: `micNudge.v1` stays absent, no nudge after login | pass |
| In a call (`micNudge.v1` forced to `"pending"`, joined E2E voice): no nudge; it is back on the home after leaving (still pending) | pass |
| Accessibility: `.banner.info` with `role="status"`, text first, two `type="button"` Tab stops, no autofocus (focus on `BODY` at load) | pass |

Findings:
- Low (spec wording): spec decision 4 calls "Abrir Voz e áudio" the primary button, but both buttons are plain `btn`
  (the gold fill in the 1280 screenshot is a hover left by the harness's pointer). Keeping one gold `home-main` per
  screen looks right; the spec text should say so, or the button should get `btn-primary`.
- Info: opening Configurações on "Voz e áudio" calls `getUserMedia` twice for the existing level meter (behaviour from
  before this branch, not a recording).
- Info: at 960x600 with the people column overlaid, the banner ends at x=722 and the column starts at ~730 (aligned with
  the room rows; no overlap). The "Nenhuma sala ainda" view was not checked.
