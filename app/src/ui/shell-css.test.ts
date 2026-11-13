import { describe, expect, it } from "vitest";
import shellCss from "./shell.css?raw";

// The chat's sources: message text is drawn only as React text nodes.
const chatSources = import.meta.glob(["../chat/*.ts", "./Chat*.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

type Declaration = { prop: string; value: string };
type Rule = { selectors: string[]; declarations: Declaration[] };

/** Innermost `selector { ... }` blocks, so rules inside `@media` and `@keyframes` steps come out too. */
function parse(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selectors: selector!.split(",").map((s) => s.trim()),
    declarations: body!.split(";").flatMap((d) => {
      const colon = d.indexOf(":");
      return colon < 0 ? [] : [{ prop: d.slice(0, colon).trim(), value: d.slice(colon + 1).trim() }];
    }),
  }));
}

const lastCompound = (selector: string) => selector.split(/[\s>+~]+/).at(-1)!;
const hasClass = (compound: string, name: string) => new RegExp(`\\.${name}(?![\\w-])`).test(compound);
const report = (rule: Rule, d: Declaration) => `${rule.selectors.join(", ")} { ${d.prop}: ${d.value} }`;

function offenders(css: string, breaks: (rule: Rule, d: Declaration) => boolean): string[] {
  return parse(css).flatMap((rule) => rule.declarations.filter((d) => breaks(rule, d)).map((d) => report(rule, d)));
}

const sizeOffenders = (css: string) =>
  offenders(
    css,
    (rule, d) =>
      d.prop === "font-size" &&
      !/^var\(--[td]-[\w-]+\)$/.test(d.value) &&
      !rule.selectors.every((s) => /\.avatar\b/.test(lastCompound(s))),
  );

// The accent, and the chat's tints of it (background-only tokens), are never a text color.
const ACCENT_TEXT = /var\(--(?:accent|chat-mention-me|chat-mention-row)\)/;
const accentTextOffenders = (css: string) => offenders(css, (_, d) => d.prop === "color" && ACCENT_TEXT.test(d.value));

// --away (amber, a user exception to the distance floor) is a graphic only, never a text color.
const awayTextOffenders = (css: string) => offenders(css, (_, d) => d.prop === "color" && /var\(--away\)/.test(d.value));

const MAX_MOTION_MS = 200;
// The canto's @keyframes name: the one animation allowed to run longer.
const namesCanto = (s: string) => /(^|\s)canto(\s|$)/.test(s);

// In a layer of `transition` or `animation`, the first time is the duration; a second one is the delay.
function layerMs(layer: string): number | null {
  const time = /(?:^|\s)(\d*\.?\d+)(ms|s)(?=\s|$)/.exec(layer);
  return time ? Number(time[1]) * (time[2] === "s" ? 1000 : 1) : null;
}

const motionOffenders = (css: string) =>
  offenders(css, (rule, d) => {
    if (!["transition", "transition-duration", "animation", "animation-duration"].includes(d.prop)) return false;
    const animation = d.prop.startsWith("animation");
    const cantoRule = rule.declarations.some((o) => o.prop === "animation-name" && namesCanto(o.value));
    if (animation && cantoRule) return false;
    return d.value
      .replace(/\([^)]*\)/g, "")
      .split(",")
      .some((layer) => !(animation && namesCanto(layer)) && (layerMs(layer) ?? 0) > MAX_MOTION_MS);
  });

// The steps of a `@keyframes` block, with the block's own braces taken off so `parse` can read them.
function keyframesBody(css: string, name: string): string | null {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return new RegExp(`@keyframes\\s+${name}\\s*\\{((?:[^{}]*\\{[^{}]*\\})*)\\s*\\}`).exec(text)?.[1] ?? null;
}

