# design

Sources of Nightjar's logo and icons, and the scripts that generate and check them.

## What each folder holds

| Folder | Contents |
|---|---|
| `poleiro/crepusculo/` | The approved logo (Poleiro, palette B) as SVG, one file per size it was drawn for: app tile, tray in its three states, symbol, lockup |
| `poleiro/mono.svg`, `poleiro/nome.svg` | The one-color symbol, and the name alone as an outline in `currentColor` |
| `icons/` | The app icons as Tauri names them (`icon.ico`, `icon.png`, `32x32.png`, `128x128.png`, `128x128@2x.png`) and the tray `.ico` files |
| `icons/png/` | Every rasterized size: `app-<px>.png`, `tray-<state>-<px>.png` |
| `fonts/` | The font of the name (see "Font") and its licence |
| `licenses/` | Full licence texts of third-party drawings |
| `tools/` | The generators and the contrast check (no dependency, Node only) |

## Commands

Run from anywhere; paths are relative to each script.

- `node design/tools/poleiro.mjs` writes `poleiro/` again. It must reproduce the committed
  SVGs: `git status --short design/poleiro` stays empty.
- `node design/tools/contrast.mjs [--css app/src/theme/tokens.css]` prints the contrast and
  distance tables of palette B and exits with 1 when a row fails. By default it uses the
  values in `tools/palettes.mjs`; with `--css` it reads the tokens, `--sky` included, from
  that file.
- `node design/tools/icons.mjs` rasterizes `icons/` again. It needs Microsoft Edge (headless;
  set `EDGE` if it is not in the default folder). The committed icons are the ones the user
  approved, and a newer Edge may encode different bytes: do not run it unless the logo
  changes.

## Font

`fonts/BricolageGrotesque-36pt-SemiBold.ttf` is a static cut of Bricolage Grotesque (36 pt,
SemiBold; version 1.001, PostScript name `BricolageGrotesque36pt-SemiBold`). Upstream:
`https://github.com/ateliertriay/bricolage`. `poleiro.mjs` reads it to draw the name as an
outline; the app does not load this file. Licence: SIL Open Font License 1.1, in
`fonts/OFL.txt` (from `https://github.com/google/fonts/tree/main/ofl/bricolagegrotesque`).

## What stays outside the repo

The review page, the prototypes, the round-1 logos and the Noite outputs stay in
`C:\Users\João Teixeira\Documents\www\nightjar-design` (frozen on 2026-11-10). The files in
`tools/` are copies from that folder, so some of their comments still mention its
`build.mjs`.

## Third-party drawings

The app's stroke icons (`app/src/ui/icons.tsx`) include drawings derived from Feather
(`https://github.com/feathericons/feather`):

- `gear` (Feather's `settings`), `speaker` (`volume`) and `hash` (`hash`);
- `close` (`x`), `chev` (`chevron-down`) and `plus` (`plus`), with the same geometry;
- `micOff` (`mic-off`), `screen` (`monitor`), `chart` (`bar-chart-2`) and `leave` (`log-out`),
  built the same way.

Feather icons — Copyright (c) 2013-2023 Cole Bemis — MIT License. The full text is in
`licenses/Feather-LICENSE.txt`.

Bricolage Grotesque — Copyright 2022 The Bricolage Grotesque Project Authors — SIL Open Font
License 1.1 (`fonts/OFL.txt`).
