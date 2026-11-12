import { describe, expect, it, vi } from "vitest";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, checkImageFile, fitBox, measureImage, sniffImageType } from "./image-file";

describe("checkImageFile", () => {
  it("check_image_file_by_type_and_size", () => {
    expect(MAX_IMAGE_BYTES).toBe(26214400);
    expect([...IMAGE_TYPES]).toEqual(["image/png", "image/jpeg", "image/gif", "image/webp"]);
    expect(checkImageFile({ type: "image/png", size: MAX_IMAGE_BYTES })).toBeNull();
    expect(checkImageFile({ type: "image/webp", size: 1 })).toBeNull();
    expect(checkImageFile({ type: "image/png", size: MAX_IMAGE_BYTES + 1 })).toBe("size");
    expect(checkImageFile({ type: "image/svg+xml", size: 10 })).toBe("type");
    expect(checkImageFile({ type: "", size: 10 })).toBe("type");
    // type wins when both are wrong
    expect(checkImageFile({ type: "text/plain", size: MAX_IMAGE_BYTES + 1 })).toBe("type");
  });
});

describe("sniffImageType", () => {
  /** The parts (bytes, or ASCII text) in a row, padded with zeros to 12 bytes (as the backend's tests pad). */
  const bytes = (parts: (number[] | string)[], type = "") => {
    const h = parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p));
    const out = new Uint8Array(Math.max(12, h.length));
    out.set(h);
    return new Blob([out], { type });
  };

  it("sniff_matches_the_backends_signatures", async () => {
    expect(await sniffImageType(bytes([[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [1, 2, 3, 4, 5, 6]]))).toBe(
      "image/png",
    );
    expect(await sniffImageType(bytes([[0xff, 0xd8, 0xff]]))).toBe("image/jpeg");
    expect(await sniffImageType(bytes(["GIF87a"]))).toBe("image/gif");
    expect(await sniffImageType(bytes(["GIF89a"]))).toBe("image/gif");
    expect(await sniffImageType(bytes(["RIFF", [1, 2, 3, 4], "WEBP"]))).toBe("image/webp");
  });

  it("sniff_refuses_other_bytes_whatever_the_type_says", async () => {
    // A BMP or a PDF named .png, a WAV (RIFF but not WEBP), an AVIF named .jpg.
    expect(await sniffImageType(bytes(["BM"], "image/png"))).toBeNull();
    expect(await sniffImageType(bytes(["%PDF-1.7"], "image/png"))).toBeNull();
    expect(await sniffImageType(bytes(["RIFF", [1, 2, 3, 4], "WAVE"], "image/webp"))).toBeNull();
    expect(await sniffImageType(bytes([[0, 0, 0, 0x1c], "ftypavif"], "image/jpeg"))).toBeNull();
    // A PNG signature off by one byte.
    expect(await sniffImageType(bytes([[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0b]]))).toBeNull();
  });

  it("sniff_needs_twelve_bytes", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0]);
    expect(png.length).toBe(11);
    expect(await sniffImageType(new Blob([png]))).toBeNull();
    expect(await sniffImageType(new Blob([]))).toBeNull();
    expect(await sniffImageType(new Blob([png, new Uint8Array([0])]))).toBe("image/png");
  });
});

describe("fitBox", () => {
  it("fit_box_scales_down_never_up", () => {
    expect(fitBox(1920, 1080, 400, 300)).toEqual({ width: 400, height: 225 });
    expect(fitBox(200, 100, 400, 300)).toEqual({ width: 200, height: 100 });
  });

  it("fit_box_keeps_extreme_ratios_visible", () => {
    const wide = fitBox(16000, 40, 400, 300);
    expect(wide.width).toBe(400);
    expect(wide.height).toBeGreaterThanOrEqual(1);
    const tall = fitBox(1, 5000, 400, 300);
    expect(tall.height).toBe(300);
    expect(tall.width).toBeGreaterThanOrEqual(1);
    for (const b of [wide, tall, fitBox(1921, 1081, 400, 300)]) {
      expect(Number.isInteger(b.width)).toBe(true);
      expect(Number.isInteger(b.height)).toBe(true);
    }
  });
});

describe("measureImage", () => {
  const blob = new Blob(["x"], { type: "image/png" });

  it("measure_closes_the_bitmap", async () => {
    const close = vi.fn();
    const decode = vi.fn(async () => ({ width: 30, height: 20, close }));
    await expect(measureImage(blob, decode)).resolves.toEqual({ width: 30, height: 20 });
    expect(close).toHaveBeenCalledOnce();
  });

  it("measure_rejects_undecodable", async () => {
    const decode = vi.fn(async () => {
      throw new Error("bad");
    });
    await expect(measureImage(blob, decode)).rejects.toThrow("bad");
  });

  it("measure_applies_the_exif_orientation", async () => {
    const calls: unknown[][] = [];
    const original = globalThis.createImageBitmap;
    globalThis.createImageBitmap = (async (...args: unknown[]) => {
      calls.push(args);
      return { width: 200, height: 400, close() {} };
    }) as unknown as typeof createImageBitmap;
    try {
      await expect(measureImage(blob)).resolves.toEqual({ width: 200, height: 400 });
    } finally {
      globalThis.createImageBitmap = original;
    }
    expect(calls).toEqual([[blob, { imageOrientation: "from-image" }]]);
    // a decode that reports the rotated size (stored 400 x 200, orientation 6) is passed through
    const rotated = async () => ({ width: 200, height: 400, close() {} });
    await expect(measureImage(blob, rotated)).resolves.toEqual({ width: 200, height: 400 });
  });
});
