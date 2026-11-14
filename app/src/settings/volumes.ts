import { safeSetItem, type StorageLike } from "./settings";

/** Voice volume per user. */
const KEY = "volumes.v1";
/** Share-audio volume per user, separate from the voice one. */
const SHARE_KEY = "share-volumes.v1";

function read(storage: StorageLike, key: string): Record<string, unknown> {
  try {
    const raw = storage.getItem(key);
    const v: unknown = raw === null ? null : JSON.parse(raw);
    return typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function get(storage: StorageLike, key: string, userId: number): number {
  const v = read(storage, key)[String(userId)];
  return typeof v === "number" && Number.isFinite(v)
    ? Math.round(Math.min(200, Math.max(0, v)))
    : 100;
}

function set(storage: StorageLike, key: string, userId: number, pct: number): void {
  const clamped = Math.round(Math.min(200, Math.max(0, Number.isFinite(pct) ? pct : 100)));
  safeSetItem(storage, key, JSON.stringify({ ...read(storage, key), [String(userId)]: clamped }));
}

export function getVolume(storage: StorageLike, userId: number): number {
  return get(storage, KEY, userId);
}

export function setVolume(storage: StorageLike, userId: number, pct: number): void {
  set(storage, KEY, userId, pct);
}

export function getShareVolume(storage: StorageLike, userId: number): number {
  return get(storage, SHARE_KEY, userId);
}

export function setShareVolume(storage: StorageLike, userId: number, pct: number): void {
  set(storage, SHARE_KEY, userId, pct);
}

/** People I muted just for me (their voice only), per server. */
const MUTES_KEY = "voice-mutes.v1";

function readMutes(storage: StorageLike): number[] {
  try {
    const raw = storage.getItem(MUTES_KEY);
    const v: unknown = raw === null ? null : JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is number => typeof x === "number" && Number.isFinite(x)) : [];
  } catch {
    return [];
  }
}

export function isLocallyMuted(storage: StorageLike, userId: number): boolean {
  return readMutes(storage).includes(userId);
}

export function setLocallyMuted(storage: StorageLike, userId: number, on: boolean): void {
  const rest = readMutes(storage).filter((id) => id !== userId);
  safeSetItem(storage, MUTES_KEY, JSON.stringify(on ? [...rest, userId] : rest));
}
