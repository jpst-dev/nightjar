import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { copy } from "../copy";
import { OUTPUT_SIZE, MAX_ZOOM, MIN_ZOOM, panBy, sourceRect, zoomTo, type Crop } from "../profile/crop";
import { createSaveGuard } from "../profile/save-guard";
import { trapTab, useEscapeLayer } from "./layers";

export type CropMask = "circle" | "rounded";

export type CropEditorProps = {
  bitmap: ImageBitmap;
  mask: CropMask;
  /** Must be stable (it is the editor's Escape layer). */
  onCancel(): void;
  /** The framed square as a 256x256 WebP (quality 0.9). */
  onSave(blob: Blob): void;
  /** The parent is uploading: "Salvar" waits. */
  busy?: boolean;
  /** The upload's error text, shown under the viewport. */
  error?: string | null;
};

/** The viewport's side in px; the CSS (`.crop-view`) draws it the same size. */
const VIEW = OUTPUT_SIZE;
/** The preview sizes: the avatar's `md` and `xl`. */
const PREVIEWS = [
  { name: "md", size: 32 },
  { name: "xl", size: 84 },
] as const;
const KEY_PAN = 8;
const KEY_ZOOM = 0.25;

function draw(canvas: HTMLCanvasElement | null, bitmap: ImageBitmap, crop: Crop) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const { sx, sy, sw, sh } = sourceRect(crop, bitmap.width, bitmap.height, VIEW);
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
}

/**
 * Frames a picked image for a profile image: drag pans, the range input (or `+` / `-`) zooms, arrows pan. The image
 * and the previews are canvases; the mask's shape is a CSS class over them. One component, two masks.
 */
export function CropEditor(p: CropEditorProps) {
  const { bitmap, onCancel } = p;
  const [crop, setCrop] = useState<Crop>({ zoom: MIN_ZOOM, x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLCanvasElement>(null);
  const previewRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const saveGuard = useRef(createSaveGuard());
  const [localError, setLocalError] = useState<string | null>(null);
  useEscapeLayer(onCancel);

  const pan = (dx: number, dy: number) => setCrop((c) => panBy(c, dx, dy, bitmap.width, bitmap.height, VIEW));
  const zoom = (z: number | ((c: Crop) => number)) =>
    setCrop((c) => zoomTo(c, typeof z === "number" ? z : z(c), bitmap.width, bitmap.height, VIEW));

  useEffect(() => {
    draw(viewRef.current, bitmap, crop);
    for (const c of previewRefs.current) draw(c, bitmap, crop);
  }, [bitmap, crop]);

  useEffect(() => {
    viewRef.current?.focus();
    const onFocusIn = (e: FocusEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) viewRef.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (dialogRef.current) trapTab(dialogRef.current, e);
    if (e.target !== viewRef.current) return;
    // An arrow moves the image the way the key points.
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-KEY_PAN, 0],
      ArrowRight: [KEY_PAN, 0],
      ArrowUp: [0, -KEY_PAN],
      ArrowDown: [0, KEY_PAN],
    };
    const a = arrows[e.key];
    if (a) {
      e.preventDefault();
      pan(a[0], a[1]);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoom((c) => c.zoom + KEY_ZOOM);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoom((c) => c.zoom - KEY_ZOOM);
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const from = dragRef.current;
    if (!from) return;
    dragRef.current = { x: e.clientX, y: e.clientY };
    pan(e.clientX - from.x, e.clientY - from.y);
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  const save = () => {
    if (p.busy || !saveGuard.current.begin()) return;
    setLocalError(null);
    const fail = () => {
      saveGuard.current.end();
      setLocalError(copy.errors.unknown("crop"));
    };
    const out = document.createElement("canvas");
    out.width = OUTPUT_SIZE;
    out.height = OUTPUT_SIZE;
    const ctx = out.getContext("2d");
    if (!ctx) return fail();
    const { sx, sy, sw, sh } = sourceRect(crop, bitmap.width, bitmap.height, VIEW);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    out.toBlob(
      (blob) => {
        if (!blob) return fail();
        // From here the parent's `busy` guards the button; the slot frees so a failed upload can be retried.
        p.onSave(blob);
        saveGuard.current.end();
      },
      "image/webp",
      0.9,
    );
  };

  return (
    <div className="scrim">
      <div
        ref={dialogRef}
        className="dialog crop-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="crop-title"
        onKeyDown={onKeyDown}
      >
        <header>
          <h2 id="crop-title">{copy.profile.changePhoto}</h2>
        </header>
        <section>
          <div className="crop-stage">
            <canvas
              ref={viewRef}
              className={`crop-view crop-${p.mask}`}
              width={VIEW}
              height={VIEW}
              tabIndex={0}
              aria-label={copy.crop.hint}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            />
            <div className="crop-previews" aria-hidden="true">
              {PREVIEWS.map((v, i) => (
                <canvas
                  key={v.name}
                  ref={(el) => {
                    previewRefs.current[i] = el;
                  }}
                  className={`crop-prev crop-prev-${v.name} crop-${p.mask}`}
                  width={v.size}
                  height={v.size}
                />
              ))}
            </div>
          </div>
          <p className="hint">{copy.crop.hint}</p>
          <label className="crop-zoom">
            <span>{copy.crop.zoom}</span>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={crop.zoom}
              onChange={(e) => zoom(Number(e.target.value))}
            />
          </label>
          {(p.error ?? localError) && (
            <p className="profile-error" role="alert">
              {p.error ?? localError}
            </p>
          )}
        </section>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>
            {copy.profile.cancel}
          </button>
          <button type="button" className="btn btn-primary" disabled={p.busy} onClick={save}>
            {copy.profile.save}
          </button>
        </div>
      </div>
    </div>
  );
}
