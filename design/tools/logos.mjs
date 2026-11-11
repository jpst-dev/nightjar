// Single source for the Nightjar logo options. Pure string builders, no DOM:
// build.mjs writes the SVG files from here and inlines this module into the page.

export const COLORWAYS = {
  noite: {
    label: "Noite",
    night: "#15131d",
    night2: "#2b2642",
    moon: "#e2d9ff",
    shade: "#a184ff",
    eye: "#ff8a3d",
    branch: "#3b3557",
    dim: "#8d87a6",
    speak: "#4fe08a",
    danger: "#f0495c",
  },
  crepusculo: {
    label: "Crepúsculo",
    night: "#0b0e1c",
    night2: "#1f2648",
    moon: "#f2d892",
    shade: "#c9a25a",
    eye: "#ff8a3d",
    branch: "#303861",
    dim: "#898eae",
    speak: "#4fe08a",
    danger: "#f0495c",
  },
};

export const OPTIONS = [
  { id: "f1", name: "Poleiro", family: "Figurativa", idea: "O bacurau pousado ao comprido no galho, em silhueta contra a lua." },
  { id: "f2", name: "Voo", family: "Figurativa", idea: "A silhueta em voo: asas longas e pontudas, cauda comprida, as manchas claras perto das pontas." },
  { id: "h1", name: "Crescente", family: "Híbrida", idea: "A ave é a própria lua crescente: o dorso faz o arco, o olho fica aceso." },
  { id: "h2", name: "Canto", family: "Híbrida", idea: "A cabeça da ave e, no lugar do corpo, a onda do canto que vai sumindo." },
];

/* ---------- Poleiro, round 2: one bird, drawn for three size ranges ---------- */

// Long and low, facing left: flat crown, big eye, the wing tip a step above the tail.
const F1_BIRD =
  "M13.4 37.5 16.4 36C17.2 32.6 20 30.3 23.8 30.1 26.4 30 28.8 30.5 30.8 31.3 33.6 31 37 31.6 40.4 33 43.6 34.3 46.4 36 48.8 37.9L47.8 39C50.6 39.4 53.4 40.1 56 41.1L55.4 42.4H18.4C16.8 41.2 15.9 39.9 15.8 38.6Z";

/** 48 px and up. `detail` (64 px and up) adds the wing line, the flecks and the twig. */
const F1_LARGE = (c, id, detail, bare) => `
<circle cx="32" cy="30.5" r="22" fill="${c.moon}"/>
<g transform="rotate(4 32 42)" stroke="${c.branch}" stroke-linecap="round" fill="none">
<path d="${bare ? "M4 43.2H60" : "M-6 43.2H70"}" stroke-width="4.4"/>${detail ? `<path d="M53 41.6 57.6 36.4" stroke-width="2.2"/>` : ""}
</g>
<clipPath id="${id}m"><circle cx="32" cy="30.5" r="22"/></clipPath>
<g clip-path="url(#${id}m)"><g transform="rotate(4 32 42)">
<path d="M-6 43.2H70" stroke="${c.night}" stroke-width="4.4"/>
<path d="${F1_BIRD}" fill="${c.night}"/>
<circle cx="21.6" cy="34.7" r="2.3" fill="${c.moon}"/>${
  detail
    ? `
<path d="M27.5 36.4C33.5 35.6 40.5 36.8 47 39.5" stroke="${c.moon}" stroke-width=".9" fill="none" opacity=".5"/>
<g fill="${c.moon}" opacity=".5"><ellipse cx="34" cy="33.5" rx="1.3" ry=".5" transform="rotate(14 34 33.5)"/><ellipse cx="38.4" cy="34.7" rx="1.3" ry=".5" transform="rotate(22 38.4 34.7)"/><ellipse cx="42.6" cy="36.4" rx="1.3" ry=".5" transform="rotate(30 42.6 36.4)"/></g>`
    : ""
}
</g></g>`;

/** 20 to 40 px: bigger moon and bird, level branch (a tilt only blurs at this size), no inner lines. */
const F1_SMALL = (c, id, moon, bare) => `
<circle cx="32" cy="31" r="26" fill="${moon}"/>
<path d="${bare ? "M4 45.5H60" : "M-4 45.5H68"}" stroke="${c.branch}" stroke-width="6" stroke-linecap="round"/>
<clipPath id="${id}m"><circle cx="32" cy="31" r="26"/></clipPath>
<g clip-path="url(#${id}m)">
<path d="M-4 45.5H68" stroke="${c.night}" stroke-width="6"/>
<g transform="translate(33.85 43.4) scale(1.12) translate(-34.7 -42.4)">
<path d="${F1_BIRD}" fill="${c.night}"/>
<circle cx="21.6" cy="34.6" r="2.7" fill="${moon}"/>
</g></g>`;

