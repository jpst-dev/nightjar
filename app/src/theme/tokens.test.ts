import { describe, expect, it } from "vitest";
import { contrast, oklabDistance } from "./color-math";
import tokensCss from "./tokens.css?raw";

const tokens = new Map(
  [...tokensCss.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]),
);
const color = (name: string): string => {
  const value = tokens.get(name);
  if (!value) throw new Error(`token ${name} not found in tokens.css`);
  return value;
};

// Spec "Visual identity (plan 3d)", color table.
const SPEC_COLORS: [string, string][] = [
  ["--bg", "#0b0d18"],
  ["--panel", "#121526"],
  ["--raised", "#1a1e33"],
  ["--hover", "#242944"],
  ["--line", "#2e3454"],
  ["--text", "#f1ecdf"],
  ["--muted", "#adb0c6"],
  ["--faint", "#8a8eab"],
  ["--accent", "#f2d58a"],
  ["--accent-ink", "#2a1f04"],
  ["--speak", "#4fe08a"],
  ["--ok", "var(--speak)"],
  ["--live", "#ff8a3d"],
  ["--danger", "#f0495c"],
  ["--danger-ink", "#2a050b"],
  [
    "--sky",
    "radial-gradient(110% 50% at 50% 116%, #3d2c5399 0%, transparent 70%), linear-gradient(180deg, #080a13 0%, #0b0d18 46%, #13142c 100%)",
  ],
  ["--star", "#f1ecdf99"],
  ["--branch", "#353c64"],
];

// Spec "Plan 4 (chat)", "Look of the messages": the approved sketch's chat colors.
const CHAT_COLORS: [string, string][] = [
  ["--chat-link", "#7eb0ff"],
  ["--chat-row-hover", "color-mix(in srgb, var(--hover) 60%, transparent)"],
  ["--chat-mention-row", "color-mix(in srgb, var(--accent) 8%, transparent)"],
  ["--chat-mention-me", "color-mix(in srgb, var(--accent) 24%, transparent)"],
  ["--chat-mention", "color-mix(in srgb, var(--chat-link) 20%, transparent)"],
  ["--chat-viewer-scrim", "color-mix(in srgb, var(--screen) 94%, transparent)"],
];

const TYPE_SCALE: [string, string][] = [
  ["--t-xs", "12px"],
  ["--t-sm", "13px"],
  ["--t-md", "14px"],
  ["--t-lg", "16px"],
  ["--t-xl", "20px"],
  ["--t-2xl", "28px"],
  ["--d-sm", "24px"],
  ["--d-md", "36px"],
  ["--d-lg", "40px"],
  ["--font-title", '"Bricolage Grotesque", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif'],
];

describe("tokens.css", () => {
  it.each(SPEC_COLORS)("%s matches the spec's table", (name, value) => {
    expect(tokens.get(name)).toBe(value);
  });

  it.each(CHAT_COLORS)("%s is the chat sketch's value", (name, value) => {
    expect(tokens.get(name)).toBe(value);
  });

  it.each(TYPE_SCALE)("%s is the planned value", (name, value) => {
    expect(tokens.get(name)).toBe(value);
  });

  it("declares a dark color scheme on the root", () => {
    expect(tokensCss).toMatch(/:root\s*\{[^}]*color-scheme:\s*dark\s*;/);
  });

  const textOnSurfaces = ["--text", "--muted", "--faint"].flatMap((fg) =>
    ["--bg", "--panel", "--raised"].map((bg): [string, string, number] => [fg, bg, 4.5]),
  );
  const contrastRows: [string, string, number][] = [
    ...textOnSurfaces,
    ["--accent-ink", "--accent", 4.5],
    ["--danger", "--raised", 4.5],
    ["--danger-ink", "--danger", 4.5],
    ["--speak", "--bg", 3],
    ["--live", "--panel", 3],
    ["--accent", "--bg", 3],
  ];

  it.each(contrastRows)("%s on %s reaches %d:1", (fg, bg, min) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(min);
  });

  it.each([
    ["--speak", "--accent"],
    ["--speak", "--danger"],
    ["--live", "--danger"],
    ["--accent", "--live"],
  ])("%s and %s stay apart", (a, b) => {
    expect(oklabDistance(color(a), color(b))).toBeGreaterThanOrEqual(14.8);
  });
});
