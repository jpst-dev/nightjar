import { safeSetItem, type StorageLike } from "../settings/settings";

/** The last automatic install attempt: which version, and when (ms since the epoch). */
export type Tried = { version: string; at: number };

const KEY = "update.v1";

/** A missing or corrupt entry reads as "never tried". */
export function loadTried(storage: StorageLike): Tried | null {
  try {
    const raw = storage.getItem(KEY);
    if (raw === null) return null;
    const r: unknown = JSON.parse(raw);
    if (typeof r !== "object" || r === null || Array.isArray(r)) return null;
    const { version, at } = r as Record<string, unknown>;
    if (typeof version !== "string" || typeof at !== "number" || !Number.isFinite(at)) return null;
    return { version, at };
  } catch {
    return null;
  }
}

export function saveTried(storage: StorageLike, t: Tried): void {
  safeSetItem(storage, KEY, JSON.stringify(t));
}
