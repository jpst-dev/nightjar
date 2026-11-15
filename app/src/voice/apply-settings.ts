// Settings -> running Mic, and the missing-device fallback (pure; Mic is injected).
import { captureNoiseSuppression, type NoiseMode, type Settings, type SettingsStore } from "../settings/settings";
import type { GateMode } from "./gate";

/** The Mic methods a settings change drives. */
export type MicControls = {
  setInput(s: Settings): Promise<void>;
  setGain(pct: number): void;
  setGateMode(m: GateMode): void;
  setNoiseMode(m: NoiseMode): Promise<void>;
};

export function gateModeOf(s: Settings): GateMode {
  return s.gateMode === "auto" ? { kind: "auto" } : { kind: "manual", thresholdDb: s.manualThresholdDb };
}

function captureChanged(a: Settings, b: Settings): boolean {
  return (
    a.inputDeviceId !== b.inputDeviceId ||
    a.echoCancellation !== b.echoCancellation ||
    captureNoiseSuppression(a) !== captureNoiseSuppression(b) ||
    a.autoGainControl !== b.autoGainControl
  );
}

function gateChanged(a: Settings, b: Settings): boolean {
  if (a.gateMode !== b.gateMode) return true;
  return b.gateMode === "manual" && a.manualThresholdDb !== b.manualThresholdDb;
}

/**
 * Applies what changed between two settings to a running Mic: gain and gate at once, the
 * noise mode through `setNoiseMode` (RNNoise in or out of the chain), device/EC/NS/AGC
 * through `setInput` (a new capture). The noise mode goes first, so RNNoise is already in
 * when the capture loses its own suppression. The output device is not the Mic's.
 * `setInput` gets `latest()` (the store's settings when it runs), never `next`: a pick saved
 * while the noise mode was loading must not be undone by this older change's late step.
 */
export async function applyToMic(
  mic: MicControls,
  prev: Settings,
  next: Settings,
  latest: () => Settings = () => next,
): Promise<void> {
  if (prev.micGainPct !== next.micGainPct) mic.setGain(next.micGainPct);
  if (gateChanged(prev, next)) mic.setGateMode(gateModeOf(next));
  if (prev.noiseMode !== next.noiseMode) await mic.setNoiseMode(next.noiseMode);
  if (captureChanged(prev, next)) await mic.setInput(latest());
}

/**
 * Changes the noise mode from outside the settings dialog (e.g. the call's user bar): saves
 * it, then applies the diff to the call's Mic when there is one. The same mode does nothing.
 * A rejection from the Mic propagates to the caller.
 */
export async function applyNoiseMode(
  store: Pick<SettingsStore, "get" | "save">,
  mic: MicControls | null,
  mode: NoiseMode,
): Promise<void> {
  const prev = store.get();
  if (prev.noiseMode === mode) return;
  const next = { ...prev, noiseMode: mode };
  store.save(next);
  if (mic) await applyToMic(mic, prev, next, store.get);
}

/** Time constant of a mic gain change: short, but long enough not to click. */
const GAIN_TIME_CONSTANT_S = 0.01;

/** Moves a gain param to `pct` % smoothly (a step change clicks on the live mic). */
export function rampGain(
  param: Pick<AudioParam, "setTargetAtTime" | "cancelScheduledValues">,
  now: number,
  pct: number,
): void {
  param.cancelScheduledValues(now);
  param.setTargetAtTime(pct / 100, now, GAIN_TIME_CONSTANT_S);
}

/** getUserMedia's error for an `exact` deviceId that is no longer connected. */
export function isMissingDevice(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "OverconstrainedError";
}

/**
 * Runs `run` with the settings; if the saved input device is gone, reports settings with
 * the system default (`onFallback`, before retrying, so the caller can say so) and retries.
 * The caller never saves them: the choice stays (D6), and the Mic started from them learns
 * it from the catch-up (`setInput` with the saved settings) and goes back to it.
 */
export async function withInputFallback<T>(
  s: Settings,
  run: (s: Settings) => Promise<T>,
  onFallback: (s: Settings) => void,
): Promise<T> {
  try {
    return await run(s);
  } catch (e) {
    if (s.inputDeviceId === null || !isMissingDevice(e)) throw e;
    const next = { ...s, inputDeviceId: null };
    onFallback(next);
    return run(next);
  }
}

/**
 * Starts a Mic from the current settings (with the missing-device fallback) and, once it
 * resolves, applies what changed in the settings meanwhile (a noise pick made while it was
 * starting). The difference is taken against the settings the Mic was actually started with,
 * the fallback ones if it fell back. A failed catch-up is logged; the Mic is still returned.
 */
export async function startMicCaughtUp<M extends MicControls>(
  store: Pick<SettingsStore, "get">,
  run: (s: Settings) => Promise<M>,
  onFallback: (s: Settings) => void,
): Promise<M> {
  let startedWith = store.get();
  const mic = await withInputFallback(
    startedWith,
    (s) => {
      startedWith = s;
      return run(s);
    },
    onFallback,
  );
  try {
    await applyToMic(mic, startedWith, store.get(), store.get);
  } catch (e) {
    console.warn("mic: catch-up after start failed", e);
  }
  return mic;
}

/**
 * Everything at once, for a Mic the settings were not applied to yet (e.g. the call's Mic
 * started from older settings while the dialog was open). `setInput` with the capture
 * settings the Mic already has is a no-op (see createInputSwapper). Like `applyToMic`, the
 * `setInput` after the noise step gets `latest()`, never the possibly stale `s`.
 */
export async function applyAllToMic(mic: MicControls, s: Settings, latest: () => Settings = () => s): Promise<void> {
  mic.setGain(s.micGainPct);
  mic.setGateMode(gateModeOf(s));
  await mic.setNoiseMode(s.noiseMode);
  await mic.setInput(latest());
}

/** Tracks the Mic settings are applied to. `set` is true when it changed to a new Mic. */
export function createMicTarget<M>(): { set(mic: M | null): boolean; current(): M | null } {
  let current: M | null = null;
  return {
    set(mic) {
      if (mic === current) return false;
      current = mic;
      return mic !== null;
    },
    current: () => current,
  };
}
