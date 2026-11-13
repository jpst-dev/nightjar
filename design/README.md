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

Written to run from the repo root. The scripts find their own files relative to themselves, so
they also work from another folder (with the script's path adjusted), but the `--css` path is
read relative to the current folder.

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

`app/public/fonts/BricolageGrotesque-600-latin.woff2` is the font of the app's titles (weight
600 only, `opsz` axis kept), with the same licence next to it (`app/public/fonts/OFL.txt`). The
source stays outside the repo:

- File: `BricolageGrotesque[opsz,wdth,wght].ttf`, from
  `https://github.com/google/fonts/tree/main/ofl/bricolagegrotesque` (version 1.001)
- Upstream commit of that file: `b9f6c712059d72742282ebdf06eadfc264c827f3`
- SHA-256: `413E7357809DDD12FD80A96A8A396DE0E401638D4ACD3CB3E37532F0472AC682`
- Tools: Python 3.13.17, fonttools 4.68.0, brotli 1.2.1

The two commands, run from a scratch folder that is neither the download folder nor inside the
repo, with `<download>` the folder that holds the TTF and `<repo>` this checkout. `python -I`
must see fonttools and brotli (they were in a virtual environment outside the repo):

```
python -I -m fontTools.varLib.instancer "<download>\BricolageGrotesque[opsz,wdth,wght].ttf" wght=600 wdth=100 -o BricolageGrotesque-opsz-600.ttf
python -I -m fontTools.subset BricolageGrotesque-opsz-600.ttf --flavor=woff2 --name-IDs=0,1,2,3,4,5,6,13,14 "--unicodes=U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" "--output-file=<repo>\app\public\fonts\BricolageGrotesque-600-latin.woff2"
```

A rebuild is not byte-identical to the committed file: the instancer writes the time of the run
into the `head` table's `modified` field (the committed file has 2026-11-11 02:48:49 UTC), and
the subset keeps it.

## What stays outside the repo

The review page, the prototypes, the round-1 logos and the Noite outputs stay in
`C:\Users\João Teixeira\Documents\www\nightjar-design` (frozen on 2026-11-10). The files in
`tools/` are copies from that folder, so some of their comments still mention its
`build.mjs`.

## Third-party drawings

The app's stroke icons (`app/src/ui/icons.tsx`) include drawings derived from Feather
(`https://github.com/feathericons/feather`):

- `gear` (Feather's `settings`) and `speaker` (`volume`);
- `close` (`x`), `chev` (`chevron-down`) and `plus` (`plus`), with the same geometry;
- `micOff` (`mic-off`), `screen` (`monitor`), `chart` (`bar-chart-2`) and `leave` (`log-out`),
  built the same way;
- `volume` (`volume-1`), `alert` (`alert-triangle`), `info` (`info`), `expand` (`maximize`) and
  `collapse` (`minimize`), derived by construction, not compared byte for byte (the repo holds no
  copy of Feather's drawings to compare them with);
- `mic` (`mic`), `head` and `headOff` (`headphones`) and `user` (`user`), derived by
  construction, not compared byte for byte (the repo holds no copy of Feather's drawings to
  compare them with);
- `chat` (`message-square`): from the approved chat structure sketches (2026-11-10), with square
  corners; the same construction as Feather's (the tail is the bottom-left corner pulled down, and
  the left edge runs straight from its tip), so it is credited here;
- `edit` (`edit-3`) and `trash` (`trash-2`): drawn for the chat messages sketch (2026-11-11),
  which calls them new, but built the way Feather builds them: the pencil's rounded cap is
  Feather's arc (radius about 2.1, ending 3 right and 3 down), with a band line added; the can
  has Feather's lid line, handle and two slats, tapered and with square corners. Credited here,
  derived by construction, not compared byte for byte. The pencil's band line (the line across
  the pencil) follows Lucide's `pencil` (`https://github.com/lucide-icons/lucide`), so Lucide is
  credited too;
- `hash` (`hash`): the text channel's `#` from the chat messages sketch (frame 8, "Canal de
  texto aberto fora de chamada"), built like Feather's: two crossbars and two slanted strokes on
  the 24-unit grid. Derived by construction, not compared byte for byte;
- `at` (`at-sign`): the `@` of the mention list's "todos" row, from the chat messages sketch
  (frame "Menções"): Feather's `at-sign` scaled down (inner circle radius 3.6, the outer arc
  radius 8.4). Feather-derived, by construction, not compared byte for byte;
- `bell` (`bell`): "Reativar" in a channel row's menu; Feather's drawing, with the same geometry;
- `more` (`more-horizontal`): a channel row's menu button; Feather's three dots (radius 1 at x 5,
  12 and 19), with the same geometry;
- `people` (`users`): the "Pessoas" button of the online people column; Feather's drawing, with
  the same geometry.

`bellOff` (the crossed bell of a muted channel and of "Silenciar") is not Feather's `bell-off`: it
is the chat messages sketch's own drawing (frame 8), drawn for Nightjar on 2026-11-11, so it needs
no third-party credit.

Feather icons — Copyright (c) 2013-2023 Cole Bemis — MIT License. The full text is in
`licenses/Feather-LICENSE.txt`.

Lucide icons — Copyright (c) 2026 Lucide Icons and Contributors — ISC License. The full text is in
`licenses/Lucide-LICENSE.txt`.

Bricolage Grotesque — Copyright 2022 The Bricolage Grotesque Project Authors — SIL Open Font
License 1.1 (`fonts/OFL.txt`; the installed copy is `app/public/fonts/OFL.txt`).
