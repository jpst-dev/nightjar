# Plan: mic nudge after the first login (audit N9)

Spec: `docs/superpowers/specs/2026-11-14-mic-nudge-design.md`. Branch `feature/mic-nudge` from `main` `de58494`.
App only.

1. **Rule (TDD).** `app/src/ui/mic-nudge.test.ts` first (RED), then `app/src/ui/mic-nudge.ts`: `MIC_NUDGE_KEY`,
   `noteAppStart`, `shouldShowMicNudge`, `dismissMicNudge`; storage errors swallowed.
2. **Wire.** `App.tsx` calls `noteAppStart(storage)` right after `migrateToServerStorage`, before `initialScreen()`.
3. **UI.** `MicNudge` in `ui/Home.tsx` on the `Banner` (info), texts in `copy.home.micNudge`, `.home-nudge` in
   `ui/shell.css`; `onOpenSettings` from Shell through Stage to Home. Render test in `ui/Home.test.tsx`.
4. **Checks.** `npm run check`, `npm run build` from `app/`. Results file with the RED lines and QA items.
