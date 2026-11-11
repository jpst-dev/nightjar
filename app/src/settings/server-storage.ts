import { normalizeServerUrl } from "../lib/server-url";
import { loadSession, loadSettings, safeSetItem, type StorageLike } from "./settings";

/** Keys keyed by user id: ids are per server, so these live under the server's origin. */
export const PER_SERVER_KEYS = ["volumes.v1", "share-volumes.v1", "share-prefs.v1"] as const;
/** absent → "copied" (old keys copied, kept) → "2" (old keys deleted). */
export const LAYOUT_KEY = "storage-layout";

const COPIED = "copied";
const DONE = "2";

function originOf(serverUrl: string): string {
  return normalizeServerUrl(serverUrl)?.http ?? serverUrl;
}

function prefixed(origin: string, key: string): string {
  return `srv:${origin}:${key}`;
}

/** Keys of this storage live under `srv:<origin>:<key>`; `serverUrl` is normalized first. */
export function serverStorage(storage: StorageLike, serverUrl: string): StorageLike {
  const origin = originOf(serverUrl);
  return {
    getItem: (key) => storage.getItem(prefixed(origin, key)),
    setItem: (key, value) => storage.setItem(prefixed(origin, key), value),
    removeItem: (key) => storage.removeItem(prefixed(origin, key)),
  };
}

/**
 * Copies each old key whose prefixed key is absent and reads it back. An existing prefixed key
 * is never overwritten. True when every copy landed.
 */
function copyMissing(storage: StorageLike, origin: string): boolean {
  let ok = true;
  for (const key of PER_SERVER_KEYS) {
    const value = storage.getItem(key);
    const target = prefixed(origin, key);
    if (value === null || storage.getItem(target) !== null) continue;
    try {
      storage.setItem(target, value);
      if (storage.getItem(target) !== value) ok = false;
    } catch (e) {
      console.error(`storage: could not copy ${key}`, e);
      ok = false;
    }
  }
  return ok;
}

function removeOldKeys(storage: StorageLike): void {
  for (const key of PER_SERVER_KEYS) storage.removeItem(key);
}

/**
 * Moves the per-person keys under the saved server's origin over two starts. Safe to run on
 * every start. Two starts because WebView2 can lose a write when the process is killed: the old
 * keys are deleted only on a later start that finds every copy in place.
 */
export function migrateToServerStorage(storage: StorageLike): void {
  try {
    const marker = storage.getItem(LAYOUT_KEY);
    if (marker === DONE) return;
    const serverUrl = loadSession(storage)?.serverUrl || loadSettings(storage).serverUrl;
    if (!serverUrl) {
      // No server to attach them to.
      removeOldKeys(storage);
      safeSetItem(storage, LAYOUT_KEY, DONE);
      return;
    }
    const origin = originOf(serverUrl);
    if (marker !== COPIED) {
      if (copyMissing(storage, origin)) safeSetItem(storage, LAYOUT_KEY, COPIED);
      return;
    }
    const lost = PER_SERVER_KEYS.some(
      (key) => storage.getItem(key) !== null && storage.getItem(prefixed(origin, key)) === null,
    );
    if (lost) {
      copyMissing(storage, origin);
      return;
    }
    removeOldKeys(storage);
    safeSetItem(storage, LAYOUT_KEY, DONE);
  } catch (e) {
    // Never block the start: the next start tries again.
    console.error("storage: migration to per-server keys failed", e);
  }
}
