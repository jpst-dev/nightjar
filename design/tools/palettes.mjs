// Token sets for the three versions shown in the prototypes, plus the color math used to
// check them. Inlined into the page by build.mjs; run tools/contrast.mjs to print the table.

const NOITE = {
  bg: "#0f0e13",
  panel: "#16151c",
  raised: "#1f1d27",
  hover: "#282532",
  line: "#312d3c",
  text: "#ece9f3",
  muted: "#a9a4b8",
  faint: "#89849c",
  accent: "#a184ff",
  "accent-ink": "#140b30",
  speak: "#4fe08a",
  live: "#ff8a3d",
  danger: "#f0495c",
  "danger-ink": "#2a050b",
};

export const SKINS = {
  atual: { label: "Atual", note: "Paleta Noite, como está na spec e no tokens.css.", tokens: NOITE },
  a: { label: "A · Noite com atmosfera", note: "Os mesmos tokens. Só entram os tons de céu, que não levam texto.", tokens: NOITE },
  b: {
    label: "B · Crepúsculo",
    note: "Neutros em índigo, texto morno de luar, acento dourado claro. Verde, laranja e vermelho ficam iguais.",
    tokens: {
      bg: "#0b0d18",
      panel: "#121526",
      raised: "#1a1e33",
      hover: "#242944",
      line: "#2e3454",
      text: "#f1ecdf",
      muted: "#adb0c6",
      faint: "#8a8eab",
      accent: "#f2d58a",
      "accent-ink": "#2a1f04",
      speak: "#4fe08a",
      live: "#ff8a3d",
      danger: "#f0495c",
      "danger-ink": "#2a050b",
      away: "#f0b43c",
    },
  },
};

/** The window background of palette B. */
export const SKY = {
  sky: "radial-gradient(110% 50% at 50% 116%, #3d2c5399 0%, transparent 70%), linear-gradient(180deg, #080a13 0%, #0b0d18 46%, #13142c 100%)",
  star: "#f1ecdf99",
  branch: "#353c64",
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** WCAG 2.x relative luminance contrast ratio. */
export function contrast(a, b) {
  const L = (hex) => {
    const [r, g, bl] = rgb(hex).map(lin);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [L(a), L(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Perceptual distance between two colors: Euclidean distance in OKLab, times 100. */
export function distance(a, b) {
  const lab = (hex) => {
    const [r, g, bl] = rgb(hex).map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [p, q] = [lab(a), lab(b)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** The pairs the spec measures ("Color rules"), with the floor each one has to clear. */
export const CONTRAST_CHECKS = [
  { fg: "text", bg: "bg", min: 4.5, what: "Texto no fundo" },
  { fg: "text", bg: "panel", min: 4.5, what: "Texto no painel" },
  { fg: "text", bg: "raised", min: 4.5, what: "Texto em botão" },
  { fg: "muted", bg: "bg", min: 4.5, what: "Texto secundário no fundo" },
  { fg: "muted", bg: "panel", min: 4.5, what: "Texto secundário no painel" },
  { fg: "muted", bg: "raised", min: 4.5, what: "Texto secundário em botão" },
  { fg: "faint", bg: "bg", min: 4.5, what: "Rótulo no fundo" },
  { fg: "faint", bg: "panel", min: 4.5, what: "Rótulo no painel" },
  { fg: "faint", bg: "raised", min: 4.5, what: "Rótulo em botão" },
  { fg: "accent-ink", bg: "accent", min: 4.5, what: "Texto no botão principal" },
  { fg: "danger", bg: "raised", min: 4.5, what: "Texto de erro em botão" },
  { fg: "danger-ink", bg: "danger", min: 4.5, what: "Texto no botão de sair" },
  { fg: "speak", bg: "bg", min: 3, what: "Halo de quem fala (gráfico)" },
  { fg: "live", bg: "panel", min: 3, what: "Marca de ao vivo (gráfico)" },
  { fg: "accent", bg: "bg", min: 3, what: "Anel de foco (gráfico)" },
  { fg: "away", bg: "panel", min: 3, what: "Lua de ausente (gráfico)" },
];

/** Pairs that must stay apart ("speaking is never the accent or the danger red", and so on). */
export const DISTANCE_CHECKS = [
  { a: "speak", b: "accent", what: "Falando × acento" },
  { a: "speak", b: "danger", what: "Falando × perigo" },
  { a: "live", b: "danger", what: "Ao vivo × perigo" },
  { a: "accent", b: "live", what: "Acento × ao vivo" },
  { a: "accent", b: "text", what: "Acento × texto" },
  // --away x accent (9.1) and --away x live (10.0) are deliberately absent: a recorded user exception
  // (2026-11-13), spec "Online presence", "Status marks". The crescent shape keeps them apart.
  { a: "away", b: "speak", what: "Ausente × falando" },
  { a: "away", b: "danger", what: "Ausente × perigo" },
];
