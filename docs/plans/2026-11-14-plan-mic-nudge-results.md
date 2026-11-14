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
