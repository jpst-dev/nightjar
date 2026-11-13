import { describe, expect, it } from "vitest";
import { clampCrop, coverScale, cropKey, panBy, sourceRect, zoomTo, MAX_ZOOM } from "./crop";

const MASK = 256;

describe("crop math", () => {
  it("cover scale fills the mask", () => {
    expect(coverScale(800, 400, MASK)).toBeCloseTo(0.64);
    expect(coverScale(400, 800, MASK)).toBeCloseTo(0.64);
  });

  it("clamp keeps the image covering the mask", () => {
    // 800x400 at zoom 1 is 512x256 on screen: it can move 128 px each way sideways, not at all vertically.
    expect(clampCrop({ zoom: 1, x: 500, y: 90 }, 800, 400, MASK)).toEqual({ zoom: 1, x: 128, y: 0 });
    expect(clampCrop({ zoom: 1, x: -500, y: 0 }, 800, 400, MASK).x).toBe(-128);
    expect(clampCrop({ zoom: 0.5, x: 0, y: 0 }, 800, 400, MASK).zoom).toBe(1);
    expect(clampCrop({ zoom: 9, x: 0, y: 0 }, 800, 400, MASK).zoom).toBe(MAX_ZOOM);
    expect(MAX_ZOOM).toBe(4);
  });

  it("pan moves by the delta and clamps", () => {
    expect(panBy({ zoom: 2, x: 0, y: 0 }, 10, -5, 800, 400, MASK)).toEqual({ zoom: 2, x: 10, y: -5 });
    expect(panBy({ zoom: 1, x: 120, y: 0 }, 50, 0, 800, 400, MASK).x).toBe(128);
  });

  it("zoom keeps the centre point", () => {
    expect(zoomTo({ zoom: 1, x: 10, y: 0 }, 2, 800, 400, MASK)).toEqual({ zoom: 2, x: 20, y: 0 });
  });

  it("source rect of a centred square image is the whole image", () => {
    expect(sourceRect({ zoom: 1, x: 0, y: 0 }, 512, 512, MASK)).toEqual({ sx: 0, sy: 0, sw: 512, sh: 512 });
  });

  it("source rect of a portrait at zoom 2 is the middle half", () => {
    const r = sourceRect({ zoom: 2, x: 0, y: 0 }, 400, 800, MASK);
    expect(r.sw).toBeCloseTo(200);
    expect(r.sx).toBeCloseTo(100);
    expect(r.sh).toBeCloseTo(200);
    expect(r.sy).toBeCloseTo(300);
  });
});

describe("cropKey", () => {
  const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) =>
    cropKey({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...mods });

  it("arrows_pan_the_way_they_point", () => {
    expect(key("ArrowLeft")).toEqual({ pan: [-8, 0] });
    expect(key("ArrowRight")).toEqual({ pan: [8, 0] });
    expect(key("ArrowUp")).toEqual({ pan: [0, -8] });
    expect(key("ArrowDown")).toEqual({ pan: [0, 8] });
  });

  it("plus_and_minus_zoom", () => {
    expect(key("+")).toEqual({ zoom: 1 });
    expect(key("=")).toEqual({ zoom: 1 });
    expect(key("-")).toEqual({ zoom: -1 });
    expect(key("_")).toEqual({ zoom: -1 });
  });

  it("modified_keys_are_left_alone", () => {
    for (const k of ["+", "=", "-", "_", "ArrowLeft"]) {
      expect(key(k, { ctrlKey: true })).toBeNull();
      expect(key(k, { metaKey: true })).toBeNull();
      expect(key(k, { altKey: true })).toBeNull();
    }
  });

  it("other_keys_are_left_alone", () => {
    expect(key("a")).toBeNull();
    expect(key("Enter")).toBeNull();
  });
});
