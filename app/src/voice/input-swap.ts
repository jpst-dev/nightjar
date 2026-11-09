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
        deps.attach(await deps.open(prev), prev); // back to the previous settings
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
