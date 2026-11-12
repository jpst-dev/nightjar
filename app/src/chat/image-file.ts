/** Same cap as the backend's `uploads.max_bytes` in the example config (25 MiB). */
export const MAX_IMAGE_BYTES = 26214400;

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

/** Pre-upload check: the server's early 413/415 can reach the client as a connection reset on Windows. */
export function checkImageFile(f: { type: string; size: number }): "type" | "size" | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(f.type)) return "type";
  if (f.size > MAX_IMAGE_BYTES) return "size";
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