/* ---------- 64-unit symbols (no tile) ---------- */

const SYMBOL = {
  // `bare` (no tile behind it): the branch ends inside the box instead of running off the tile.
  f1: (c, id, px = 256, bare = false) => (px <= 40 ? F1_SMALL(c, id, c.moon, bare) : F1_LARGE(c, id, px >= 64, bare)),

  // Poleiro as shown in round 1, kept for the before/after.
  f1v1: (c, id) => `
<circle cx="32" cy="29.5" r="21" fill="${c.moon}"/>
<path d="M-6 43.2H70" transform="rotate(5 32 42)" stroke="${c.branch}" stroke-width="4.4" stroke-linecap="round"/>
<clipPath id="${id}m"><circle cx="32" cy="29.5" r="21"/></clipPath>
<g clip-path="url(#${id}m)"><g transform="rotate(5 32 42)">
<path d="M-6 43.2H70" stroke="${c.night}" stroke-width="4.4"/>
<g transform="translate(32 42.4) scale(1.1) translate(-32 -42.4)">
<path d="M14.8 37.2 17.6 35.6C18.6 32.2 21.6 30 25.4 29.8 29.4 29.6 33.2 30.4 37.4 32.2 42.6 34.4 47.6 37.2 52.4 40.7L51.6 42.4H18.6C17.3 40.9 16.8 39.3 17 38.1Z" fill="${c.night}"/>
<circle cx="23" cy="34.6" r="2" fill="${c.moon}"/>
<path d="M30 36.6C36 36.9 42 38.5 47.6 40.7" stroke="${c.moon}" stroke-width=".85" fill="none" opacity=".45"/>
</g>
</g></g>`,

  f2: (c) => `
<g transform="translate(32 32) rotate(-20) scale(.94) translate(-32 -32)" fill="${c.moon}">
<path d="M32 19C33.7 19 34.8 20.3 34.8 22.2 34.8 26 34.4 30 34 33L36.8 45.2Q32 47.6 27.2 45.2L30 33C29.6 30 29.2 26 29.2 22.2 29.2 20.3 30.3 19 32 19Z"/>
<path d="M34.6 22.8C39.5 20 45 19.2 49.5 20.6 54.5 22.2 58.4 26.6 60.6 33 56 29.8 51.5 28.8 47 29.6 42.4 30.4 38.2 32 34.4 34Z"/>
<path d="M29.4 22.8C24.5 20 19 19.2 14.5 20.6 9.5 22.2 5.6 26.6 3.4 33 8 29.8 12.5 28.8 17 29.6 21.6 30.4 25.8 32 29.6 34Z"/>
<ellipse cx="52.4" cy="25.8" rx="2.4" ry="1.2" transform="rotate(44 52.4 25.8)" fill="${c.night}"/>
<ellipse cx="11.6" cy="25.8" rx="2.4" ry="1.2" transform="rotate(-44 11.6 25.8)" fill="${c.night}"/>
</g>
<circle cx="49" cy="12.5" r="1.1" fill="${c.shade}"/>
<circle cx="14" cy="50" r=".9" fill="${c.shade}"/>
<circle cx="52.5" cy="49" r=".7" fill="${c.shade}"/>`,

  h1: (c) => `
<path d="M31.3 12A21 21 0 1 0 48.96 42.04 17.5 17.5 0 1 1 31.3 12Z" fill="${c.moon}"/>
<circle cx="28.6" cy="16.4" r="6.9" fill="${c.moon}"/>
<path d="M34.6 14.4 39.4 17 34.4 19Z" fill="${c.moon}"/>
<circle cx="30" cy="15.6" r="2.5" fill="${c.eye}"/>`,

  h2: (c) => `
<g transform="translate(1.2 0)">
<circle cx="17" cy="33" r="9.6" fill="${c.moon}"/>
<path d="M4.2 35 8.6 30.6 9.2 37.8Z" fill="${c.moon}"/>
<circle cx="14.6" cy="30.8" r="2.6" fill="${c.night}"/>
<rect x="30.5" y="27" width="4.6" height="12" rx="2.3" fill="${c.moon}"/>
<rect x="37.9" y="21.5" width="4.6" height="23" rx="2.3" fill="${c.moon}"/>
<rect x="45.3" y="25.5" width="4.6" height="15" rx="2.3" fill="${c.shade}"/>
<rect x="52.7" y="29.5" width="4.6" height="7" rx="2.3" fill="${c.shade}"/>
</g>`,
};

