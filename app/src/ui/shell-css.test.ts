import { describe, expect, it } from "vitest";
import tokensCss from "../theme/tokens.css?raw";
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
  "person",
  "people-row",
  "pm-group",
  "pm-item",
  "pm-check",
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

  it("room_chat_dot_shows_without_hover", () => {
    const rules = parse(shellCss);
    const decls = (selector: string) =>
      rules.filter((rule) => rule.selectors.includes(selector)).flatMap((rule) => rule.declarations);
    const at = (selector: string) => rules.findIndex((rule) => rule.selectors.includes(selector));
    // The room chat button's dot: the text channels' dot (--text fill, never the accent).
    for (const [prop, value] of [
      ["background", "var(--text)"],
      ["width", "8px"],
      ["height", "8px"],
      ["flex", "none"],
    ]) {
      expect(decls(".chan-chat .dot")).toContainEqual({ prop, value });
    }
    // The button with the dot shows with no hover, like the count, and wins over the hover rule's 28 px.
    const dot = ".chan-row .chan-chat.has-dot";
    expect(decls(dot)).toContainEqual({ prop: "opacity", value: "1" });
    expect(decls(dot)).toContainEqual({ prop: "width", value: "auto" });
    expect(decls(dot)).toContainEqual({ prop: "gap", value: "4px" });
    expect(decls(dot)).toContainEqual({ prop: "padding", value: "0 4px 0 6px" });
    expect(at(dot)).toBeGreaterThan(at(".chan-row:hover .chan-chat"));
    expect(decls(".chan-row:has(.has-dot)")).toContainEqual({ prop: "padding-right", value: "6px" });
    // A muted room dims the dot (the rule comes after the dot's own).
    expect(decls(".chan-chat.muted .dot")).toContainEqual({ prop: "background", value: "var(--faint)" });
    expect(at(".chan-chat.muted .dot")).toBeGreaterThan(at(".chan-chat .dot"));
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

  it("the_person_menu_is_a_fixed_layer_below_the_strip_and_the_dialogs", () => {
    const decl = (selector: string, prop: string) =>
      parse(shellCss)
        .find((r) => r.selectors.includes(selector) && r.declarations.some((x) => x.prop === prop))
        ?.declarations.find((x) => x.prop === prop)?.value;
    // Fixed, so no scroll container clips it; its default top and its height keep it under the strip.
    expect(decl(".person-pop", "position")).toBe("fixed");
    expect(decl(".person-pop", "top")).toMatch(/var\(--titlebar-h\)/);
    expect(decl(".person-pop", "max-height")).toMatch(/var\(--titlebar-h\)/);
    expect(Number(decl(".person-pop", "z-index"))).toBeLessThan(Number(decl(".scrim", "z-index")));
    expect(Number(decl(".person-pop", "z-index"))).toBeLessThan(Number(decl(".titlebar", "z-index")));
    // My own "Silenciado para mim" mark and the moderation items: grey, and the danger red (never the gold).
    expect(decl(".icon-local", "color")).toBe("var(--faint)");
    expect(decl(".pm-check.danger", "color")).toBe("var(--danger)");
    // A box the server state locks (server mute while deafened) looks dimmed, in the tokens.
    expect(decl(".pm-check.danger:has(input:disabled)", "color")).toBe("var(--faint)");
  });

  it("own_marks_beside_names_are_grey_and_server_marks_red", () => {
    const decl = (selector: string, prop: string) =>
      parse(shellCss)
        .find((r) => r.selectors.includes(selector) && r.declarations.some((x) => x.prop === prop))
        ?.declarations.find((x) => x.prop === prop)?.value;
    // A server mark replaces the matching own mark: own grey (--muted), server --danger.
    for (const own of [".icon-off", ".person .icon-off .icon", ".perch-badge"]) {
      expect(decl(own, "color")).toBe("var(--muted)");
    }
    for (const server of [".icon-off.server", ".icon-off.server .icon", ".perch-badge.server"]) {
      expect(decl(server, "color")).toBe("var(--danger)");
    }
  });

  it("a_disabled_check_row_is_dimmed_in_the_tokens", () => {
    const decl = (selector: string, prop: string) =>
      parse(shellCss)
        .find((r) => r.selectors.includes(selector) && r.declarations.some((x) => x.prop === prop))
        ?.declarations.find((x) => x.prop === prop)?.value;
    // "Incluir áudio" while the server blocks the mic: it looks unavailable, not unchecked.
    expect(decl(".check-row:has(input:disabled)", "color")).toBe("var(--faint)");
    expect(decl(".check-row:has(input:disabled)", "cursor")).toBe("not-allowed");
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

describe("the test build's tag", () => {
  const rules = parse(shellCss);
  it("is_muted_text_that_leaves_the_strip_draggable", () => {
    // The strip is the drag region; a child without the attribute would block the drag where it sits.
    expect(ownDecl(rules, ".build-tag", "pointer-events")).toBe("none");
    expect(ownDecl(rules, ".build-tag", "color")).toBe("var(--muted)");
    expect(ownDecl(rules, ".build-tag", "font-size")).toMatch(/^var\(--t-/);
  });
});

/** The rules inside every `@media (max-width: <maxWidth>px) { ... }` block (default: the people column's breakpoint). */
function narrowRules(css: string, maxWidth = 1095): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  for (const m of text.matchAll(new RegExp(`@media \\(max-width: ${maxWidth}px\\) \\{`, "g"))) {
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

/** A declaration on a rule whose selector is exactly `sel` (the last one wins, as in the cascade). */
function ownDecl(rules: Rule[], sel: string, prop: string): string {
  let found: string | undefined;
  for (const r of rules) {
    if (r.selectors.length === 1 && r.selectors[0] === sel) {
      const v = r.declarations.find((d) => d.prop === prop)?.value;
      if (v !== undefined) found = v;
    }
  }
  if (found === undefined) throw new Error(`${sel} { ${prop} } not found`);
  return found;
}

/** A declaration on a rule whose selector list includes `sel` (the last one wins). */
function listedDecl(rules: Rule[], sel: string, prop: string): string {
  let found: string | undefined;
  for (const r of rules) {
    if (r.selectors.includes(sel)) {
      const v = r.declarations.find((d) => d.prop === prop)?.value;
      if (v !== undefined) found = v;
    }
  }
  if (found === undefined) throw new Error(`${sel} { ${prop} } not found`);
  return found;
}

const px = (v: string) => {
  const n = Number(v.replace(/px$/, ""));
  if (Number.isNaN(n)) throw new Error(`not a px length: ${v}`);
  return n;
};

/** The top and bottom of a `padding` shorthand (1 to 4 values). */
function padTopBottom(v: string): [number, number] {
  const parts = v.split(/\s+/).map(px);
  return [parts[0]!, parts[2] ?? parts[0]!];
}

/** `calc(var(--titlebar-h) ± Npx)`, the only calc the stage's top margin uses. */
function stripCalc(v: string, strip: number): number {
  const m = /^calc\(var\(--titlebar-h\) ([+-]) (\d+(?:\.\d+)?)px\)$/.exec(v);
  if (!m) throw new Error(`unexpected calc: ${v}`);
  return m[1] === "+" ? strip + Number(m[2]) : strip - Number(m[2]);
}

/**
 * The narrow overlay's top less the bottom of the X on the chat title row under my call's band (another room's chat
 * or a text channel while in a call), in px, all read from their own rules. Negative = the overlay covers the X.
 *
 * The X's bottom, from the window's top: the strip (the stage starts there: the shell's 10 px padding plus the
 * stage's `calc(var(--titlebar-h) - 10px)` top margin); the band's rendered height (border-box, so its min-height or
 * its padding plus its tallest item: the roost with its padding and a 34 px avatar, or a 40 px control); the band's
 * margin-bottom; the stage body's top padding with a chat; the title row's own top margin (it carries the class
 * `stage`, so `.stage, .page` gives it the strip's margin too); its top padding; and the X's height.
 */
function narrowClearance(css: string): number {
  const rules = parse(css);
  const own = (sel: string, prop: string) => ownDecl(rules, sel, prop);
  const strip = px(own(":root", "--titlebar-h"));

  const overlay = narrowRules(css);
  const col = ".shell > .people-col";
  const top = ownDecl(overlay, col, "top");
  // A plain sum of named parts: calc(var(--a) + var(--b) + ...), each part declared on the rule (or the strip).
  const terms = /^calc\((.*)\)$/.exec(top)?.[1]?.split(" + ") ?? [];
  expect(terms.length).toBeGreaterThan(1);
  const offset = terms.reduce((sum, term) => {
    const name = /^var\((--[\w-]+)\)$/.exec(term)?.[1];
    if (!name) throw new Error(`not a var(): ${term}`);
    return sum + (name === "--titlebar-h" ? strip : px(ownDecl(overlay, col, name)));
  }, 0);

  const [bandPadTop, bandPadBottom] = padTopBottom(own(".chat-band", "padding"));
  const [roostPadTop, roostPadBottom] = padTopBottom(own(".band-roost", "padding"));
  const roost = roostPadTop + px(own(".band-bird .avatar", "height")) + roostPadBottom;
  const control = Math.max(
    px(own(".band-cb", "height")),
    px(own(".call-chat", "height")),
    px(own(".people-toggle", "height")),
  );
  const band = Math.max(px(own(".chat-band", "min-height")), bandPadTop + Math.max(roost, control) + bandPadBottom);

  const xBottom =
    strip +
    band +
    px(own(".chat-band", "margin-bottom")) +
    padTopBottom(own(".stage-body.with-chat", "padding"))[0] +
    stripCalc(listedDecl(rules, ".stage", "margin-top"), strip) +
    padTopBottom(own(".chat-title", "padding"))[0] +
    px(own(".chat-title-x", "height"));
  return offset - xBottom;
}

describe("the narrow people column clears every header row", () => {
  it("starts_below_the_strip_the_band_its_margin_and_the_chat_title_row_with_its_X_with_a_gap", () => {
    // 32 + 63 + 10 + 0 + 22 + 2 + 40 = 169 (the re-shoot measured the X at 129-169 at 960x600).
    expect(narrowClearance(shellCss)).toBeGreaterThanOrEqual(4);
  });

  // Each row grows one contributing property by 10 px (the band's min-height by 20, past its 63 px content) and
  // leaves the overlay alone: the X must then come out covered, so no part of the sum is skipped.
  it.each([
    ["the strip", /(:root \{\s*--titlebar-h: )32px/, "$142px"],
    ["the band's min-height", /(\.chat-band \{[^}]*min-height: )60px/, "$180px"],
    ["the band's padding", /(\.chat-band \{[^}]*padding: )8px 8px 8px 16px/, "$113px 8px 13px 16px"],
    ["the roost's padding", /(\.band-roost \{[^}]*padding: )5px 14px 8px/, "$115px 14px 8px"],
    ["the band's avatar", /(\.band-bird \.avatar \{[^}]*height: )34px/, "$144px"],
    ["the band's margin", /(\.chat-band \{[^}]*margin-bottom: )10px/, "$120px"],
    ["the stage body's padding with a chat", /(\.stage-body\.with-chat \{\s*padding: )0/, "$110px 0 0"],
    ["the title row's stage margin", /(\.stage,\s*\.page \{\s*margin-top: calc\(var\(--titlebar-h\) )- 10px/, "$1+ 0px"],
    ["the title row's padding", /(\.chat-title \{[^}]*padding: )2px 8px 0 16px/, "$112px 8px 0 16px"],
    ["the X", /(\.chat-title-x \{[^}]*height: )40px/, "$150px"],
  ] as const)("fails_when_%s_grows_without_the_overlay_following", (_, pattern, replacement) => {
    const grown = shellCss.replace(pattern, replacement);
    expect(grown).not.toBe(shellCss);
    expect(narrowClearance(grown)).toBeLessThan(0);
  });
});

describe("the narrow people column leaves the call dock clear", () => {
  const rules = parse(shellCss);
  const narrow = narrowRules(shellCss);
  const decl = (rule: Rule | undefined, prop: string) => rule?.declarations.find((d) => d.prop === prop)?.value;
  const reservesDock = (r: Rule) => r.selectors.some((s) => /with-people/.test(s) && /\.dock$/.test(s));

  it("below_1096px_the_dock_reserves_the_column_and_centres_in_the_rest", () => {
    const dock = narrow.find((r) => r.selectors.includes(".shell.with-people .dock"));
    const col = narrow.find((r) => r.selectors.length === 1 && r.selectors[0] === ".shell > .people-col");
    const margin = decl(dock, "margin-right");
    expect(margin).toBeDefined();
    // The dock's margin box fits the stage, so its right edge is at most the stage's right edge less the margin.
    expect(decl(dock, "max-width")).toBe(`calc(100% - ${margin})`);
    // The stage ends at the shell's padding; the column ends `right` from the window and is `width` wide, so it
    // covers the stage's right `width + right - padding` px, at any window width below 1096 px.
    const shellPad = px(ownDecl(rules, ".shell", "padding"));
    const covered = px(ownDecl(rules, ".people-col", "width")) + px(decl(col, "right")!) - shellPad;
    expect(px(margin!) - covered).toBeGreaterThanOrEqual(8);
  });

  it("at_1096px_and_wider_the_dock_is_untouched", () => {
    expect(rules.filter(reservesDock)).toEqual(narrow.filter(reservesDock));
  });

  it("below_1000px_the_mic_and_audio_text_is_only_for_screen_readers", () => {
    const below1000 = narrowRules(shellCss, 1000);
    const label = below1000.find((r) => r.selectors.includes(".shell.with-people .dock .btn-label"));
    const srOnly = rules.find((r) => r.selectors.length === 1 && r.selectors[0] === ".sr-only");
    expect(srOnly).toBeDefined();
    expect(label?.declarations).toEqual(srOnly!.declarations);
    // The microphone's icon drops the margin that stood for the gap before its text.
    const icon = below1000.find((r) => r.selectors.includes(".shell.with-people .dock .dock-mic .icon"));
    expect(decl(icon, "margin-right")).toBe("0");
    // Nowhere else: the wide dock keeps its text.
    expect(rules.filter((r) => r.selectors.some((s) => s.endsWith(".btn-label")))).toEqual([label]);
  });
});

/** The right side of a `padding` shorthand (1 to 4 values). */
function padRight(v: string): number {
  const parts = v.split(/\s+/).map(px);
  return parts[1] ?? parts[0]!;
}

/**
 * With no chat on screen (`.people-under-head`), the narrow overlay's top less the stage head's bottom, in px, all read
 * from their own rules. Negative = the overlay covers the head (its people toggle and chat button).
 *
 * The head's bottom, from the window's top: the strip (the stage starts there, as in `narrowClearance`); the head's top
 * padding; its row, the taller of the title (`--d-sm` × its line-height) and the two 40 px buttons less their -6 px
 * top and bottom margins; its bottom padding.
 */
function underHeadClearance(css: string, tokens: string): number {
  const rules = parse(css);
  const own = (sel: string, prop: string) => ownDecl(rules, sel, prop);
  const strip = px(own(":root", "--titlebar-h"));

  const overlay = narrowRules(css);
  const col = ".shell.people-under-head > .people-col";
  const terms = /^calc\((.*)\)$/.exec(ownDecl(overlay, col, "top"))?.[1]?.split(" + ") ?? [];
  expect(terms.length).toBeGreaterThan(1);
  const offset = terms.reduce((sum, term) => {
    const name = /^var\((--[\w-]+)\)$/.exec(term)?.[1];
    if (!name) throw new Error(`not a var(): ${term}`);
    if (name === "--titlebar-h") return sum + strip;
    // Its own parts, or the shared ones of the plain overlay rule (the same element).
    const own = overlay.some((r) => r.selectors.length === 1 && r.selectors[0] === col && r.declarations.some((d) => d.prop === name));
    return sum + px(ownDecl(overlay, own ? col : ".shell > .people-col", name));
  }, 0);

  const [padTop, padBottom] = padTopBottom(own(".stage-head", "padding"));
  const titleSize = px(ownDecl(parse(tokens), ":root", "--d-sm"));
  const title = titleSize * Number(own(".stage-head h2", "line-height"));
  const button = (sel: string, marginSel: string) => {
    const [mTop, , mBottom] = own(marginSel, "margin").split(/\s+/).map(px);
    return px(own(sel, "height")) + mTop! + mBottom!;
  };
  const row = Math.max(
    title,
    button(".people-toggle", ".stage-head .people-toggle"),
    button(".call-chat", ".call-chat.corner"),
  );
  return offset - (strip + padTop + row + padBottom);
}

describe("the narrow people column under the stage head (user, 2026-11-13)", () => {
  const rules = parse(shellCss);
  const narrow = narrowRules(shellCss);

  it("starts_below_the_stage_head_with_a_gap", () => {
    // 32 + 8 + 28.8 + 12 = 80.8; the column at 89.
    expect(underHeadClearance(shellCss, tokensCss)).toBeGreaterThanOrEqual(8);
  });

  it("starts_higher_than_under_a_band_and_its_chat_title_row_and_hugs_the_head", () => {
    const strip = px(ownDecl(rules, ":root", "--titlebar-h"));
    const top = (sel: string) =>
      (/^calc\((.*)\)$/.exec(ownDecl(narrow, sel, "top"))?.[1]?.split(" + ") ?? []).reduce((sum, term) => {
        const name = /^var\((--[\w-]+)\)$/.exec(term)![1]!;
        if (name === "--titlebar-h") return sum + strip;
        const own = narrow.some(
          (r) => r.selectors.length === 1 && r.selectors[0] === sel && r.declarations.some((d) => d.prop === name),
        );
        return sum + px(ownDecl(narrow, own ? sel : ".shell > .people-col", name));
      }, 0);
    expect(top(".shell.people-under-head > .people-col")).toBeLessThan(top(".shell > .people-col"));
    // No big gap left over the head either: 8 px, give or take the title's rounding.
    expect(underHeadClearance(shellCss, tokensCss)).toBeLessThanOrEqual(12);
  });

  it.each([
    ["the head's padding", /(\.stage-head \{[^}]*padding: )8px 10px 12px/, "$118px 10px 12px"],
    ["the title's line-height", /(\.stage-head h2 \{[^}]*line-height: )1\.2/, "$11.7"],
  ] as const)("fails_when_%s_grows_without_the_overlay_following", (_, pattern, replacement) => {
    const grown = shellCss.replace(pattern, replacement);
    expect(grown).not.toBe(shellCss);
    expect(underHeadClearance(grown, tokensCss)).toBeLessThan(0);
  });

  it("below_1096px_under_the_head_the_stage_banners_leave_the_column_room_with_a_gap", () => {
    // The column now reaches the banners' row: their action buttons (Reiniciar, the update) sit at the right.
    const sel = ".shell.people-under-head .stage-banner";
    const margin = ownDecl(narrow, sel, "margin-right");
    // As for the call split: the banner sits in the stage body, inside its side padding.
    const covered =
      px(ownDecl(rules, ".people-col", "width")) +
      px(ownDecl(narrow, ".shell > .people-col", "right")) -
      px(ownDecl(rules, ".shell", "padding")) -
      padRight(ownDecl(rules, ".stage-body", "padding"));
    expect(px(margin) - covered).toBeGreaterThanOrEqual(8);
    // A centred banner keeps at most 560 px: in the narrower free part it would spill out on both sides (the visual
    // check put its button under the column and its left edge over the sidebar), so its width follows the margin.
    expect(ownDecl(rules, ".stage-banner", "width")).toBe("min(560px, 100%)");
    expect(ownDecl(narrow, sel, "width")).toBe(`min(560px, calc(100% - ${margin}))`);
    // With a chat the column keeps its 177 px top, above the banners' row: they keep their whole width.
    expect(narrow.filter((r) => r.selectors.some((s) => s.endsWith(".stage-banner")))).toHaveLength(1);
  });
});

// The bug left over from 0.2.2 (results, "Pending"): the share cards and the perch's right side were under the column.
describe("the narrow people column leaves the call area clear", () => {
  const rules = parse(shellCss);
  const narrow = narrowRules(shellCss);
  const reservesCall = (r: Rule) => r.selectors.some((s) => /^\.shell\.with-people \.call-(split|area)/.test(s));

  it("below_1096px_the_call_split_reserves_the_column_with_a_gap", () => {
    const margin = px(ownDecl(narrow, ".shell.with-people .call-split", "margin-right"));
    const col = ".shell > .people-col";
    // The split sits in the stage body, inside its side padding, so the column covers that much less of it.
    const covered =
      px(ownDecl(rules, ".people-col", "width")) +
      px(ownDecl(narrow, col, "right")) -
      px(ownDecl(rules, ".shell", "padding")) -
      padRight(ownDecl(rules, ".stage-body", "padding"));
    expect(margin - covered).toBeGreaterThanOrEqual(8);
  });

  it("below_1096px_the_share_cards_go_under_the_perch_in_a_wrapping_row", () => {
    const area = ".shell.with-people .call-area.railed";
    expect(ownDecl(narrow, area, "grid-template-columns")).toBe("minmax(0, 1fr)");
    // Two content-sized rows centred as one block: the cards stay just under the perch.
    expect(ownDecl(narrow, area, "grid-template-rows")).toBe("auto auto");
    expect(ownDecl(narrow, area, "align-content")).toBe("center");
    const grid = ".shell.with-people .call-area.railed .share-grid";
    expect(ownDecl(narrow, grid, "grid-area")).toBe("2 / 1");
    expect(ownDecl(narrow, grid, "position")).toBe("relative");
    const flow = ".shell.with-people .call-area.railed .share-flow";
    expect(ownDecl(narrow, flow, "flex-direction")).toBe("row");
    expect(ownDecl(narrow, flow, "flex-wrap")).toBe("wrap");
  });

  it("at_1096px_and_wider_the_call_area_is_untouched", () => {
    expect(rules.filter(reservesCall)).toEqual(narrow.filter(reservesCall));
  });
});