const IN_THE_FLOW = [
  "side",
  "stage",
  "perch-person",
  "player",
  "card",
  "share-card",
  "chat-msg",
  "chat-composer",
  "chat-day",
  "chat-new",
  "chat-list",
  "chat-img",
  "chat-preview",
  "chan",
  "dot",
  "chat-title",
  "kind",
  "at",
  "mention-picker-item",
  "mention-picker-label",
  "mention-picker-sep",
  "mention-picker-foot",
  "chan-row",
  "chan-chat",
  "chan-more",
  "chan-mute",
  "mention-count",
];

const flowBorderOffenders = (css: string) =>
  offenders(
    css,
    (rule, d) =>
      /^border(-(top|right|bottom|left))?(-width)?$/.test(d.prop) &&
      !/^(0|none)\b/.test(d.value) &&
      rule.selectors.some((s) => IN_THE_FLOW.some((name) => hasClass(lastCompound(s), name))),
  );

describe("the checkers", () => {
  it("read the real stylesheet", () => {
    expect(parse(shellCss).length).toBeGreaterThan(100);
  });

  it("sizes: scale tokens and avatar initials pass, anything else fails", () => {
    expect(sizeOffenders(".a { font-size: var(--t-sm); } .b { font-size: var(--d-lg); }")).toEqual([]);
    expect(sizeOffenders(".x .avatar-lg { font-size: 16px; }")).toEqual([]);
    expect(sizeOffenders(".avatar-lg .nm { font-size: 16px; }")).toHaveLength(1);
    expect(sizeOffenders("@media print { .a { font-size: 13px; } }")).toHaveLength(1);
  });

  it("away: only the color property", () => {
    expect(awayTextOffenders(".a { background: var(--away); border-color: var(--away); }")).toEqual([]);
    expect(awayTextOffenders(".a { color: var(--away); }")).toHaveLength(1);
  });

  it("accent: only the color property, only the accent itself", () => {
    expect(accentTextOffenders(".a { accent-color: var(--accent); border-color: var(--accent); }")).toEqual([]);
    expect(accentTextOffenders(".a { color: var(--accent-ink); }")).toEqual([]);
    expect(accentTextOffenders(".a { color: var(--accent); }")).toHaveLength(1);
  });

  it("accent: the chat's mention tints count as the accent", () => {
    const tints = ".a { background: var(--chat-mention-me); background: var(--chat-mention-row); }";
    expect(accentTextOffenders(tints)).toEqual([]);
    expect(accentTextOffenders(".a { color: var(--chat-mention); }")).toEqual([]);
    expect(accentTextOffenders(".a { color: var(--chat-mention-me); }")).toHaveLength(1);
    expect(accentTextOffenders(".a { color: var(--chat-mention-row); }")).toHaveLength(1);
  });

  it("motion: the canto is exempt by name, and only the canto", () => {
    expect(motionOffenders(".a { animation: canto 2.6s ease-out infinite; }")).toEqual([]);
    expect(motionOffenders(".a { animation-name: canto; animation-duration: 2.6s; }")).toEqual([]);
    expect(motionOffenders(".a { animation: rise 160ms ease-out 1s; }")).toEqual([]);
    expect(motionOffenders(".a { transition: opacity 0.2s cubic-bezier(0.2, 0, 1, 1); }")).toEqual([]);
    expect(motionOffenders(".a { animation: rise 0.25s; }")).toHaveLength(1);
    expect(motionOffenders(".a { transition: opacity 0.1s, left 300ms; }")).toHaveLength(1);
    expect(motionOffenders(".a { transition: canto 2.6s; }")).toHaveLength(1);
  });

  it("borders: the element itself with a width, not its parts", () => {
    expect(flowBorderOffenders(".card-head { border-bottom: 1px solid; } .card .x { border: 1px solid; }")).toEqual([]);
    expect(flowBorderOffenders(".player.full { border: 0; } .pop { border: 1px solid; }")).toEqual([]);
    expect(flowBorderOffenders(".share-slot > .player { border: 1px solid; }")).toHaveLength(1);
    expect(flowBorderOffenders(".share-card.stopped { border: 2px solid; }")).toHaveLength(1);
    expect(flowBorderOffenders(".chat-msg:hover { border: 1px solid; }")).toHaveLength(1);
    expect(flowBorderOffenders(".chat-view.panel .chat-composer { border-top: 1px solid; }")).toHaveLength(1);
    expect(flowBorderOffenders(".chat-day, .chat-new, .chat-list { border: 1px solid; }")).toHaveLength(1);
    expect(flowBorderOffenders(".chat-msg .chat-acts { border: 1px solid; }")).toEqual([]);
    expect(flowBorderOffenders(".chat-img.uploading { border: 1px solid; }")).toHaveLength(1);
  });
});

