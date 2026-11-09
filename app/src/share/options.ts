import type { ShareCodec } from "@api/ShareCodec";
import type { ShareSettings } from "@api/ShareSettings";
import { copy } from "../copy";
import { safeSetItem, type StorageLike } from "../settings/settings";

export type Fps = 30 | 60;
export type ContentHint = "detail" | "motion";
export type SharePrefs = { fps: Fps; contentHint: ContentHint; includeAudio: boolean };

const FPS_VALUES: readonly Fps[] = [30, 60];
const PREFS_KEY = "share-prefs.v1";

export function fpsOptions(s: ShareSettings): { fps: Fps; enabled: boolean; reason: string | null }[] {
  return FPS_VALUES.map((fps) =>
    fps <= s.max_fps
      ? { fps, enabled: true, reason: null }
      : { fps, enabled: false, reason: copy.share.fpsCeiling(s.max_fps) },
  );
}

function highestAllowed(s: ShareSettings): Fps {
  return s.max_fps >= 60 ? 60 : 30;
}

export function initialFps(s: ShareSettings, remembered: Fps | null): Fps {
  const want: Fps = remembered ?? (s.default_fps >= 60 ? 60 : 30);
  return want <= s.max_fps ? want : highestAllowed(s);
}

export function effectiveCodec(setting: ShareCodec | null, s: ShareSettings): ShareCodec {
  return setting ?? s.codec;
}

/**
 * livekit-client forces contentHint "motion" for AV1 screen shares (Chrome caps L1T3 "detail"
 * at 5 fps), so the content choice only has an effect with H.264.
 */
export function contentHintEnabled(codec: ShareCodec): boolean {
  return codec !== "av1";
}

export function codecOptions(s: ShareSettings): { codec: ShareCodec; label: string }[] {
  const base: Record<ShareCodec, string> = { av1: copy.share.codecAv1, h264: copy.share.codecH264 };
  return (["av1", "h264"] as const).map((codec) => ({
    codec,
    label: codec === s.codec ? base[codec] + copy.share.defaultSuffix : base[codec],
  }));
}

export function encodingFor(s: ShareSettings, fps: Fps): { maxFramerate: Fps; maxBitrate: number } {
  return {
    maxFramerate: fps,
    maxBitrate: (fps === 60 ? s.bitrate_kbps_60 : s.bitrate_kbps_30) * 1000,
  };
}

function readAll(storage: StorageLike): Record<string, unknown> {
  try {
    const raw = storage.getItem(PREFS_KEY);
    const v: unknown = raw === null ? null : JSON.parse(raw);
    return typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function loadSharePrefs(storage: StorageLike, userId: number): Partial<SharePrefs> {
  const rec = readAll(storage)[String(userId)];
  if (typeof rec !== "object" || rec === null || Array.isArray(rec)) return {};
  const r = rec as Record<string, unknown>;
  const out: Partial<SharePrefs> = {};
  if (r.fps === 30 || r.fps === 60) out.fps = r.fps;
  if (r.contentHint === "detail" || r.contentHint === "motion") out.contentHint = r.contentHint;
  if (typeof r.includeAudio === "boolean") out.includeAudio = r.includeAudio;
  return out;
}

export function saveSharePrefs(storage: StorageLike, userId: number, p: SharePrefs): void {
  safeSetItem(storage, PREFS_KEY, JSON.stringify({ ...readAll(storage), [String(userId)]: p }));
}

/** Complete dialog prefs: stored choices over the defaults (fps clamped to the server ceiling). */
export function resolveSharePrefs(s: ShareSettings, stored: Partial<SharePrefs>): SharePrefs {
  return {
    fps: initialFps(s, stored.fps ?? null),
    contentHint: stored.contentHint ?? "detail",
    includeAudio: stored.includeAudio ?? false,
  };
}
