// Prints and checks the contrast and distance tables of palette B; exit code 1 when a row fails.
// Usage: node design/tools/contrast.mjs [--css <tokens.css>]   (--css reads the tokens from that file)
import { readFileSync } from "node:fs";
import { SKINS, SKY, CONTRAST_CHECKS, DISTANCE_CHECKS, contrast, distance } from "./palettes.mjs";

const SKY_TEXT_MIN = 4.5;
const DISTANCE_MIN = 14.8;
// Pairs of the app's own tokens, which palettes.mjs does not have: checked with --css only.
const APP_CONTRAST_CHECKS = [{ fg: "danger", bg: "danger-hover", min: 4.5, what: "Texto de perigo sob o ponteiro" }];

const tokensFrom = (path) =>
  Object.fromEntries(
    [...readFileSync(path, "utf8").matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().replace(/\s+/g, " ")]),
  );

/** The sky's lightest visible point: the bottom edge, below the center of the radial glow. */
function skyLightest(sky) {
  const glow = sky?.match(/radial-gradient\(\S+\s+(\d+)%\s+at\s+\S+\s+(\d+)%,\s*(#[0-9a-f]{6})([0-9a-f]{2})\s+0%,\s*transparent\s+(\d+)%\)/i);
  const base = sky?.match(/(#[0-9a-f]{6})\s+100%\)\s*$/i);
  if (!glow || !base) throw new Error(`cannot read the sky: ${sky}`);
  const [radius, center, end] = [glow[1], glow[2], glow[5]].map((v) => Number(v) / 100);
  const faded = (parseInt(glow[4], 16) / 255) * Math.max(0, 1 - (center - 1) / radius / end);
  const channels = [1, 3, 5].map((i) => {
    const at = (hex) => parseInt(hex.slice(i, i + 2), 16);
    return Math.round(faded * at(glow[3]) + (1 - faded) * at(base[1]));
  });
  return "#" + channels.map((v) => v.toString(16).padStart(2, "0")).join("");
}

const i = process.argv.indexOf("--css");
const css = i > 0 ? process.argv[i + 1] : null;
// The gate run passes --css: without its path it must fail, not check the built-in palette instead.
if (i > 0 && !css) throw new Error("--css needs the path of a tokens file");
const t = css ? tokensFrom(css) : SKINS.b.tokens;
const skyPoint = skyLightest(css ? t.sky : SKY.sky);

let failed = 0;
const row = (value, digits, min, what) => {
  const ok = value >= min;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${value.toFixed(digits).padStart(5)}  (min ${min})  ${what}`);
};

console.log(`== ${css ?? SKINS.b.label} ==`);
for (const c of CONTRAST_CHECKS) row(contrast(t[c.fg], t[c.bg]), 2, c.min, `${c.fg} on ${c.bg}`);
for (const c of APP_CONTRAST_CHECKS) {
  if (css) row(contrast(t[c.fg], t[c.bg]), 2, c.min, `${c.fg} on ${c.bg}`);
  else console.log(`      (--css only)  ${c.fg} on ${c.bg}`);
}
for (const fg of ["text", "muted", "faint"]) row(contrast(t[fg], skyPoint), 2, SKY_TEXT_MIN, `${fg} on the sky's lightest point (${skyPoint})`);
for (const d of DISTANCE_CHECKS) {
  const what = `dist ${d.a} x ${d.b}`;
  const value = distance(t[d.a], t[d.b]);
  if (d.a === "accent" && d.b === "text") console.log(`     ${value.toFixed(1).padStart(5)}  (not checked)  ${what}`);
  else row(value, 1, DISTANCE_MIN, what);
}
process.exitCode = failed ? 1 : 0;
