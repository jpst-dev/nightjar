export type CaptureSettings = {
  inputDeviceId: string | null;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
};

export type SwapDeps<C> = {
  /** The capture currently attached, if any (read when the swap runs, not captured). */
  current(): C | null;
  /** Starts a capture (getUserMedia) without connecting it. */
  open(s: CaptureSettings): Promise<C>;
  /** Disconnects and stops a capture. */
  close(c: C): void;
  /** Connects a capture as the active one. */
  attach(c: C, s: CaptureSettings): void;
  /** True when a newer setInput (or stop) started after this one. */
  superseded(): boolean;
};

/**
 * Replaces the active capture. Same device: close the old capture first, because with it
 * still open WebView2 returns a track that keeps the OLD NS/AGC. Different device: open
 * first so a failure leaves the old capture running.
 */
export async function swapInput<C>(deps: SwapDeps<C>, prev: CaptureSettings, next: CaptureSettings): Promise<void> {
  if (prev.inputDeviceId !== next.inputDeviceId) {
    const fresh = await deps.open(next); // on failure the old capture stays attached
    if (deps.superseded()) {
      deps.close(fresh);
      return;
    }
    const old = deps.current();
    deps.attach(fresh, next);
    if (old) deps.close(old);
    return;
  }

  const old = deps.current();
  if (old) deps.close(old);
  let fresh: C;
  try {
    fresh = await deps.open(next);
  } catch (err) {
    if (!deps.superseded()) {
      try {
        const back = await deps.open(prev); // back to the previous settings
        if (deps.superseded()) deps.close(back);
        else deps.attach(back, prev);
      } catch {
        // no capture left; the original error is what the caller sees
      }
    }
    throw err;
  }
  if (deps.superseded()) {
    deps.close(fresh);
    return;
  }
  deps.attach(fresh, next);
}

function sameCapture(a: CaptureSettings, b: CaptureSettings): boolean {
  return (
    a.inputDeviceId === b.inputDeviceId &&
    a.echoCancellation === b.echoCancellation &&
    a.noiseSuppression === b.noiseSuppression &&
    a.autoGainControl === b.autoGainControl
  );
}

export type SwapperDeps<C> = Omit<SwapDeps<C>, "superseded"> & {
  /** Capture settings of the attached capture. */
  settings(): CaptureSettings;
  /** True once the owner is stopped. */
  stopped(): boolean;
};

/** How long an open (getUserMedia) may take before the swap gives up on it. */
export const OPEN_TIMEOUT_MS = 10_000;

/**
 * Rejects with a TimeoutError if `opening` has not settled within `ms`, so a
 * getUserMedia that never settles cannot hold the swap queue forever. A capture that
 * arrives after the timeout is closed.
 */
