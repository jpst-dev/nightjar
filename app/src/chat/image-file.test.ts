import { describe, expect, it, vi } from "vitest";
import {
  HEADER_LIMIT,
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PIXELS,
  checkImageFile,
  fitBox,
  measureImage,
  parseImageSize,
  readImageSize,
  sniffImageType,
} from "./image-file";

/** The parts (bytes, or ASCII text) in a row. */
const cat = (...parts: (Uint8Array | number[] | string)[]): Uint8Array<ArrayBuffer> => {
  const arrays = parts.map((p) =>
    typeof p === "string" ? Uint8Array.from([...p].map((c) => c.charCodeAt(0))) : Uint8Array.from(p),
  );
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
};
const u16le = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const u16be = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u32be = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u32le = (n: number) => [...u32be(n)].reverse();
const u24le = (n: number) => u32le(n).slice(0, 3);

const pngHead = (w: number, h: number) =>
  cat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], "IHDR", u32be(w), u32be(h), [8, 6, 0, 0, 0]);

/** A GIF with a 24-byte global colour table, a graphic control extension and a two-sub-block comment first. */
const gifHead = (screen: [number, number], frame: [number, number, number, number]) =>
  cat(
    "GIF89a",
    u16le(screen[0]),
    u16le(screen[1]),
    [0x80 | 2, 0, 0],
    new Array(24).fill(7),
    [0x21, 0xf9, 4, 0, 0, 0, 0, 0],
    [0x21, 0xfe, 3, 0x61, 0x62, 0x63, 1, 0x64, 0],
    [0x2c],
    ...frame.map(u16le),
    [0, 2, 2, 0x44, 0x01, 0, 0x3b],
  );

const webpHead = (fourcc: string, payload: number[]) =>
  cat("RIFF", u32le(100), "WEBP", fourcc, u32le(payload.length), payload);

