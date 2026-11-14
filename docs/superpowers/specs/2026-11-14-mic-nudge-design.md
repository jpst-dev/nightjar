# Mic nudge after the first login (audit N9)

Status: Approved (orquestrador, provisional, 2026-11-14). App only: no backend change, no migration, no new dependency.
Source: audit `docs/plans/2026-11-14-ux-audit.md`, row N9. Plan: `docs/plans/2026-11-14-plan-mic-nudge.md`.

## Why

A new friend's first call is often the first time anyone hears their mic. "Testar microfone" already exists in
Configurações › Voz e áudio (5 s from the processed signal, then playback); nobody new knows it is there.

## Decisions (orquestrador, provisional, 2026-11-14)

1. **Where:** on the home stage (out of a call), above the headline, in both the rooms view and "Nenhuma sala ainda".
   Never in a call, never on the "Sem conexão agora" home, never on the login card.
2. **First login on this PC:** decided at app start, before any login can save anything. When `micNudge.v1` is absent
   and this PC has neither `session.v1` nor `settings.v1`, it is set to `"pending"`. Anyone who already used the app has
   `settings.v1` (the server address is saved at their first login) or `session.v1`, so an update never shows the nudge,
   and a logout followed by a login does not either. A missing key alone shows nothing.
   Accepted edge: someone who cleared the WebView2 profile counts as new.
3. **Storage:** `micNudge.v1`, global like `settings.v1` and `session.v1` (one PC, not per server).
   Values `"pending"` / `"done"`; anything else shows nothing. Storage errors never break the app (show nothing).
4. **Texts** (`copy.home.micNudge`):
   - `Antes da primeira chamada, teste seu microfone: grave 5 segundos e ouça como os outros vão te ouvir.`
   - button `Abrir Voz e áudio` (a plain `btn`, not `btn-primary`: the home keeps one main action; orquestrador,
     provisional, 2026-11-14, after review): ends the nudge and opens Configurações, which opens on "Voz e áudio". It
     starts no recording by itself.
   - button `Agora não`: ends the nudge.
5. **Accessibility:** the existing `Banner` with `tone="info"` (`role="status"`, info icon plus text, never color alone).
   No autofocus; both buttons are normal Tab stops. Either button first moves the focus to the home's main button (join
   or "Criar sala") when there is one, so it never falls to the page; after "Abrir Voz e áudio" the dialog takes the
   focus and returns it to that button when it closes (`micNudgeAction`, `micNudgeFocusTarget`).
6. **Style:** class `.home-nudge` in `ui/shell.css` (spacing and width only); the banner keeps its own styles. No new
   colour, font size or motion.

## Acceptance criteria

- A1. Fresh PC (no `session.v1`, no `settings.v1`): after the first login the home shows the nudge.
- A2. A PC with `settings.v1` or `session.v1` at app start never shows it (updates, re-logins).
- A3. "Agora não" or "Abrir Voz e áudio" stores `"done"`; the nudge never shows again on this PC, across restarts and
  logins.
- A4. "Abrir Voz e áudio" opens Configurações on "Voz e áudio" and records nothing by itself.
- A5. Not shown in a call or on the away home.
- A6. The nudge is a `role="status"` banner with two buttons; the focus never falls to the page after "Agora não".
- A7. `npm run check` and `npm run build` pass.
