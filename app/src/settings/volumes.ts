import { safeSetItem, type StorageLike } from "./settings";

const KEY = "volumes.v1";

function read(storage: StorageLike): Record<string, unknown> {
  try {
    const raw = storage.getItem(KEY);
    const v: unknown = raw === null ? null : JSON.parse(raw);
    return typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function getVolume(storage: StorageLike, userId: number): number {
  const v = read(storage)[String(userId)];
  return typeof v === "number" && Number.isFinite(v)
    ? Math.round(Math.min(200, Math.max(0, v)))
    : 100;
}

export function setVolume(storage: StorageLike, userId: number, pct: number): void {
  const clamped = Math.round(Math.min(200, Math.max(0, Number.isFinite(pct) ? pct : 100)));
  safeSetItem(storage, KEY, JSON.stringify({ ...read(storage), [String(userId)]: clamped }));
}
