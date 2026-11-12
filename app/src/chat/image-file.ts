/** Same cap as the backend's `uploads.max_bytes` in the example config (25 MiB). */
export const MAX_IMAGE_BYTES = 26214400;

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

/** Pre-upload check: the server's early 413/415 can reach the client as a connection reset on Windows. */
export function checkImageFile(f: { type: string; size: number }): "type" | "size" | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(f.type)) return "type";
  if (f.size > MAX_IMAGE_BYTES) return "size";
  return null;
}

export type ImageType = (typeof IMAGE_TYPES)[number];

const startsWith = (b: Uint8Array, at: number, sig: readonly number[] | string) =>
  [...sig].every((s, i) => b[at + i] === (typeof s === "string" ? s.charCodeAt(0) : s));

/**
 * The type the first bytes say, with the backend's signatures (`sniff` in `backend/src/uploads.rs`); null for
 * anything else or fewer than 12 bytes. `File.type` comes from the extension: a BMP named .png passes it.
 */
export async function sniffImageType(b: Blob): Promise<ImageType | null> {
  const head = new Uint8Array(await b.slice(0, 12).arrayBuffer());
  if (head.length < 12) return null;
  if (startsWith(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(head, 0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(head, 0, "GIF87a") || startsWith(head, 0, "GIF89a")) return "image/gif";
  if (startsWith(head, 0, "RIFF") && startsWith(head, 8, "WEBP")) return "image/webp";
  return null;
}

/** Same as the backend's `MAX_PIXELS`: more than this (width x height) is refused before any decode. */
export const MAX_IMAGE_PIXELS = 50_000_000;
/** The dimensions must be found within this many bytes from the file's start (the backend's `HEADER_LIMIT`). */
export const HEADER_LIMIT = 1048576;

export type ImageSize = { width: number; height: number };

/** Ends a parse early: `"more"` when the bytes so far end first, null when it cannot be read. */
class Stop {
  constructor(readonly result: "more" | null) {}
}

/** Bytes `..end` are there; else stops: invalid past `HEADER_LIMIT`, "more" past the bytes so far. */
function need(b: Uint8Array, end: number): void {
  if (end > HEADER_LIMIT) throw new Stop(null);
  if (end > b.length) throw new Stop("more");
}

const u16le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u24le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const u32le = (b: Uint8Array, at: number) => (u24le(b, at) | (b[at + 3]! << 24)) >>> 0;
const u32be = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | u16be(b, at + 2)) >>> 0;

/** The IHDR chunk, which must come first. */
function pngSize(b: Uint8Array): [number, number] {
  need(b, 24);
  if (!startsWith(b, 12, "IHDR")) throw new Stop(null);
  return [u32be(b, 16), u32be(b, 20)];
}

/** The logical screen, grown to the first frame (as Chromium does). */
function gifSize(b: Uint8Array): [number, number] {
  need(b, 13);
  const [screenW, screenH] = [u16le(b, 6), u16le(b, 8)];
  let pos = 13;
  if (b[10]! & 0x80) pos += 3 << ((b[10]! & 7) + 1);
  for (;;) {
    need(b, pos + 1);
    if (b[pos] === 0x2c) {
      need(b, pos + 9);
      const [left, top, w, h] = [u16le(b, pos + 1), u16le(b, pos + 3), u16le(b, pos + 5), u16le(b, pos + 7)];
      return [Math.max(screenW, left + w), Math.max(screenH, top + h)];
    }
    if (b[pos] !== 0x21) throw new Stop(null);
    // Label, then sub-blocks up to an empty one.
    pos += 2;
    for (;;) {
      need(b, pos + 1);
      const n = b[pos]!;
      pos += 1 + n;
      if (n === 0) break;
    }
  }
}

/** The first chunk: `VP8 ` (lossy), `VP8L` (lossless) or `VP8X` (extended canvas). */
function webpSize(b: Uint8Array): [number, number] {
  need(b, 16);
  if (startsWith(b, 12, "VP8 ")) {
    need(b, 30);
    if (!startsWith(b, 23, [0x9d, 0x01, 0x2a])) throw new Stop(null);
    return [u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff];
  }
  if (startsWith(b, 12, "VP8L")) {
    need(b, 25);
    if (b[20] !== 0x2f) throw new Stop(null);
    const bits = u32le(b, 21);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (startsWith(b, 12, "VP8X")) {
    need(b, 30);
    return [u24le(b, 24) + 1, u24le(b, 27) + 1];
  }
  throw new Stop(null);
}

/** The first SOF segment, following each segment's length from after the SOI. */
function jpegSize(b: Uint8Array): [number, number] {
  let pos = 2;
  for (;;) {
    need(b, pos + 1);
    if (b[pos] !== 0xff) throw new Stop(null);
    // Any number of fill bytes before the marker byte.
    do {
      pos += 1;
      need(b, pos + 1);
    } while (b[pos] === 0xff);
    const marker = b[pos]!;
    pos += 1;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9 || marker === 0xda) throw new Stop(null);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      // Length, precision, height, width.
      need(b, pos + 7);
      return [u16be(b, pos + 5), u16be(b, pos + 3)];
    }
    need(b, pos + 2);
    const len = u16be(b, pos);
    if (len < 2) throw new Stop(null);
    pos += len;
  }
}

const SIZE_OF: Record<ImageType, (b: Uint8Array) => [number, number]> = {
  "image/png": pngSize,
  "image/gif": gifSize,
  "image/webp": webpSize,
  "image/jpeg": jpegSize,
};

/**
 * The dimensions in a file's first bytes (at most `HEADER_LIMIT` count), read without decoding; the same rules as
 * `image_dimensions` in `backend/src/uploads.rs`. "more" when the bytes end first, null when the header cannot be
 * read (malformed, a width or height of 0, or nothing within `HEADER_LIMIT`).
 */
export function parseImageSize(b: Uint8Array, type: ImageType): ImageSize | "more" | null {
  try {
    const [width, height] = SIZE_OF[type](b);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch (e) {
    if (e instanceof Stop) return e.result;
    throw e;
  }
}

/** The dimensions from the file's first `HEADER_LIMIT` bytes (one read); null when they cannot be found there. */
export async function readImageSize(b: Blob, type: ImageType): Promise<ImageSize | null> {
  const size = parseImageSize(new Uint8Array(await b.slice(0, HEADER_LIMIT).arrayBuffer()), type);
  return size === "more" ? null : size;
}

type Decoded = { width: number; height: number; close(): void };

/**
 * The size the image appears at: the default decode honours the EXIF orientation, so a JPEG stored
 * 400 x 200 with orientation 6 measures 200 x 400. Rejects when the file cannot be decoded.
 */
export async function measureImage(
  f: Blob,
  decode: (b: Blob) => Promise<Decoded> = (b) => createImageBitmap(b, { imageOrientation: "from-image" }),
): Promise<{ width: number; height: number }> {
  const bitmap = await decode(f);
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

/** Scales down to fit the box, keeping the ratio; never up; integers, at least 1 px on each side. */
export function fitBox(w: number, h: number, maxW: number, maxH: number): { width: number; height: number } {
  const scale = Math.min(1, maxW / w, maxH / h);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}
