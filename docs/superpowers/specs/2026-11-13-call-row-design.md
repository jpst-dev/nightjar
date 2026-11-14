# Call band only on my room's chat; the call row in my bar (design)

Status: approved by the user (2026-11-13). Mockups: `.superpowers/brainstorm/1687-1794623839/content/`
(`barra-de-baixo.html`, `c-variacoes.html`; git-ignored, kept locally).

## Intent

During a call, my call's band sits on top of every chat I open, also a text channel or another room's chat
(today's spec, "Chat structure", "Other chats during a call"). The user finds that wrong: the band belongs to my
room's chat. In #Avisos it should not be there. The call controls the band carried move to my own bar at the bottom
of the channel list, which gains a call row while I am in a call (inspired by, not copied from, Discord's voice
panel).

## Goals

- The call band shows only above my room's chat.
- Another chat during a call looks like it does out of a call, without the connection (the call row shows it).
- During a call, my bar has a call row: the connection, the room, share, noise suppression and leave.

## Non-goals

- No change to the perch screen (head and dock), to my room's chat with its band, or to the side panel while
  watching a share (there the band sits over the video, which is my call).
- No change out of a call: my bar stays as it is today.
- No backend change, no migration, no new dependency.

## Anti-goals

- My name, mic, audio and gear must not move when a call starts or ends.
- Nothing in my bar may overflow: long room names, long display names and every connection state end in "…".

## Approaches (decided with the user, from mockups)

- **A, a call box above my bar** (text buttons "Compartilhar" and "Padrão ▾"): the most readable, but it takes about
  80 px of the channel list.
- **B, everything on one row**: no height, but six small icons and the name cut to one letter.
- **C, my bar in two rows**: picked by the user. Variants:
  - C1 put the call row under my name, which moves the mic when a call starts.
  - **C2 puts it above, and is the one chosen (user, 2026-11-13).**
  - The status and the room are stacked (one above the other), not side by side: side by side, the room is the
    first thing cut, and "Reconectando à chamada..." hides it.

## The design

### Chats during a call

- **My room's chat:** the band above it, as today.
- **A text channel:** its title row as out of a call: `#`, the name, "canal de texto", "Pessoas", then my room's chat
  button (`CallChatButton`, with the dot or mention count as on the band today), then the X. No connection mark.
- **Another room's chat:** that room's band as out of a call (who is there, "Entrar na chamada", X), with my room's
  chat button before the X and no connection mark. "Entrar na chamada" switches calls, like a click on the room.
- **X and Esc** close it as today: back to the perch (opening another chat already minimized my room's chat).
- **While watching a share (the side panel):** unchanged. The band stays over the video, and any chat opens in the
  panel.

### My bar during a call (C2)

The call row sits on top of my bar, with a slightly lighter background than the bar (`--raised` mixed into the bar's
color; no border, per the theme rules). Below it, my row is unchanged: avatar, name, mic, audio, gear.

```
┌──────────────────────────────────────┐
│ ● Conectado                [▭][≋][⎋] │  call row (lighter background)
│   Infamous                           │
├──────────────────────────────────────┤
│ (B) Bellator              🎙  🎧  ⚙  │  my row, as today
│     Online                           │
└──────────────────────────────────────┘
```

- **Status (first line):** the tone's dot and a short text. Full text in the tooltip:
  - "Conectado" (ok, green);
  - "Entrando..." (muted);
  - "Reconectando..." (muted);
  - "Sem conexão" (danger).
- **Room (second line):** the room's name, muted, cut with "…". A click goes back to the call: it closes another chat
  if one is open and leaves the admin page, landing on my call's screen (or my room's chat, if that is the one open).
- **Share:** the same states as the band:
  - off, an icon button;
  - disabled while the share cannot start;
  - live, the `--live` look, opening the same menu (Trocar, Estatísticas, Parar).
- **Noise suppression:** an icon button (a new drawing, sound bars, made for the app) that opens a menu, "Supressão
  de ruído", with Desligada, Padrão and Forte and their hints. The current one is checked. Picking one changes the
  same setting as Settings (`noiseMode`), applied live as today, with the same fallback notice for "Forte".
- **Leave:** the red button, the same leave path as the band and dock ("Eu saí" sound included).
- **My row's second line:** while in a call it shows my status (Online, …) like out of a call, instead of "Em
  Infamous": the call row already says where I am.

## Spec and notes to update

- Spec, "Chat structure", "Other chats during a call": no band. Spec, own-user bar: the call row.
- CLAUDE.md: one line under the redesign notes.

## Left to the builder

- Component split (a `CallRow` in `Sidebar.tsx` or its own file) and how Shell passes the call controls to it.
- Keyboard order and labels (follow the band: `aria-label` on icon buttons, menus as `MenuButton`).
- Only one live `role="status"` for the connection at a time, so a screen reader does not announce it twice.
- Tests: the chat layout rules (which band or title shows) in the model tests; the bar's markup in component tests;
  a headless visual check with `ui-shots.ps1` on the test stack.
