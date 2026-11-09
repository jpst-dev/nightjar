// Settings -> running Mic, and the missing-device fallback (pure; Mic is injected).
import type { Settings } from "../settings/settings";
import type { GateMode } from "./gate";

/** The Mic methods a settings change drives. */
export type MicControls = {
  setInput(s: Settings): Promise<void>;
  setGain(pct: number): void;
  setGateMode(m: GateMode): void;
};

export function gateModeOf(s: Settings): GateMode {
  return s.gateMode === "auto" ? { kind: "auto" } : { kind: "manual", thresholdDb: s.manualThresholdDb };
}

function captureChanged(a: Settings, b: Settings): boolean {
  return (
    a.inputDeviceId !== b.inputDeviceId ||
    a.echoCancellation !== b.echoCancellation ||
    a.noiseSuppression !== b.noiseSuppression ||
    a.autoGainControl !== b.autoGainControl
  );
}

function gateChanged(a: Settings, b: Settings): boolean {
  if (a.gateMode !== b.gateMode) return true;
  return b.gateMode === "manual" && a.manualThresholdDb !== b.manualThresholdDb;
}

/**
 * Applies what changed between two settings to a running Mic: gain and gate at once,
 * device/EC/NS/AGC through `setInput` (a new capture). The output device is not the Mic's.
 */
export async function applyToMic(mic: MicControls, prev: Settings, next: Settings): Promise<void> {
  if (prev.micGainPct !== next.micGainPct) mic.setGain(next.micGainPct);
  if (gateChanged(prev, next)) mic.setGateMode(gateModeOf(next));
  if (captureChanged(prev, next)) await mic.setInput(next);
}

/** getUserMedia's error for an `exact` deviceId that is no longer connected. */
export function isMissingDevice(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "OverconstrainedError";
}

/**
 * Runs `run` with the settings; if the saved input device is gone, reports settings with
 * the system default (`onFallback`, before retrying, so the caller saves it) and retries.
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
