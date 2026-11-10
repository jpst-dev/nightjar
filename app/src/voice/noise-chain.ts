// Noise suppression decisions for the mic chain (pure; the audio nodes are injected).
import type { NoiseMode } from "../settings/settings";

export type NoisePlan = {
  /** The capture's own noise suppression (getUserMedia). */
  captureNs: boolean;
  /** RNNoise node between the gain and the gate. */
  rnnoise: boolean;
  /** "strong" was asked for but RNNoise is not available: running as "standard". */
  fellBack: boolean;
};

/** What each mode runs. "strong" without RNNoise is "standard" (never no suppression). */
export function noisePlan(mode: NoiseMode, strongAvailable: boolean): NoisePlan {
  if (mode === "strong") {
    return strongAvailable
      ? { captureNs: false, rnnoise: true, fellBack: false }
      : { captureNs: true, rnnoise: false, fellBack: true };
  }
  return { captureNs: mode === "standard", rnnoise: false, fellBack: false };
}

/** A RNNoise load still pending after this is a failed load (joining never waits longer). */
export const DENOISE_LOAD_TIMEOUT_MS = 3000;

export type NoiseControlDeps = {
  /** Creates the RNNoise node (worklet + wasm). Called at most once; rejects on any failure. */
  load(): Promise<void>;
  /** Sends the gain's output through the RNNoise node (true) or straight to the gate. */
  route(rnnoise: boolean): void;
  /** Makes the capture's own suppression match, through the capture swapper. */
  captureNs(on: boolean): Promise<void>;
  /** "strong" is running as "standard". */
  onFallback(): void;
  /** The load finished after it timed out: drop its node (it is never routed in). */
  discard(): void;
  stopped(): boolean;
};

export type NoiseControl = {
  /** Applies the initial mode (the capture is already open with `plan().captureNs`). */
  start(): Promise<void>;
  /** Resolves when the mode is applied; a mode equal to the current one changes nothing. */
  set(mode: NoiseMode): Promise<void>;
  plan(): NoisePlan;
  mode(): NoiseMode;
};

/**
 * Drives one Mic's noise suppression. RNNoise is loaded on the first "strong" and kept; a
 * failed load is not retried for this Mic: every "strong" then runs as "standard" and
 * reports the fallback. A load still pending after DENOISE_LOAD_TIMEOUT_MS is a failed
 * load; if it finishes later, its node is discarded. Only the latest `set` touches the
 * chain (an older one still loading does nothing when it wakes up).
 */
export function createNoiseControl(deps: NoiseControlDeps, initial: NoiseMode): NoiseControl {
  let mode = initial;
  let available = true;
  let loading: Promise<void> | null = null;
  let seq = 0;
  let last: Promise<void> = Promise.resolve();
  const plan = () => noisePlan(mode, available);

  const load = (): Promise<void> => {
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`denoise: load timed out after ${DENOISE_LOAD_TIMEOUT_MS} ms`));
      }, DENOISE_LOAD_TIMEOUT_MS);
    });
    const loaded = deps.load();
    loaded.then(
      () => {
        clearTimeout(timer);
        if (timedOut) deps.discard();
      },
      () => clearTimeout(timer), // a late failure was already reported as the timeout
    );
    return Promise.race([loaded, timeout]);
  };

  const apply = async (): Promise<void> => {
    const mine = ++seq;
    if (plan().rnnoise) {
      try {
        await (loading ??= load());
      } catch (e) {
        if (deps.stopped()) return;
        if (available) {
          available = false;
          console.warn("denoise: load failed", e);
        }
      }
      if (deps.stopped() || mine !== seq) return;
    }
    const p = plan();
    if (p.fellBack) deps.onFallback();
    if (p.rnnoise) {
      deps.route(true);
      await deps.captureNs(false);
      return;
    }
    // Leaving RNNoise: the capture's own suppression comes up first, so the switch has no
    // stretch without any suppression. The route changes even if the capture swap fails.
    try {
      await deps.captureNs(p.captureNs);
    } finally {
      if (!deps.stopped() && mine === seq) deps.route(false);
    }
  };

  return {
    start: () => (last = apply()),
    set(next) {
      // Same mode: wait for what is running, without reporting an old failure again.
      if (next === mode) return last.catch(() => undefined);
      mode = next;
      return (last = apply());
    },
    plan,
    mode: () => mode,
  };
}

export type FallbackSignal = {
  /** "strong" is running as "standard": tells the listeners, or keeps it for the first one. */
  fire(): void;
  subscribe(fn: () => void): () => void;
  /** The Mic stopped: no listeners, nothing pending. */
  clear(): void;
};

/**
 * A Mic's fallback notifications (see Mic.onNoiseFallback). One from before anyone listened
 * stays pending until it is delivered: in a microtask after a subscribe, to whoever is still
 * subscribed then (so a subscribe, unsubscribe, subscribe again in one task still gets it).
 */
export function createFallbackSignal(): FallbackSignal {
  const listeners = new Set<() => void>();
  let pending = false;
  let scheduled = false;
  const notify = () => {
    pending = false;
    for (const fn of [...listeners]) fn();
  };
  const flush = () => {
    scheduled = false;
    if (pending && listeners.size > 0) notify();
  };
  return {
    fire() {
      if (listeners.size === 0) pending = true;
      else notify();
    },
    subscribe(fn) {
      listeners.add(fn);
      if (pending && !scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
      return () => {
        listeners.delete(fn);
      };
    },
    clear() {
      listeners.clear();
      pending = false;
    },
  };
}