describe("shell.css", () => {
  it("font sizes come from the scale", () => {
    expect(sizeOffenders(shellCss)).toEqual([]);
  });

  it("the avatar's status mark rules are scoped under .avatar, never a bare .st (the Perch's text is a .st)", () => {
    const lines = shellCss.split("\n");
    expect(lines.filter((l) => /^\.st\b/.test(l))).toEqual([]);
    const marks = lines.filter((l) => /\.st-(online|away|dnd|offline|invisible)\b/.test(l));
    expect(marks.length).toBeGreaterThan(0);
    for (const l of marks) expect(l).toMatch(/^\.avatar > \.st/);
  });

  it("--away is never text", () => {
    expect(awayTextOffenders(shellCss)).toEqual([]);
  });

  it("the accent is never a text color", () => {
    expect(accentTextOffenders(shellCss)).toEqual([]);
  });

  it("nothing but the canto runs longer than 200 ms", () => {
    expect(motionOffenders(shellCss)).toEqual([]);
  });

  it("only what floats has a border", () => {
    expect(flowBorderOffenders(shellCss)).toEqual([]);
  });

  it("text_channel_rows_mark_unread", () => {
    const decls = (selector: string) =>
      parse(shellCss)
        .filter((rule) => rule.selectors.includes(selector))
        .flatMap((rule) => rule.declarations);
    expect(decls(".chan.unread .name")).toContainEqual({ prop: "font-weight", value: "600" });
    expect(decls(".chan.unread")).toContainEqual({ prop: "color", value: "var(--text)" });
    expect(decls(".chan .dot")).toContainEqual({ prop: "background", value: "var(--text)" });
    expect(decls(".chan .dot")).toContainEqual({ prop: "flex", value: "none" });
    expect(decls(".chan .dot")).toContainEqual({ prop: "width", value: "8px" });
    expect(decls(".chan .dot")).toContainEqual({ prop: "height", value: "8px" });
    expect(decls(".chan.tx > .icon")).toContainEqual({ prop: "stroke", value: "var(--faint)" });
    // The open channel's # is the accent as a stroke, never as text.
    expect(decls(".chan.tx.here > .icon")).toContainEqual({ prop: "stroke", value: "var(--accent)" });
  });

  it("mention_counts_and_muted_rows", () => {
    const rules = parse(shellCss);
    const decls = (selector: string) =>
      rules.filter((rule) => rule.selectors.includes(selector)).flatMap((rule) => rule.declarations);
    const at = (selector: string) => rules.findIndex((rule) => rule.selectors.includes(selector));
    // The pill: the accent as a background, its ink as the text (never the accent as text).
    expect(decls(".mention-count")).toContainEqual({ prop: "background", value: "var(--accent)" });
    expect(decls(".mention-count")).toContainEqual({ prop: "color", value: "var(--accent-ink)" });
    expect(decls(".mention-count")).toContainEqual({ prop: "font-size", value: "var(--t-xs)" });
    // A muted row in --faint, its dot too, and its name not bold even while unread (the rule comes later).
    expect(decls(".chan.muted")).toContainEqual({ prop: "color", value: "var(--faint)" });
    expect(decls(".chan.muted .dot")).toContainEqual({ prop: "background", value: "var(--faint)" });
    expect(decls(".chan.muted .name")).toContainEqual({ prop: "font-weight", value: "500" });
    expect(at(".chan.muted .name")).toBeGreaterThan(at(".chan.unread .name"));
    expect(at(".chan.muted")).toBeGreaterThan(at(".chan.unread"));
    // Hovered, a muted row stays dimmed in --muted (--faint on --hover is 4.43:1); the row's hover rule would make it
    // --text, so this rule comes after it.
    expect(decls(".chan-row:hover > .chan.muted")).toContainEqual({ prop: "color", value: "var(--muted)" });
    expect(at(".chan-row:hover > .chan.muted")).toBeGreaterThan(at(".chan-row:hover > .chan"));
    // A room's people count: --faint at rest, --muted on a hovered row (--faint on --hover is 4.43:1).
    expect(decls(".chan .count")).toContainEqual({ prop: "color", value: "var(--faint)" });
    expect(decls(".chan-row:hover > .chan .count")).toContainEqual({ prop: "color", value: "var(--muted)" });
    expect(at(".chan-row:hover > .chan .count")).toBeGreaterThan(at(".chan .count"));
    expect(at(".chan-row:hover > .chan .count")).toBeGreaterThan(at(".chan-row:hover > .chan"));
    // The open row's accent stroke is its first icon only: the crossed bell keeps the row's color.
    expect(decls(".chan.here > .icon")).toContainEqual({ prop: "stroke", value: "var(--accent)" });
    expect(at(".chan.here .icon")).toBe(-1);
    // The tools show on hover and keyboard focus; a room's chat button with a count shows with no hover,
    // and its rule wins over the 28 px of the hover rules (it comes later, with the same weight).
    for (const shown of [".chan-row:hover .chan-chat", ".chan-row:has(:focus-visible) .chan-more"]) {
      expect(decls(shown)).toContainEqual({ prop: "opacity", value: "1" });
    }
    expect(decls(".chan-chat")).toContainEqual({ prop: "opacity", value: "0" });
    expect(decls(".chan-more")).toContainEqual({ prop: "opacity", value: "0" });
    const count = ".chan-row .chan-chat.has-count";
    expect(decls(count)).toContainEqual({ prop: "opacity", value: "1" });
    expect(decls(count)).toContainEqual({ prop: "width", value: "auto" });
    expect(at(count)).toBeGreaterThan(at(".chan-row:hover .chan-chat"));
    // While a row menu is open its ⋯ stays, so the menu does not move when the pointer leaves the row.
    expect(decls('.chan-row:has([aria-expanded="true"]) .chan-more')).toContainEqual({ prop: "opacity", value: "1" });
  });

  it("text_title_row_kind_and_mark", () => {
    const decls = (selector: string) =>
      parse(shellCss)
        .filter((rule) => rule.selectors.includes(selector))
        .flatMap((rule) => rule.declarations);
    // "canal de texto" is the small faint label after the name (sketch frame 8).
    expect(decls(".chat-title .kind")).toContainEqual({ prop: "font-size", value: "var(--t-xs)" });
    expect(decls(".chat-title .kind")).toContainEqual({ prop: "color", value: "var(--faint)" });
    // The name no longer fills the row (the kind and the mark follow it); the X keeps the right end.
    expect(decls(".chat-title h2")).not.toContainEqual({ prop: "flex", value: "1" });
    expect(decls(".chat-title-x")).toContainEqual({ prop: "margin-left", value: "auto" });
  });

  it("mention_row_and_tokens", () => {
    const decls = (selector: string) =>
      parse(shellCss)
        .filter((rule) => rule.selectors.includes(selector))
        .flatMap((rule) => rule.declarations);
    expect(decls(".chat-msg.mention")).toContainEqual({ prop: "background", value: "var(--chat-mention-row)" });
    // The tint stays on hover and focus (the hover rule would otherwise replace it).
    expect(decls(".chat-msg.mention:hover")).toContainEqual({ prop: "background", value: "var(--chat-mention-row)" });
    // The 2 px gold mark is a positioned background, not a border.
    const mark = decls(".chat-msg.mention::before");
    expect(mark).toContainEqual({ prop: "background", value: "var(--accent)" });
    expect(mark).toContainEqual({ prop: "position", value: "absolute" });
    expect(mark).toContainEqual({ prop: "width", value: "2px" });
    // The time in --muted: --faint falls below 4.5:1 on the tint.
    expect(decls(".chat-msg.mention .chat-meta time")).toContainEqual({ prop: "color", value: "var(--muted)" });
    expect(decls(".chat-msg.mention .chat-gut")).toContainEqual({ prop: "color", value: "var(--muted)" });
    // Tokens: text in --text, weight 600, on the mention tints.
    expect(decls(".at")).toContainEqual({ prop: "color", value: "var(--text)" });
    expect(decls(".at")).toContainEqual({ prop: "font-weight", value: "600" });
    expect(decls(".at")).toContainEqual({ prop: "background", value: "var(--chat-mention)" });
    expect(decls(".at.me")).toContainEqual({ prop: "background", value: "var(--chat-mention-me)" });
  });

  it("mention_picker_floats_above_the_composer", () => {
    const decls = (selector: string) =>
      parse(shellCss)
        .filter((rule) => rule.selectors.includes(selector))
        .flatMap((rule) => rule.declarations);
    expect(decls(".mention-picker")).toContainEqual({ prop: "position", value: "absolute" });
    expect(decls(".mention-picker")).toContainEqual({ prop: "bottom", value: "calc(100% + 8px)" });
    expect(decls(".mention-picker-item.sel")).toContainEqual({ prop: "background", value: "var(--hover)" });
    expect(decls(".mention-picker-foot")).toContainEqual({ prop: "color", value: "var(--faint)" });
    // One highlight: hover makes an option active (ChatComposer), so no separate hover look.
    const hover = parse(shellCss).filter((r) => r.selectors.some((s) => /\.mention-picker-item:hover/.test(s)));
    expect(hover).toEqual([]);
    // It fits under the title strip in a short window; the options scroll, the footer stays.
    const maxHeight = decls(".mention-picker").find((d) => d.prop === "max-height")?.value;
    expect(maxHeight).toBe("min(390px, calc(100vh - var(--titlebar-h) - 140px))");
    expect(decls(".mention-picker-list")).toContainEqual({ prop: "overflow-y", value: "auto" });
    expect(decls(".mention-picker-list")).toContainEqual({ prop: "min-height", value: "0" });
  });

  it("message_text_wraps_anywhere", () => {
    const text = parse(shellCss).filter((rule) => rule.selectors.includes(".chat-text"));
    const decls = text.flatMap((rule) => rule.declarations);
    expect(decls).toContainEqual({ prop: "overflow-wrap", value: "anywhere" });
    expect(decls).toContainEqual({ prop: "white-space", value: "pre-line" });
  });

  it("inline_image_look", () => {
    const decls = (selector: string) =>
      parse(shellCss)
        .filter((rule) => rule.selectors.includes(selector))
        .flatMap((rule) => rule.declarations);
    expect(decls(".chat-img")).toContainEqual({ prop: "border-radius", value: "var(--radius-md)" });
    // The reserved box shows --screen until the image has loaded (and while the window is hidden).
    expect(decls(".chat-img")).toContainEqual({ prop: "background", value: "var(--screen)" });
    expect(decls(".chat-img.uploading > img")).toContainEqual({ prop: "opacity", value: "0.4" });
    // The progress fill is the accent as a background, never as text.
    expect(decls(".chat-img-bar > i")).toContainEqual({ prop: "background", value: "var(--accent)" });
  });

  it("link_preview_look", () => {
    const rules = parse(shellCss);
    const decls = (selector: string) =>
      rules.filter((rule) => rule.selectors.includes(selector)).flatMap((rule) => rule.declarations);
    expect(decls(".chat-preview")).toContainEqual({ prop: "background", value: "var(--raised)" });
    // No border: only the button's reset.
    expect(decls(".chat-preview").filter((d) => d.prop.startsWith("border-") && d.prop !== "border-radius")).toEqual([]);
    expect(decls(".chat-preview").filter((d) => d.prop === "border").map((d) => d.value)).toEqual(["0"]);
    // The title is a link: --chat-link passes the floor only with links always underlined.
    expect(decls(".chat-preview-title")).toContainEqual({ prop: "color", value: "var(--chat-link)" });
    expect(decls(".chat-preview-title")).toContainEqual({ prop: "text-decoration", value: "underline" });
    expect(decls(".chat-preview-thumb")).toContainEqual({ prop: "width", value: "128px" });
    expect(decls(".chat-preview-thumb")).toContainEqual({ prop: "height", value: "72px" });
    expect(decls(".chat-preview-thumb > img")).toContainEqual({ prop: "object-fit", value: "cover" });
    expect(decls(".chat-preview-desc")).toContainEqual({ prop: "-webkit-line-clamp", value: "2" });
    // A long title stays at two lines too (the narrow side panel leaves the text ~94 px).
    expect(decls(".chat-preview-title")).toContainEqual({ prop: "-webkit-line-clamp", value: "2" });
    expect(decls(".chat-preview-title")).toContainEqual({ prop: "overflow", value: "hidden" });
    // Without a thumbnail the card has one column: no empty second column and no gap after the text.
    expect(decls(".chat-preview:not(:has(.chat-preview-thumb))")).toContainEqual({
      prop: "grid-template-columns",
      value: "minmax(0, 1fr)",
    });
  });

  it("viewer_fits_the_image_to_the_window", () => {
    const decls = (selector: string) =>
      parse(shellCss)
        .filter((rule) => rule.selectors.includes(selector))
        .flatMap((rule) => rule.declarations);
    expect(decls(".viewer")).toContainEqual({ prop: "background", value: "var(--chat-viewer-scrim)" });
    expect(decls(".viewer")).toContainEqual({ prop: "position", value: "fixed" });
    expect(decls(".viewer-img > img")).toContainEqual({ prop: "object-fit", value: "contain" });
    expect(decls(".viewer-img > img")).toContainEqual({ prop: "max-width", value: "100%" });
    expect(decls(".viewer-img > img")).toContainEqual({ prop: "max-height", value: "100%" });
    // Natural size, never upscaled: no rule stretches the image to the box.
    expect(decls(".viewer-img > img")).toContainEqual({ prop: "width", value: "auto" });
    expect(decls(".viewer-img > img")).toContainEqual({ prop: "height", value: "auto" });
    expect(decls(".viewer-img")).toContainEqual({ prop: "place-items", value: "center" });
    // One track the size of the box: with `auto` tracks a tall image would size its row and escape the cap.
    expect(decls(".viewer-img")).toContainEqual({ prop: "grid-template", value: "minmax(0, 1fr) / minmax(0, 1fr)" });
    expect(decls(".viewer-img > img")).toContainEqual({ prop: "border-radius", value: "var(--radius-sm)" });
  });

  it("no_rule_overrides_image_orientation", () => {
    // <img> keeps the engine default (from-image), so a rotated JPEG draws as measured.
    const props = parse(shellCss).flatMap((rule) => rule.declarations.map((d) => d.prop));
    expect(props).not.toContain("image-orientation");
  });

  it("no_dangerously_set_inner_html_in_chat_files", () => {
    const files = Object.keys(chatSources);
    const components = files.filter((f) => /\/Chat\w+\.tsx$/.test(f) && !f.endsWith(".test.tsx"));
    expect(components.sort()).toEqual([
      "./ChatBand.tsx",
      "./ChatComposer.tsx",
      "./ChatDeleteDialog.tsx",
      "./ChatImage.tsx",
      "./ChatImageViewer.tsx",
      "./ChatMessage.tsx",
      "./ChatPreview.tsx",
      "./ChatView.tsx",
    ]);
    expect(files.filter((f) => f.startsWith("../chat/")).length).toBeGreaterThanOrEqual(5);
    const forbidden = ["dangerously", "SetInnerHTML"].join("");
    expect(files.filter((f) => String(chatSources[f]).includes(forbidden))).toEqual([]);
  });

  it("the canto animates only transform and opacity", () => {
    const steps = keyframesBody(shellCss, "canto");
    expect(steps).not.toBeNull();
    expect(parse(steps!).flatMap((step) => step.declarations).length).toBeGreaterThan(0);
    expect(offenders(steps!, (_, d) => d.prop !== "transform" && d.prop !== "opacity")).toEqual([]);
  });

  it("the_title_bar_sits_above_the_dialogs", () => {
    const z = (selector: string) => {
      const d = parse(shellCss)
        .find((r) => r.selectors.includes(selector))
        ?.declarations.find((x) => x.prop === "z-index");
      return Number(d?.value);
    };
    expect(z(".titlebar")).toBeGreaterThan(z(".scrim"));
    expect(z(".titlebar")).toBeGreaterThan(z(".viewer"));
  });

  it("the_image_viewer_top_row_starts_below_the_strip", () => {
    // The viewer's close button sits at the top right, under the window controls: its row starts below the strip,
    // so no click meant for it reaches Maximizar or Fechar.
    const padding = parse(shellCss)
      .find((r) => r.selectors.includes(".viewer-top"))
      ?.declarations.find((d) => d.prop === "padding")?.value;
    expect(padding?.startsWith("calc(var(--titlebar-h) + ")).toBe(true);
  });

  it("a_tall_dialog_starts_below_the_strip", () => {
    // A dialog taller than the window fills the scrim's box: its top must clear the strip (drag region and controls).
    const top = parse(shellCss)
      .find((r) => r.selectors.includes(".scrim"))
      ?.declarations.find((d) => d.prop === "padding-top")?.value;
    expect(top?.startsWith("calc(var(--titlebar-h) + ")).toBe(true);
  });

  it("the_close_button_reaches_the_corner", () => {
    const decl = (selector: string, prop: string) =>
      parse(shellCss)
        .find((r) => r.selectors.includes(selector) && r.declarations.some((x) => x.prop === prop))
        ?.declarations.find((x) => x.prop === prop)?.value;
    expect(decl(".win-ctl", "top")).toBe("0");
    expect(decl(".win-ctl", "right")).toBe("0");
    expect(decl(".win-btn", "height")).toBe("var(--titlebar-h)");
  });

  it("window_controls_stop_moving_with_reduced_motion", () => {
    const blocks = [...shellCss.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{/g)].map((m) => {
      let depth = 1;
      let i = m.index! + m[0].length;
      const start = i;
      for (; i < shellCss.length && depth > 0; i++) depth += shellCss[i] === "{" ? 1 : shellCss[i] === "}" ? -1 : 0;
      return shellCss.slice(start, i - 1);
    });
    const rules = blocks.flatMap((b) => parse(b));
    expect(
      rules.some(
        (r) =>
          r.selectors.includes(".win-face") && r.declarations.some((d) => d.prop === "transition" && d.value === "none"),
      ),
    ).toBe(true);
  });
});

