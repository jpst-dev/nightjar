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
