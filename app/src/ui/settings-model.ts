// View models for the settings dialog (pure).
import { copy } from "../copy";
import { messageFor, type AppError } from "../lib/errors";
import type { NoiseMode, Settings, SettingsStore } from "../settings/settings";
import type { MenuItem } from "./Menu";

export type DeviceInfo = Pick<MediaDeviceInfo, "kind" | "deviceId" | "label">;
export type DeviceOption = { value: string; label: string };

export const NOISE_MODES = ["off", "standard", "strong"] as const satisfies readonly NoiseMode[];
export const NOISE: Record<NoiseMode, { label: string; hint: string }> = {
  off: { label: copy.voiceSettings.noiseOff, hint: copy.voiceSettings.noiseOffHint },
  standard: { label: copy.voiceSettings.noiseStandard, hint: copy.voiceSettings.noiseStandardHint },
  strong: { label: copy.voiceSettings.noiseStrong, hint: copy.voiceSettings.noiseStrongHint },
};

/** The noise-mode radio menu: one item per mode, the current one checked (no icons). */
export function noiseMenuItems(current: NoiseMode): MenuItem<NoiseMode>[] {
  return NOISE_MODES.map((m) => ({
    id: m,
    label: NOISE[m].label,
    hint: NOISE[m].hint,
    checked: m === current,
    mark: null,
  }));
}

/** Meter and manual-threshold range: the bar and the slider share one scale. */
export const METER_MIN_DB = -80;
export const METER_MAX_DB = -10;

/** dB -> 0..100 % along the meter. */
export function meterPct(db: number): number {
  if (Number.isNaN(db)) return 0;
  const pct = ((db - METER_MIN_DB) / (METER_MAX_DB - METER_MIN_DB)) * 100;
  return Math.min(100, Math.max(0, pct));
}

/** Bar colour: "speak" while the gate is open (the voice passes), whatever the threshold marker says. */
export function meterTone(m: { open: boolean }): "speak" | "quiet" {
  return m.open ? "speak" : "quiet";
}

export function formatDb(db: number): string {
  const n = Math.round(db);
  return `${n < 0 ? "−" : ""}${Math.abs(n)} dB`;
}

/** A notice slot after the noise mode changed: the fallback notice is stale, any other stays. */
export function dropNoiseFallback(notice: string | null): string | null {
  return notice === copy.voiceSettings.noiseFallback ? null : notice;
}

/**
 * Calls `fn` on every save that changes `noiseMode` (synchronously, inside the save: before a
 * new mode is applied to a Mic, so a fallback that follows is not cleared by it).
 */
export function onNoiseModeChange(settings: Pick<SettingsStore, "get" | "subscribe">, fn: () => void): () => void {
  let mode = settings.get().noiseMode;
  return settings.subscribe(() => {
    const next = settings.get().noiseMode;
    if (next === mode) return;
    mode = next;
    fn();
  });
}

/**
 * Select options: "" is the system default (settings null). Chromium's "default" alias is
 * left out (that is what "" means); a saved device that is gone stays, marked.
 */
export function deviceOptions(devices: DeviceInfo[], kind: MediaDeviceKind, saved: string | null): DeviceOption[] {
  const list = devices.filter((d) => d.kind === kind && d.deviceId !== "default" && d.deviceId !== "");
  const unnamed = kind === "audiooutput" ? copy.voiceSettings.unnamedOutput : copy.voiceSettings.unnamedInput;
  const options: DeviceOption[] = [
    { value: "", label: copy.voiceSettings.systemDefault },
    ...list.map((d, i) => ({ value: d.deviceId, label: d.label || unnamed(i + 1) })),
  ];
  if (saved !== null && !list.some((d) => d.deviceId === saved)) {
    options.push({ value: saved, label: copy.voiceSettings.disconnected });
  }
  return options;
}

/**
 * The mic select's pick (`value` "" = "Padrão do sistema"): the id with its listed label, the label used to find the
 * device again after a re-plug under a new id. Re-picking the disconnected choice keeps its saved label.
 */
export function pickedInput<S extends Pick<Settings, "inputDeviceId" | "inputDeviceLabel">>(
  current: S,
  devices: DeviceInfo[],
  value: string,
): S {
  const id = value || null;
  if (id === null) return { ...current, inputDeviceId: null, inputDeviceLabel: null };
  const listed = devices.find((d) => d.kind === "audioinput" && d.deviceId === id)?.label || null;
  const label = listed ?? (id === current.inputDeviceId ? current.inputDeviceLabel : null);
  return { ...current, inputDeviceId: id, inputDeviceLabel: label };
}

export type PasswordForm = { current: string; next: string; confirm: string };

export function passwordFormError(f: PasswordForm): string | null {
  if (!f.current || !f.next || !f.confirm) return copy.account.missingFields;
  if (f.next !== f.confirm) return copy.account.mismatch;
  return null;
}

function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "kind" in e;
}

export function passwordErrorText(e: unknown): string {
  if (!isAppError(e)) return copy.errors.unknown("unknown");
  if (e.kind === "api" && e.code === "invalid_credentials") return copy.account.wrongCurrent;
  return messageFor(e);
}
