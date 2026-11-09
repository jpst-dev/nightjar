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
  return Object.assign(swap, { stop: () => release() });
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

export type EndedRecoveryDeps = {
  stopped(): boolean;
  /** Capture settings of the attached (dead) capture. */
  settings(): CaptureSettings;
  /** Closes the dead capture so the swap reopens even with unchanged settings. */
  dropCurrent(): void;
  /** The serialized swap. */
  swap(next: CaptureSettings): Promise<void>;
  /** Reopened on the system default: the caller saves it and tells the user. */
  onFallback(next: CaptureSettings): void;
  onError(err: unknown): void;
};

/**
 * What to do when the active capture ends by itself: reopen on the system default (same
 * EC/NS/AGC) through the serialized swap, then report. The Mic's published track is untouched.
 */
export function createEndedRecovery(deps: EndedRecoveryDeps): () => Promise<void> {
  return async () => {
    if (deps.stopped()) return;
    const next: CaptureSettings = { ...deps.settings(), inputDeviceId: null };
    deps.dropCurrent();
    try {
      await deps.swap(next);
    } catch (err) {
      if (!deps.stopped()) deps.onError(err);
      return;
    }
    if (!deps.stopped()) deps.onFallback(next);
  };
}