/** The rules inside every `@media (max-width: 1095px) { ... }` block (the people column's breakpoint). */
function narrowRules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  for (const m of text.matchAll(/@media \(max-width: 1095px\) \{/g)) {
    let depth = 1;
    let i = m.index! + m[0].length;
    const start = i;
    while (depth > 0 && i < text.length) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}") depth--;
      i++;
    }
    out.push(...parse(text.slice(start, i - 1)));
  }
  return out;
}

describe("the people column in a narrow window (user, 2026-11-13, after the 960 px check)", () => {
  const narrow = narrowRules(shellCss);
  const decl = (rule: Rule | undefined, prop: string) => rule?.declarations.find((d) => d.prop === prop)?.value;

  it("below_1096px_the_shell_keeps_two_columns", () => {
    const rule = narrow.find((r) => r.selectors.includes(".shell.with-people"));
    expect(decl(rule, "grid-template-columns")).toBe("256px minmax(0, 1fr)");
  });

  it("below_1096px_the_column_is_a_layer_over_the_stage_under_the_head_and_the_strip", () => {
    const rule = narrow.find((r) => r.selectors.length === 1 && r.selectors[0] === ".shell > .people-col");
    expect(decl(rule, "position")).toBe("fixed");
    // Starts below the title strip and the head / band (the toggle and the chat button stay reachable).
    expect(decl(rule, "top")).toMatch(/var\(--titlebar-h\)/);
    expect(decl(rule, "right")).toBe("10px");
    expect(decl(rule, "bottom")).toBe("10px");
    expect(decl(rule, "margin-top")).toBe("0");
    // Below the strip's 20.
    expect(Number(decl(rule, "z-index"))).toBeLessThan(20);
    expect(Number(decl(rule, "z-index"))).toBeGreaterThan(0);
  });

  it("the_over_look_is_shared_with_the_in_split_column", () => {
    const rule = narrow.find((r) => r.selectors.includes(".people-col.in-split"));
    expect(rule?.selectors).toContain(".shell > .people-col");
    expect(decl(rule, "box-shadow")).toContain("0 16px 40px #0008");
  });
});

