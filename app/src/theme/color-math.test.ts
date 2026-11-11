import { describe, expect, it } from "vitest";
import { contrast, oklabDistance, oklch } from "./color-math";

describe("contrast", () => {
  it("is 21 for white on black, in either order", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
  });
});

describe("oklabDistance", () => {
  it("measures speak against danger, times 100", () => {
    expect(Math.abs(oklabDistance("#4fe08a", "#f0495c") - 38.3)).toBeLessThanOrEqual(0.1);
  });
});

describe("oklch", () => {
  it("gives the hue of the gold accent in degrees", () => {
    expect(Math.abs(oklch("#f2d58a").h - 89.1)).toBeLessThanOrEqual(0.5);
  });
});