export function openWithTimeout<C>(opening: Promise<C>, ms: number, close: (c: C) => void): Promise<C> {
  return new Promise<C>((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      reject(new DOMException("opening the microphone timed out", "TimeoutError"));
    }, ms);
    opening.then(
      (c) => {
        if (timedOut) {
          close(c);
          return;
        }
        clearTimeout(timer);
        resolve(c);
      },
      (err: unknown) => {
        if (timedOut) return;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export type InputSwapper = ((next: CaptureSettings) => Promise<void>) & {
  /** Resolves every queued call at once, without opening (even behind a hung open). */
  stop(): void;
  /**
   * A swap that yields to the user: queued behind the running ones without superseding
   * them, it runs only if no newer swap was queued meanwhile and `applies()` still holds
   * when its turn comes (e.g. the dead capture is still the attached one). Always runs
   * the swap (no same-settings shortcut). Resolves false when it was dropped.
   */
  weak(next: CaptureSettings, applies: () => boolean): Promise<boolean>;
  /**
   * Like a call, for the chosen input: when its open fails as not connected (`isMissing`), the system default with
   * the same EC/NS/AGC, in the same turn of the queue (a swap queued meanwhile still wins: "skipped"). Resolves
   * "chosen" or "fallback"; another error, or a missing default, rejects. The choice itself is the caller's.
   */
  toChosen(next: CaptureSettings, isMissing: (err: unknown) => boolean): Promise<"chosen" | "fallback" | "skipped">;
};

/**
 * Serializes swaps: a call waits for the previous one to settle (success or failure)
 * before touching captures, so two captures of one device are never open during a
 * getUserMedia. A queued call that is no longer the latest (or after stop) does nothing,
 * and so does one whose settings equal the attached capture's. `stop()` lets queued
 * calls through at once (they find the owner stopped and do nothing).
 */
export function createInputSwapper<C>(deps: SwapperDeps<C>): InputSwapper {
  let seq = 0;
  let tail: Promise<void> = Promise.resolve();
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const swap = (next: CaptureSettings): Promise<void> => {
    const mine = ++seq;
    const superseded = () => deps.stopped() || mine !== seq;
    const run = Promise.race([tail, released]).then(async () => {
      if (superseded()) return;
      // Nothing to change: keep the running capture (no reopen, no gap in the audio).
      if (deps.current() !== null && sameCapture(deps.settings(), next)) return;
      await swapInput({ ...deps, superseded }, deps.settings(), next);
    });
    tail = run.catch(() => undefined);
    return run;
  };
  const weak = (next: CaptureSettings, applies: () => boolean): Promise<boolean> => {
    const at = seq;
    const superseded = () => deps.stopped() || at !== seq;
    const run = Promise.race([tail, released]).then(async () => {
      if (superseded() || !applies()) return false;
      await swapInput({ ...deps, superseded }, deps.settings(), next);
      return !superseded();
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  const toChosen = (next: CaptureSettings, isMissing: (err: unknown) => boolean): Promise<"chosen" | "fallback" | "skipped"> => {
    const mine = ++seq;
    const superseded = () => deps.stopped() || mine !== seq;
    const run = Promise.race([tail, released]).then(async (): Promise<"chosen" | "fallback" | "skipped"> => {
      if (superseded()) return "skipped";
      if (deps.current() !== null && sameCapture(deps.settings(), next)) return "chosen";
      try {
        await swapInput({ ...deps, superseded }, deps.settings(), next);
        return superseded() ? "skipped" : "chosen";
      } catch (err) {
        if (next.inputDeviceId === null || !isMissing(err)) throw err;
        if (superseded()) return "skipped"; // the newer swap decides
      }
      // Already on that default (same options): nothing to reopen.
      const fallback: CaptureSettings = { ...next, inputDeviceId: null };
      if (deps.current() === null || !sameCapture(deps.settings(), fallback)) {
        await swapInput({ ...deps, superseded }, deps.settings(), fallback);
      }
      return superseded() ? "skipped" : "fallback";
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  return Object.assign(swap, { stop: () => release(), weak, toChosen });
}

/** The part of a MediaStreamTrack the ended watcher needs. */
export type EndedTrack = Pick<MediaStreamTrack, "addEventListener" | "removeEventListener">;

/**
 * Calls `onEnded` once when the track ends by itself (device unplugged). Call the returned
 * function before stopping a track on purpose (swap, stop()), so that never counts.
 */
export function watchEnded(track: EndedTrack, onEnded: () => void): () => void {
  const fn = () => {
    track.removeEventListener("ended", fn);
    onEnded();
  };
  track.addEventListener("ended", fn);
  return () => track.removeEventListener("ended", fn);
}

/** At most one recovery per device in this window. */
export const RECOVERY_MIN_INTERVAL_MS = 5_000;

export type EndedRecoveryDeps<C> = {
  stopped(): boolean;
  /** True while `dead` is still the attached capture (a user swap may have replaced it). */
  isCurrent(dead: C): boolean;
  /** Capture settings of the attached capture. */
  settings(): CaptureSettings;
  /** The same swapper the user's changes go through. */
  swapper: InputSwapper;
  now(): number;
  /** Reopened on the system default: the caller saves it and tells the user. */
  onFallback(next: CaptureSettings): void;
  onError(err: unknown): void;
};

export type EndedRecovery<C> = ((dead: C) => Promise<void>) & {
  /** Time left before a return to `deviceId` is allowed: its capture ended less than `RECOVERY_MIN_INTERVAL_MS` ago. */
  holdMs(deviceId: string): number;
};

/**
 * What to do when `dead` (the attached capture) ends by itself: reopen on the system default
 * (same EC/NS/AGC) through the swapper's queue, then report. It yields to the user: if a
 * swap is queued meanwhile, or `dead` is no longer attached when its turn comes, nothing
 * happens (the user's choice stands). The default that keeps dying is rate limited so it
 * cannot loop; a chosen device that dies again always falls back to the default (the return
 * waits `holdMs` before going back to it, so it cannot loop either). The Mic's published
 * track is untouched.
 */
export function createEndedRecovery<C>(deps: EndedRecoveryDeps<C>): EndedRecovery<C> {
  const lastAt = new Map<string, number>();
  const recover = async (dead: C): Promise<void> => {
    if (deps.stopped()) return;
    const from = deps.settings();
    const key = from.inputDeviceId ?? "";
    const at = deps.now();
    const prev = lastAt.get(key);
    if (from.inputDeviceId === null && prev !== undefined && at - prev < RECOVERY_MIN_INTERVAL_MS) {
      deps.onError(new Error("input recovery rate limited"));
      return;
    }
    lastAt.set(key, at);
    const next: CaptureSettings = { ...from, inputDeviceId: null };
    let applied: boolean;
    try {
      applied = await deps.swapper.weak(next, () => deps.isCurrent(dead));
    } catch (err) {
      if (!deps.stopped()) deps.onError(err);
      return;
    }
    if (applied && !deps.stopped()) deps.onFallback(next);
  };
  const holdMs = (deviceId: string): number => {
    const ended = lastAt.get(deviceId);
    return ended === undefined ? 0 : Math.max(0, RECOVERY_MIN_INTERVAL_MS - (deps.now() - ended));
  };
  return Object.assign(recover, { holdMs });
}