/**
 * How far the narrow overlay's top is from the real elements' bottom edge, in px: the overlay's own offset less
 * the strip, the call band (min-height and margin-bottom) and the chat title row under it (top padding and the
 * X's height), all read from their own rules. Negative = the overlay would cover the X.
 */
function narrowClearance(css: string): number {
  const rules = parse(css);
  const own = (sel: string, prop: string, from = rules): string => {
    for (const r of from) {
      if (r.selectors.length === 1 && r.selectors[0] === sel) {
        const v = r.declarations.find((d) => d.prop === prop)?.value;
        if (v !== undefined) return v;
      }
    }
    throw new Error(`${sel} { ${prop} } not found`);
  };
  const px = (v: string) => Number(v.replace("px", ""));
  const overlay = narrowRules(css);
  const col = ".shell > .people-col";
  const top = own(col, "top", overlay);
  const parts = ["--band-h", "--band-gap", "--title-row", "--clear"];
  for (const part of parts) expect(top).toContain(`var(${part})`);
  expect(top).toContain("var(--titlebar-h)");
  const offset = px(own(":root", "--titlebar-h")) + parts.reduce((sum, p) => sum + px(own(col, p, overlay)), 0);
  const titleTop = px(own(".chat-title", "padding").split(/\s+/)[0]!);
  const below =
    px(own(":root", "--titlebar-h")) +
    px(own(".chat-band", "min-height")) +
    px(own(".chat-band", "margin-bottom")) +
    titleTop +
    px(own(".chat-title-x", "height"));
  return offset - below;
}

describe("the narrow people column clears every header row", () => {
  it("starts_below_the_strip_the_band_its_margin_and_the_chat_title_row_with_its_X", () => {
    // The real rules: a taller band, margin, title padding or X moves `below`; this fails until the parts follow.
    expect(narrowClearance(shellCss)).toBeGreaterThan(0);
  });

  it("fails_when_the_band_grows_without_the_overlay_following", () => {
    const grown = shellCss.replace(/(\.chat-band \{[^}]*min-height: )60px/, "$170px");
    expect(grown).not.toBe(shellCss);
    expect(narrowClearance(grown)).toBeLessThan(0);
  });
});