/* ---------- 16-unit tray glyphs, drawn for the pixel grid ---------- */

const TRAY = {
  // The moon fills the tile and the branch sits on a pixel row with moon left under it,
  // so the bird stands in front of the moon instead of on its rim.
  f1: (c, glyph, id) => `
<circle cx="8" cy="8" r="6.5" fill="${glyph}"/>
<rect x="0" y="11" width="16" height="1" fill="${c.branch}"/>
<clipPath id="${id}m"><circle cx="8" cy="8" r="6.5"/></clipPath>
<g clip-path="url(#${id}m)" fill="${c.night}">
<rect x="0" y="11" width="16" height="1"/>
<path d="M3 9.7 4 9 4.3 8Q4.8 7 6.2 7H7.4Q8.8 7.1 10.2 7.9L12.6 9.2 14.8 10.7V11H4V10.3Z"/>
<rect x="5" y="8" width="1" height="1" fill="${glyph}"/>
</g>`,

  f1v1: (c, glyph, id) => `
<circle cx="8" cy="7.5" r="5.5" fill="${glyph}"/>
<rect x="0" y="10" width="16" height="1" fill="${c.branch}"/>
<clipPath id="${id}m"><circle cx="8" cy="7.5" r="5.5"/></clipPath>
<g clip-path="url(#${id}m)" fill="${c.night}">
<rect x="0" y="10" width="16" height="1"/>
<path d="M3 10V9.1L4 8.8 4.5 7.5Q5 7 6 7H7.2L9.6 8 12 9.6V10Z"/>
<rect x="5" y="8" width="1" height="1" fill="${glyph}"/>
</g>`,

  f2: (c, glyph) => `
<g transform="rotate(-18 8 8)" fill="${glyph}">
<path d="M8.4 5.6C10.2 4.6 12.6 4.8 15.2 8.4 13 7.4 10.8 7.6 8.6 8.8Z"/>
<path d="M7.6 5.6C5.8 4.6 3.4 4.8.8 8.4 3 7.4 5.2 7.6 7.4 8.8Z"/>
<path d="M8 4.2Q9.1 4.2 9.1 5.6L8.9 8.6 10 12H6L7.1 8.6 6.9 5.6Q6.9 4.2 8 4.2Z"/>
</g>`,

  h1: (c, glyph, id, lit) => `
<g transform="translate(-.8 -1.35) scale(.293)">
<path d="M31.3 12A21 21 0 1 0 48.96 42.04 17.5 17.5 0 1 1 31.3 12Z" fill="${glyph}"/>
<circle cx="28.6" cy="16.4" r="7.2" fill="${glyph}"/>
<path d="M34.6 14 40.6 17.1 34.4 19.6Z" fill="${glyph}"/>
<circle cx="30" cy="15.8" r="3.1" fill="${lit ? c.eye : c.night}"/>
</g>`,

  h2: (c, glyph) => `
<circle cx="3.5" cy="8" r="2.5" fill="${glyph}"/>
<path d="M0 8.8 1.6 7.2V10Z" fill="${glyph}"/>
<circle cx="3" cy="7.3" r=".72" fill="${c.night}"/>
<rect x="7" y="6" width="2" height="4" rx="1" fill="${glyph}"/>
<rect x="10" y="4" width="2" height="8" rx="1" fill="${glyph}"/>
<rect x="13" y="5.5" width="2" height="5" rx="1" fill="${glyph}"/>`,
};

const svg = (box, body, size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}"${size ? ` width="${size}" height="${size}"` : ""}>${body}</svg>`;

/**
 * The symbol alone, on a transparent ground (made for dark backgrounds).
 * `px` is the size it will be shown at; Poleiro picks its drawing from it.
 */
export function symbol(opt, c, { id = opt, size, px = size ?? 256 } = {}) {
  return svg(64, SYMBOL[opt](c, id, px, true), size);
}

