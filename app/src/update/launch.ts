import type { Tried } from "./tried";

export const CHECK_LIMIT_MS = 3000;
export const DOWNLOAD_LIMIT_MS = 20_000;
export const RECHECK_MS = 21_600_000;
export const RETRY_SAME_VERSION_MS = 86_400_000;

export type Offer = { version: string; tried: boolean };
export type LaunchPhase = { kind: "checking" } | { kind: "updating"; version: string };

export type UpdateNative = {
  status(): Promise<{ enabled: boolean; version: string }>;
  /** Rejects with the command's error code. */
  check(): Promise<string | null>;
  /** Rejects with the command's error code. */
  download(): Promise<string>;
  /** Never rejects; it settles only when the install did not happen (on success the process ends). */
  install(): Promise<void>;
};

export type LaunchDeps = UpdateNative & {
  loadTried(): Tried | null;
  saveTried(t: Tried): void;
  now(): number;
  onPhase(p: LaunchPhase): void;
  /** The limit's timer, injected for the tests. */
  sleep(ms: number): Promise<void>;
};

/** The same version is never installed automatically twice within 24 h (a future date counts as tried). */
export function autoInstallAllowed(version: string, tried: Tried | null, now: number): boolean {
  if (tried === null || tried.version !== version) return true;
  return now - tried.at >= RETRY_SAME_VERSION_MS;
}

type Raced<T> = { ok: true; value: T } | { ok: false; limitHit: boolean };

/** The value, or `{ ok: false }` when the promise rejects or the limit passes first; a late result is dropped. */
function raceLimit<T>(p: Promise<T>, ms: number, sleep: (ms: number) => Promise<void>): Promise<Raced<T>> {
  return Promise.race([
    p.then(
      (value): Raced<T> => ({ ok: true, value }),
      (): Raced<T> => ({ ok: false, limitHit: false }),
    ),
    sleep(ms).then((): Raced<T> => ({ ok: false, limitHit: true })),
  ]);
}

/** `limitHit`: the check or the download was slower than its limit (a slow connection), so the controller
 *  checks again in the background at once instead of waiting 6 h. */
export type LaunchResult = { enabled: boolean; version: string; offer: Offer | null; limitHit: boolean };

/** Resolves when the app should go on to its first screen; `offer` is what the notice shows at once. */
export async function runLaunch(deps: LaunchDeps): Promise<LaunchResult> {
  let status: { enabled: boolean; version: string };
  try {
    status = await deps.status();
  } catch (e) {
    // Never stuck on the launch screen: no answer means no updater.
    console.warn("update: status failed", e);
    return { enabled: false, version: "", offer: null, limitHit: false };
  }
  const { enabled, version } = status;
  if (!enabled) return { enabled, version, offer: null, limitHit: false };
  const done = (offer: Offer | null, limitHit = false): LaunchResult => ({ enabled, version, offer, limitHit });

  deps.onPhase({ kind: "checking" });
  const checked = await raceLimit(deps.check(), CHECK_LIMIT_MS, deps.sleep);
  if (!checked.ok) return done(null, checked.limitHit);
  if (checked.value === null) return done(null);
  const found = checked.value;

  // Tried recently: the later controller downloads it before any install.
  if (!autoInstallAllowed(found, deps.loadTried(), deps.now())) return done({ version: found, tried: true });

  deps.onPhase({ kind: "updating", version: found });
  const downloaded = await raceLimit(deps.download(), DOWNLOAD_LIMIT_MS, deps.sleep);
  if (!downloaded.ok) return done(null, downloaded.limitHit);

  deps.saveTried({ version: found, at: deps.now() });
  await deps.install();
  // Only reached when the install did not happen.
  return done({ version: found, tried: true });
}
