// Prints and checks the contrast and distance tables of palette B; exit code 1 when a row fails.
// Usage: node design/tools/contrast.mjs [--css <tokens.css>]   (--css reads the tokens from that file)
import { readFileSync } from "node:fs";
import { SKINS, SKY, CONTRAST_CHECKS, DISTANCE_CHECKS, contrast, distance } from "./palettes.mjs";

const SKY_TEXT_MIN = 4.5;
const DISTANCE_MIN = 14.8;
// Pairs of the app's own tokens, which palettes.mjs does not have: checked with --css only.
// `over`: the surface under a translucent `bg` (a color-mix with transparent), composited before measuring. A list
// stacks translucent surfaces: `over: ["chat-mention-row", "bg"]` is the mention row's tint over the background.
const APP_CONTRAST_CHECKS = [
  { fg: "danger", bg: "danger-hover", min: 4.5, what: "Texto de perigo sob o ponteiro" },
  { fg: "chat-link", bg: "bg", min: 4.5, what: "Link do chat no fundo" },
  { fg: "chat-link", bg: "panel", min: 4.5, what: "Link do chat no painel" },
  { fg: "chat-link", bg: "raised", min: 4.5, what: "Link do chat na superfície elevada" },
  { fg: "muted", bg: "raised", min: 4.5, what: "Site e descrição da prévia de link" },
  { fg: "chat-link", bg: "hover", min: 4.5, what: "Título da prévia de link sob o ponteiro" },
  { fg: "muted", bg: "hover", min: 4.5, what: "Site e descrição da prévia de link sob o ponteiro" },
  { fg: "text", bg: "chat-row-hover", over: "bg", min: 4.5, what: "Mensagem sob o ponteiro" },
  { fg: "faint", bg: "chat-row-hover", over: "bg", min: 4.5, what: "Hora da mensagem sob o ponteiro" },
  { fg: "danger", bg: "bg", min: 4.5, what: "Não foi enviada" },
  { fg: "text", bg: "danger", min: 3, what: "Ícone do fechar pressionado" },
  { fg: "accent-ink", bg: "accent", min: 4.5, what: "Contagem de menções (pílula)" },
  { fg: "text", bg: "chat-mention", over: "bg", min: 4.5, what: "Menção de outra pessoa no fundo" },
  { fg: "text", bg: "chat-mention", over: "panel", min: 4.5, what: "Menção de outra pessoa no painel" },
  { fg: "text", bg: "chat-mention-me", over: ["chat-mention-row", "bg"], min: 4.5, what: "Minha menção na mensagem marcada" },
  { fg: "text", bg: "chat-mention-me", over: "panel", min: 4.5, what: "Minha menção no painel" },
  { fg: "muted", bg: "chat-mention-row", over: "bg", min: 4.5, what: "Hora da mensagem que me menciona" },
  { fg: "text", bg: "chat-mention-me", over: ["chat-mention-row", "panel"], min: 4.5, what: "Minha menção na mensagem marcada, no painel" },
  { fg: "muted", bg: "chat-mention-row", over: "panel", min: 4.5, what: "Hora da mensagem que me menciona, no painel" },
  { fg: "text", bg: "chat-mention", over: ["chat-mention-row", "bg"], min: 4.5, what: "Menção de outra pessoa na mensagem marcada" },
  { fg: "muted", bg: "hover", min: 4.5, what: "Canal silenciado sob o ponteiro" },
  { fg: "muted", bg: "hover", min: 4.5, what: "Contagem de pessoas da sala sob o ponteiro" },
  { fg: "danger", bg: "panel", min: 4.5, what: "Regra do cadastro não cumprida" },
];

const tokensFrom = (path) =>
  Object.fromEntries(
    [...readFileSync(path, "utf8").matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().replace(/\s+/g, " ")]),
  );

/** A token as an opaque hex: follows `var(--x)` and composites `color-mix(in srgb, var(--x) N%, transparent)`
 *  over the token `over` (sRGB, as the browser blends). `over` may be a list, top first: each surface is composited
 *  over the rest. Anything else must already be `#rrggbb`. */
function solid(t, name, over) {
  const value = t[name];
  const ref = value?.match(/^var\(--([\w-]+)\)$/);
  if (ref) return solid(t, ref[1], over);
  const mix = value?.match(/^color-mix\(in srgb, var\(--([\w-]+)\) (\d+(?:\.\d+)?)%, transparent\)$/);
  if (mix) {
    const [under, ...rest] = [over ?? []].flat();
    if (!under) throw new Error(`--${name} is translucent: its row needs \`over\``);
    const [fg, bg, alpha] = [solid(t, mix[1]), solid(t, under, rest.length ? rest : undefined), Number(mix[2]) / 100];
    const at = (hex, k) => parseInt(hex.slice(k, k + 2), 16);
    const channels = [1, 3, 5].map((k) => Math.round(alpha * at(fg, k) + (1 - alpha) * at(bg, k)));
    return "#" + channels.map((v) => v.toString(16).padStart(2, "0")).join("");
  }
  if (!/^#[0-9a-f]{6}$/i.test(value ?? "")) throw new Error(`cannot read --${name}: ${value}`);
  return value;
}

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
  const pair = `${c.fg} on ${c.bg}${c.over ? ` over ${[c.over].flat().join(" over ")}` : ""}`;
  if (css) row(contrast(solid(t, c.fg), solid(t, c.bg, c.over)), 2, c.min, pair);
  else console.log(`      (--css only)  ${pair}`);
}
for (const fg of ["text", "muted", "faint"]) row(contrast(t[fg], skyPoint), 2, SKY_TEXT_MIN, `${fg} on the sky's lightest point (${skyPoint})`);
for (const d of DISTANCE_CHECKS) {
  const what = `dist ${d.a} x ${d.b}`;
  const value = distance(t[d.a], t[d.b]);
  if (d.a === "accent" && d.b === "text") console.log(`     ${value.toFixed(1).padStart(5)}  (not checked)  ${what}`);
  else row(value, 1, DISTANCE_MIN, what);
}
process.exitCode = failed ? 1 : 0;