/** The app tile: taskbar, installer, window icon. `px` as in `symbol`. */
export function tile(opt, c, { id = opt, size, px = size ?? 256 } = {}) {
  if (opt === "f1" && px <= 16) {
    return svg(16, `<rect width="16" height="16" rx="3.6" fill="${c.night}"/>` + TRAY.f1(c, c.moon, id), size);
  }
  const bg = `<defs><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.night2}"/><stop offset="1" stop-color="${c.night}"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#${id}g)"/>`;
  return svg(64, bg + SYMBOL[opt](c, id, px), size);
}

/** Poleiro in one color (`currentColor`): the moon with the bird and the branch cut out of it. */
export function mono(size) {
  return svg(
    64,
    `<mask id="mm" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><rect width="64" height="64" fill="#000"/><circle cx="32" cy="30.5" r="22" fill="#fff"/><g transform="rotate(4 32 42)"><path d="M-6 43.2H70" stroke="#000" stroke-width="4.4"/><path d="${F1_BIRD}" fill="#000"/><circle cx="21.6" cy="34.7" r="2.3" fill="#fff"/></g></mask>
<mask id="mo" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><rect width="64" height="64" fill="#fff"/><circle cx="32" cy="30.5" r="23.8" fill="#000"/></mask>
<rect width="64" height="64" fill="currentColor" mask="url(#mm)"/>
<path d="M4 43.2H60" transform="rotate(4 32 42)" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" mask="url(#mo)"/>`,
    size,
  );
}

export const TRAY_STATES = [
  { id: "idle", label: "Fora de chamada" },
  { id: "call", label: "Em chamada" },
  { id: "muted", label: "Microfone silenciado" },
];

/**
 * Tray icon, 16 px grid. A dark tile carries its own ground, so the glyph reads on a light
 * taskbar and on a dark one. State is shape, not only color: dim glyph, a dot, a slash.
 */
export function tray(opt, c, state = "idle", { id = `${opt}t${state}`, size, px = size ?? 16 } = {}) {
  const glyph = state === "idle" ? c.dim : c.moon;
  // Poleiro above 16 px (125 % and 150 % display scale): the small drawing, same state marks.
  if (opt === "f1" && px > 16) {
    const m =
      state === "call"
        ? `<circle cx="50" cy="50" r="14" fill="${c.night}"/><circle cx="50" cy="50" r="10" fill="${c.speak}"/>`
        : state === "muted"
          ? `<path d="M12 52 52 12" stroke="${c.night}" stroke-width="16" stroke-linecap="round"/><path d="M12 52 52 12" stroke="${c.danger}" stroke-width="7.6" stroke-linecap="round"/>`
          : "";
    return svg(64, `<rect width="64" height="64" rx="14.4" fill="${c.night}"/>` + F1_SMALL(c, id, glyph) + m, size);
  }
  const mark =
    state === "call"
      ? `<circle cx="12.5" cy="12.5" r="3.5" fill="${c.night}"/><circle cx="12.5" cy="12.5" r="2.5" fill="${c.speak}"/>`
      : state === "muted"
        ? `<path d="M3 13 13 3" stroke="${c.night}" stroke-width="4.2" stroke-linecap="round"/><path d="M3 13 13 3" stroke="${c.danger}" stroke-width="2" stroke-linecap="round"/>`
        : "";
  const bg = `<rect width="16" height="16" rx="3.6" fill="${c.night}"/>`;
  return svg(16, bg + TRAY[opt](c, glyph, id, state !== "idle") + mark, size);
}

/**
 * Symbol tile plus the name. With `outline` (from tools/wordmark.mjs: { d, width, cap }) the name
 * is a path and needs no font; without it, the name is live text in `font`.
 */
export function lockup(opt, c, { id = `${opt}l`, font = "'Segoe UI Variable Display','Segoe UI',sans-serif", weight = 650, ink = "#ece9f3", outline = null } = {}) {
  const t = tile(opt, c, { id, px: 64 }).replace(/^<svg[^>]*>|<\/svg>$/g, "");
  if (outline) {
    const w = Math.ceil(80 + outline.width);
    const base = Math.round((32 + outline.cap / 2) * 100) / 100; // capitals centered on the tile
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 64" width="${w}" height="64"><g>${t}</g><path transform="translate(80 ${base})" d="${outline.d}" fill="${ink}"/></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 268 64" width="268" height="64"><g>${t}</g><text x="82" y="43" font-family="${font}" font-size="34" font-weight="${weight}" letter-spacing="-.4" fill="${ink}">Nightjar</text></svg>`;
}
