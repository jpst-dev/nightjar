// Writes the chosen logo (Poleiro, palette B) as SVG files under design/poleiro, one file per
// size it was drawn for. Usage: node design/tools/poleiro.mjs   (run from anywhere)
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as L from "./logos.mjs";
import { SKINS } from "./palettes.mjs";
import { wordmark } from "./wordmark.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

// The name as a path, from the font the user chose (Bricolage Grotesque SemiBold, 36 pt cut).
// Tracking matches the page (-0.02 em).
const FONT = join(root, "fonts", "BricolageGrotesque-36pt-SemiBold.ttf");
const w = wordmark(FONT, "Nightjar", { px: 38, tracking: -0.02 });
const NAME = { d: w.d, width: w.width, cap: wordmark(FONT, "N", { px: 38 }).ascent, px: 38 };
console.log(`name: outline ${w.width} wide at 38 px, cap height ${NAME.cap}`);

let chosen = 0;
const c = L.COLORWAYS.crepusculo;
const dir = join(root, "poleiro", "crepusculo");
mkdirSync(dir, { recursive: true });
const out = (name, text) => {
  writeFileSync(join(dir, `${name}.svg`), text.trim() + "\n");
  chosen++;
};
for (const px of [256, 48, 32, 24, 20, 16]) out(`app-${px}`, L.tile("f1", c, { size: px }));
for (const px of [16, 20, 24, 32]) for (const s of L.TRAY_STATES) out(`bandeja-${px}-${s.id}`, L.tray("f1", c, s.id, { size: px }));
out("simbolo", L.symbol("f1", c, { size: 256 }));
out("assinatura", L.lockup("f1", c, { outline: NAME, ink: SKINS.b.tokens.text, font: "'Bricolage Grotesque','Segoe UI',sans-serif", weight: 600 }));

writeFileSync(join(root, "poleiro", "mono.svg"), L.mono(256).trim() + "\n");
chosen++;

// The name alone, in currentColor, on its own baseline.
const h = Math.ceil(NAME.px * 1.1);
const base = Math.round(NAME.px * 0.82 * 100) / 100;
writeFileSync(
  join(root, "poleiro", "nome.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(NAME.width)} ${h}" width="${Math.ceil(NAME.width)}" height="${h}"><path transform="translate(0 ${base})" d="${NAME.d}" fill="currentColor"/></svg>\n`,
);
chosen++;
console.log(`poleiro: ${chosen} svg files`);
