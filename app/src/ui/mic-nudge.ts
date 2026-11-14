import { safeSetItem, type StorageLike } from "../settings/settings";

/** Global (not per server): "pending" on a fresh PC, "done" once dismissed or used. */
export const MIC_NUDGE_KEY = "micNudge.v1";

function read(storage: StorageLike, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * At every app start, before anything is saved: a PC with neither `session.v1` nor `settings.v1`
 * has never logged in here, so it gets "pending". Anyone who already used the app has
 * `settings.v1` (the server address is saved at the first login) and never gets the key.
 */
export function noteAppStart(storage: StorageLike): void {
  if (read(storage, MIC_NUDGE_KEY) !== null) return;
  if (read(storage, "session.v1") !== null || read(storage, "settings.v1") !== null) return;
  safeSetItem(storage, MIC_NUDGE_KEY, "pending");
}

export function shouldShowMicNudge(storage: StorageLike): boolean {
  return read(storage, MIC_NUDGE_KEY) === "pending";
}

export function dismissMicNudge(storage: StorageLike): void {
  safeSetItem(storage, MIC_NUDGE_KEY, "done");
}