/** A marker segment: `FF marker`, the length (payload + 2), then the payload. */
const segment = (marker: number, payloadLen: number) => {
  const s = new Uint8Array(payloadLen + 4);
  s.set([0xff, marker, ...u16be(payloadLen + 2)]);
  for (let i = 0; i < payloadLen; i++) s[4 + i] = i % 251;
  return s;
};
const sof = (marker: number, w: number, h: number) => [0xff, marker, 0, 11, 8, ...u16be(h), ...u16be(w), 1, 1, 0x11, 0];
/** SOI, the parts in a row, then the start of the scan. */
const jpeg = (...parts: (Uint8Array | number[])[]) =>
  cat([0xff, 0xd8], ...parts, [0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);

const overLimit = (s: ReturnType<typeof parseImageSize>) =>
  typeof s === "object" && s !== null && s.width * s.height > MAX_IMAGE_PIXELS;

describe("parseImageSize", () => {
  it("limits_are_50_megapixels_within_the_first_mib", () => {
    expect(MAX_IMAGE_PIXELS).toBe(50_000_000);
    expect(HEADER_LIMIT).toBe(1048576);
  });

  it("png_size_from_ihdr", () => {
    expect(parseImageSize(pngHead(7071, 7071), "image/png")).toEqual({ width: 7071, height: 7071 });
    expect(overLimit(parseImageSize(pngHead(7071, 7071), "image/png"))).toBe(false);
    expect(parseImageSize(pngHead(7072, 7072), "image/png")).toEqual({ width: 7072, height: 7072 });
    expect(overLimit(parseImageSize(pngHead(7072, 7072), "image/png"))).toBe(true);
    const noIhdr = pngHead(10, 10);
    noIhdr.set(cat("IDAT"), 12);
    expect(parseImageSize(noIhdr, "image/png")).toBeNull();
    expect(parseImageSize(pngHead(0, 10), "image/png")).toBeNull();
    expect(parseImageSize(pngHead(10, 10).slice(0, 23), "image/png")).toBe("more");
    // u32 values above 2^31 stay positive.
    expect(parseImageSize(pngHead(0x80000000, 1), "image/png")).toEqual({ width: 0x80000000, height: 1 });
  });

  it("gif_size_grows_to_the_first_frame", () => {
    expect(parseImageSize(gifHead([300, 200], [5, 5, 20, 20]), "image/gif")).toEqual({ width: 300, height: 200 });
    const huge = parseImageSize(gifHead([10, 10], [0, 0, 8000, 8000]), "image/gif");
    expect(huge).toEqual({ width: 8000, height: 8000 });
    expect(overLimit(huge)).toBe(true);
    expect(parseImageSize(gifHead([100, 100], [90, 0, 20, 30]), "image/gif")).toEqual({ width: 110, height: 100 });
    const full = gifHead([10, 10], [0, 0, 20, 20]);
    const descriptorEnd = full.length - 7;
    for (const cut of [12, 20, 40, 50, descriptorEnd - 1]) {
      expect(parseImageSize(full.slice(0, cut), "image/gif")).toBe("more");
    }
    expect(parseImageSize(full.slice(0, descriptorEnd), "image/gif")).toEqual({ width: 20, height: 20 });
    // A trailer, or any other byte, before the first descriptor.
    expect(parseImageSize(cat("GIF89a", [10, 0, 10, 0, 0, 0, 0, 0x3b]), "image/gif")).toBeNull();
    expect(parseImageSize(cat("GIF89a", [10, 0, 10, 0, 0, 0, 0, 0x00]), "image/gif")).toBeNull();
  });

  it("webp_vp8_size", () => {
    // The top two bits are the scale: not part of the size.
    const p = [0x50, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...u16le(640 | 0xc000), ...u16le(480 | 0x4000)];
    expect(parseImageSize(webpHead("VP8 ", p), "image/webp")).toEqual({ width: 640, height: 480 });
    p[3] = 0x9e;
    expect(parseImageSize(webpHead("VP8 ", p), "image/webp")).toBeNull();
  });

  it("webp_vp8l_size", () => {
    const bits = (1920 - 1) | ((1080 - 1) << 14) | (1 << 28);
    const p = [0x2f, ...u32le(bits)];
    expect(parseImageSize(webpHead("VP8L", p), "image/webp")).toEqual({ width: 1920, height: 1080 });
    p[0] = 0x2e;
    expect(parseImageSize(webpHead("VP8L", p), "image/webp")).toBeNull();
  });

  it("webp_vp8x_size", () => {
    const p = [0x10, 0, 0, 0, ...u24le(9999 - 1), ...u24le(6000 - 1)];
    const size = parseImageSize(webpHead("VP8X", p), "image/webp");
    expect(size).toEqual({ width: 9999, height: 6000 });
    expect(overLimit(size)).toBe(true);
    expect(parseImageSize(webpHead("ALPH", p), "image/webp")).toBeNull();
    expect(parseImageSize(webpHead("VP8X", p).slice(0, 29), "image/webp")).toBe("more");
  });

  it("jpeg_baseline_size", () => {
    expect(parseImageSize(jpeg(segment(0xe0, 14), sof(0xc0, 640, 480)), "image/jpeg")).toEqual({
      width: 640,
      height: 480,
    });
  });

  it("jpeg_progressive_size", () => {
    expect(parseImageSize(jpeg(segment(0xe1, 2000), segment(0xdb, 65), sof(0xc2, 4000, 3000)), "image/jpeg")).toEqual(
      { width: 4000, height: 3000 },
    );
  });

  it("jpeg_every_sof_variant_and_not_dht_jpg_dac", () => {
    for (let marker = 0xc0; marker <= 0xcf; marker++) {
      if ([0xc4, 0xc8, 0xcc].includes(marker)) {
        // Skipped as a plain segment: the SOF0 after it gives the size.
        expect(parseImageSize(jpeg(segment(marker, 20), sof(0xc0, 1, 2)), "image/jpeg"), `${marker}`).toEqual({
          width: 1,
          height: 2,
        });
      } else {
        expect(parseImageSize(jpeg(sof(marker, 300, 200), sof(0xc0, 1, 2)), "image/jpeg"), `${marker}`).toEqual({
          width: 300,
          height: 200,
        });
      }
    }
  });

  it("jpeg_after_300_kb_of_metadata_and_fill_bytes", () => {
    const parts = [0, 1, 2, 3, 4].map((i) => segment(i % 2 === 0 ? 0xe1 : 0xe2, 60_000));
    // The largest a segment can be; then fill bytes before the SOF0's FF C0.
    const j = jpeg(...parts, segment(0xe1, 65_533), [0xff, 0xff, 0xff], sof(0xc0, 7071, 7071).slice(1));
    expect(j.length).toBeGreaterThan(300_000);
    expect(parseImageSize(j, "image/jpeg")).toEqual({ width: 7071, height: 7071 });
    // Standalone markers (TEM, RST, SOI) are stepped over.
    expect(
      parseImageSize(jpeg([0xff, 0x01, 0xff, 0xd0, 0xff, 0xd7, 0xff, 0xd8], sof(0xc0, 5, 6)), "image/jpeg"),
    ).toEqual({ width: 5, height: 6 });
  });

  it("jpeg_sof_past_the_header_limit_is_invalid", () => {
    const j = jpeg(...Array.from({ length: 17 }, () => segment(0xe1, 65_000)), sof(0xc0, 10, 10));
    expect(j.length).toBeGreaterThan(HEADER_LIMIT);
    expect(parseImageSize(j, "image/jpeg")).toBeNull();
    expect(parseImageSize(j.slice(0, HEADER_LIMIT), "image/jpeg")).toBeNull();
  });

  it("jpeg_sof_read_ending_exactly_at_the_header_limit", () => {
    // SOI, 15 full APP1 segments and one of 65510 bytes: the SOF0 marker starts at byte 1048567, so its width (the
    // last byte read) ends exactly at 1048576.
    const withLast = (lastPayload: number) =>
      jpeg(...Array.from({ length: 15 }, () => segment(0xe1, 65_533)), segment(0xe2, lastPayload), sof(0xc0, 640, 480));
    const atLimit = withLast(65_506);
    expect([...atLimit.slice(HEADER_LIMIT - 9, HEADER_LIMIT - 7)]).toEqual([0xff, 0xc0]);
    expect(parseImageSize(atLimit, "image/jpeg")).toEqual({ width: 640, height: 480 });
    expect(parseImageSize(atLimit.slice(0, HEADER_LIMIT), "image/jpeg")).toEqual({ width: 640, height: 480 });
    // One more payload byte: the width ends at 1048577, past the limit.
    const past = withLast(65_507);
    expect([...past.slice(HEADER_LIMIT - 8, HEADER_LIMIT - 6)]).toEqual([0xff, 0xc0]);
    expect(parseImageSize(past, "image/jpeg")).toBeNull();
    expect(parseImageSize(past.slice(0, HEADER_LIMIT), "image/jpeg")).toBeNull();
  });

  it("jpeg_truncated_needs_more", () => {
    const j = jpeg(segment(0xe1, 5000), sof(0xc0, 640, 480));
    // The SOF0 starts at 5006; its width ends at 5015.
    for (const cut of [2, 3, 4, 5, 3000, 5006, 5007, 5010, 5014]) {
      expect(parseImageSize(j.slice(0, cut), "image/jpeg"), `${cut}`).toBe("more");
    }
    expect(parseImageSize(j.slice(0, 5015), "image/jpeg")).toEqual({ width: 640, height: 480 });
  });

  it("jpeg_malformed_is_invalid", () => {
    // SOS or EOI before any SOF.
    expect(parseImageSize(jpeg(segment(0xe0, 14)), "image/jpeg")).toBeNull();
    expect(parseImageSize(jpeg([0xff, 0xd9], sof(0xc0, 1, 1)), "image/jpeg")).toBeNull();
    // A width or height of 0.
    expect(parseImageSize(jpeg(sof(0xc0, 0, 480)), "image/jpeg")).toBeNull();
    expect(parseImageSize(jpeg(sof(0xc2, 640, 0)), "image/jpeg")).toBeNull();
    // A length under 2.
    expect(parseImageSize(jpeg([0xff, 0xe1, 0, 1], sof(0xc0, 1, 1)), "image/jpeg")).toBeNull();
    // Not a marker where one should start.
    expect(parseImageSize(jpeg(segment(0xe0, 14), [0x00], sof(0xc0, 1, 1)), "image/jpeg")).toBeNull();
  });
});

describe("readImageSize", () => {
  it("read_size_from_the_blob", async () => {
    const j = jpeg(segment(0xe1, 5000), sof(0xc0, 640, 480));
    expect(await readImageSize(new Blob([j]), "image/jpeg")).toEqual({ width: 640, height: 480 });
    // A truncated file, with the whole blob read: not found.
    expect(await readImageSize(new Blob([j.slice(0, 5010)]), "image/jpeg")).toBeNull();
    expect(await readImageSize(new Blob([pngHead(10, 10)]), "image/gif")).toBeNull();
  });

  it("read_size_reads_only_the_first_mib_once", async () => {
    const j = jpeg(...Array.from({ length: 17 }, () => segment(0xe1, 65_000)), sof(0xc0, 10, 10));
    const blob = new Blob([j]);
    const slice = vi.spyOn(blob, "slice");
    expect(await readImageSize(blob, "image/jpeg")).toBeNull();
    expect(slice.mock.calls).toEqual([[0, HEADER_LIMIT]]);
  });
});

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
