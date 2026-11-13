/**
 * The crop editor's math. `mask` is the side of the square viewport in px. `zoom` is 1 to `MAX_ZOOM` over the cover
 * scale; `x`, `y` are the image centre's offset from the mask centre, in mask px.
 */
export type Crop = { zoom: number; x: number; y: number };

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** What the app uploads: the server accepts exactly this size. */
export const OUTPUT_SIZE = 256;

const KEY_PAN = 8;
const ARROWS: Readonly<Record<string, [number, number]>> = {
  ArrowLeft: [-KEY_PAN, 0],
  ArrowRight: [KEY_PAN, 0],
  ArrowUp: [0, -KEY_PAN],
  ArrowDown: [0, KEY_PAN],
};

export type CropKey = { pan: [number, number] } | { zoom: 1 | -1 };

/**
 * What a key does in the editor: an arrow moves the image the way it points, `+` / `-` (and their unshifted keys)
 * zoom one step. A key with Ctrl, Meta or Alt is left alone, so the page's own shortcuts (Ctrl+/- zoom) still work.
 */
export function cropKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): CropKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const arrow = ARROWS[e.key];
  if (arrow) return { pan: arrow };
  if (e.key === "+" || e.key === "=") return { zoom: 1 };
  if (e.key === "-" || e.key === "_") return { zoom: -1 };
  return null;
}

/** The scale at which the image just covers the mask. */
export function coverScale(imgW: number, imgH: number, mask: number): number {
  return Math.max(mask / imgW, mask / imgH);
}

const scaleOf = (c: Crop, imgW: number, imgH: number, mask: number) => coverScale(imgW, imgH, mask) * c.zoom;

/** Zoom into [1, 4]; offsets pulled back so the image always covers the mask. */
export function clampCrop(c: Crop, imgW: number, imgH: number, mask: number): Crop {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom));
  const s = coverScale(imgW, imgH, mask) * zoom;
  const limitX = Math.max(0, (imgW * s - mask) / 2);
  const limitY = Math.max(0, (imgH * s - mask) / 2);
  // `+ 0` turns a -0 into 0.
  return { zoom, x: Math.min(limitX, Math.max(-limitX, c.x)) + 0, y: Math.min(limitY, Math.max(-limitY, c.y)) + 0 };
}

export function panBy(c: Crop, dx: number, dy: number, imgW: number, imgH: number, mask: number): Crop {
  return clampCrop({ ...c, x: c.x + dx, y: c.y + dy }, imgW, imgH, mask);
}

/** Keeps the point under the mask centre fixed. */
export function zoomTo(c: Crop, zoom: number, imgW: number, imgH: number, mask: number): Crop {
  const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  const k = z / c.zoom;
  return clampCrop({ zoom: z, x: c.x * k, y: c.y * k }, imgW, imgH, mask);
}

/** The image region (in image px) that fills the mask, to draw into the 256x256 output. */
export function sourceRect(c: Crop, imgW: number, imgH: number, mask: number) {
  const s = scaleOf(c, imgW, imgH, mask);
  const sw = mask / s;
  const sh = mask / s;
  return { sx: imgW / 2 - (mask / 2 + c.x) / s, sy: imgH / 2 - (mask / 2 + c.y) / s, sw, sh };
}
