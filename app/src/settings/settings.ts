import type { ShareCodec } from "@api/ShareCodec";
import { sameBinding } from "../voice/ptt";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type NoiseMode = "off" | "standard" | "strong";

/** The call sounds' type: "madeira" is the marimba alone, "poleiro" adds a short chirp at the end. */
export type CallSoundKind = "madeira" | "poleiro";

/** Push-to-talk binding; same JSON shape as the Rust side (`vk` is a Windows virtual-key code, 1-255). */
export type PttBinding = { kind: "key"; vk: number } | { kind: "mouse"; button: "x1" | "x2" | "middle" };

/** What a key can be bound to: push-to-talk, or the mute or deafen hotkey. A key has at most one. */
export type KeySlot = "ptt" | "mute" | "deafen";

export type Settings = {
  serverUrl: string | null;
  inputDeviceId: string | null;
  /** The chosen input's label, saved with the pick: finds it again after a re-plug under a new id. */
  inputDeviceLabel: string | null;
  outputDeviceId: string | null;
  gateMode: "auto" | "manual";
  manualThresholdDb: number;
  micGainPct: number;
  autoGainControl: boolean;
  echoCancellation: boolean;
  /** "standard" = WebView2's own NS; "strong" = RNNoise (capture NS off); "off" = neither. */
  noiseMode: NoiseMode;
  /** Screen-share codec chosen by the user; null follows the server's default. */
  shareCodec: ShareCodec | null;
  pttEnabled: boolean;
  pttBinding: PttBinding | null;
  /** How long the mic stays open after the push-to-talk key is released (0-1000 ms). */
  pttReleaseMs: number;
  closeToTray: boolean;
  /** My room's chat open (true) or minimized when a call starts: the last choice, one value for all rooms. */
  chatOpenInCall: boolean;
  /** The people column open (true) or hidden beside the stage: the last choice, one value on this PC. */
  peopleOpen: boolean;
  /** Short tones in a call: joins and leaves (mine and others'), my mute/deafen, and others' screen shares. */
  callSounds: boolean;
  /** Volume of those tones, 0-100 %. */
  callSoundsVolume: number;
  /** Which sound those tones use. */
  callSoundsKind: CallSoundKind;
  /** Global key that toggles the mic mute during a call (the mic button); null = none. */
  hotkeyMute: PttBinding | null;
  /** Global key that toggles deafen during a call (the audio button); null = none. */
  hotkeyDeafen: PttBinding | null;
};

export type Session = { serverUrl: string; token: string; userId: number };

export const defaultSettings: Settings = {
  serverUrl: null,
  inputDeviceId: null,
  inputDeviceLabel: null,
  outputDeviceId: null,
  gateMode: "auto",
  manualThresholdDb: -50,
  micGainPct: 100,
  autoGainControl: true,
  echoCancellation: true,
  noiseMode: "standard",
  shareCodec: null,
  pttEnabled: false,
  pttBinding: null,
  pttReleaseMs: 200,
  closeToTray: true,
  // The first call starts with the chat minimized.
  chatOpenInCall: false,
  // Open on first run.
  peopleOpen: true,
  callSounds: true,
  callSoundsVolume: 50,
  callSoundsKind: "madeira",
  hotkeyMute: null,
  hotkeyDeafen: null,
};

const SETTINGS_KEY = "settings.v1";
const SESSION_KEY = "session.v1";

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function num(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === "number" && Number.isFinite(v) ? clamp(v, min, max) : fallback;
}

function str(v: unknown, fallback: string | null): string | null {
  return v === null || typeof v === "string" ? v : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

/** The capture's own noise suppression (getUserMedia): only in "standard" mode. */
export function captureNoiseSuppression(s: Settings): boolean {
  return s.noiseMode === "standard";
}

/** `noiseMode`, or for settings saved before it existed, the old `noiseSuppression` toggle. */
function noiseModeOf(r: Record<string, unknown>, fallback: NoiseMode): NoiseMode {
  if (r.noiseMode === "off" || r.noiseMode === "standard" || r.noiseMode === "strong") return r.noiseMode;
  if (typeof r.noiseSuppression === "boolean") return r.noiseSuppression ? "standard" : "off";
  return fallback;
}

function pttBindingOf(v: unknown): PttBinding | null {
  if (typeof v !== "object" || v === null) return null;
  const b = v as Record<string, unknown>;
  if (b.kind === "key" && typeof b.vk === "number" && Number.isInteger(b.vk) && b.vk >= 1 && b.vk <= 255) {
    return { kind: "key", vk: b.vk };
  }
  if (b.kind === "mouse" && (b.button === "x1" || b.button === "x2" || b.button === "middle")) {
    return { kind: "mouse", button: b.button };
  }
  return null;
}

/** The binding of a slot (push-to-talk's counts while it is off: its key is kept). */
function slotBinding(s: Settings, slot: KeySlot): PttBinding | null {
  if (slot === "ptt") return s.pttBinding;
  return slot === "mute" ? s.hotkeyMute : s.hotkeyDeafen;
}

/** The other slot that already uses `binding`, if any; `slot` itself does not count. */
export function bindingOwner(s: Settings, binding: PttBinding, slot: KeySlot): KeySlot | null {
  for (const other of ["ptt", "mute", "deafen"] as const) {
    if (other !== slot && sameBinding(slotBinding(s, other), binding)) return other;
  }
  return null;
}

/** What a capture's key does to the settings: saved in its slot, or refused because another slot has it. */
export type KeyAssignment = { settings: Settings } | { inUse: KeySlot };

/**
 * A key chosen in "Definir tecla" for `slot`. A key push-to-talk or a hotkey already uses is refused and nothing is
 * saved; push-to-talk's own capture also turns push-to-talk on.
 */
export function assignKey(s: Settings, slot: KeySlot, binding: PttBinding): KeyAssignment {
  const inUse = bindingOwner(s, binding, slot);
  if (inUse) return { inUse };
  if (slot === "ptt") return { settings: { ...s, pttEnabled: true, pttBinding: binding } };
  if (sameBinding(slotBinding(s, slot), binding)) return { settings: s };
  return { settings: slot === "mute" ? { ...s, hotkeyMute: binding } : { ...s, hotkeyDeafen: binding } };
}

/** A hotkey on a key an earlier slot (push-to-talk, then mute) already uses is dropped; `s` itself when none is. */
function withoutConflicts(s: Settings): Settings {
  const hotkeyMute = s.hotkeyMute && sameBinding(s.hotkeyMute, s.pttBinding) ? null : s.hotkeyMute;
  const taken = [s.pttBinding, hotkeyMute];
  const hotkeyDeafen = s.hotkeyDeafen && taken.some((b) => sameBinding(b, s.hotkeyDeafen)) ? null : s.hotkeyDeafen;
  if (hotkeyMute === s.hotkeyMute && hotkeyDeafen === s.hotkeyDeafen) return s;
  return { ...s, hotkeyMute, hotkeyDeafen };
}

function readJson(storage: StorageLike, key: string): unknown {
  try {
    const raw = storage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function loadSettings(storage: StorageLike): Settings {
  const d = defaultSettings;
  const raw = readJson(storage, SETTINGS_KEY);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ...d };
  const r = raw as Record<string, unknown>;
  return withoutConflicts({
    serverUrl: str(r.serverUrl, d.serverUrl),
    inputDeviceId: str(r.inputDeviceId, d.inputDeviceId),
    inputDeviceLabel: str(r.inputDeviceLabel, d.inputDeviceLabel),
    outputDeviceId: str(r.outputDeviceId, d.outputDeviceId),
    gateMode: r.gateMode === "auto" || r.gateMode === "manual" ? r.gateMode : d.gateMode,
    manualThresholdDb: num(r.manualThresholdDb, d.manualThresholdDb, -80, -10),
    micGainPct: num(r.micGainPct, d.micGainPct, 0, 200),
    autoGainControl: bool(r.autoGainControl, d.autoGainControl),
    echoCancellation: bool(r.echoCancellation, d.echoCancellation),
    noiseMode: noiseModeOf(r, d.noiseMode),
    shareCodec: r.shareCodec === "av1" || r.shareCodec === "h264" ? r.shareCodec : d.shareCodec,
    pttEnabled: bool(r.pttEnabled, d.pttEnabled),
    pttBinding: pttBindingOf(r.pttBinding),
    pttReleaseMs: num(r.pttReleaseMs, d.pttReleaseMs, 0, 1000),
    closeToTray: bool(r.closeToTray, d.closeToTray),
    chatOpenInCall: bool(r.chatOpenInCall, d.chatOpenInCall),
    peopleOpen: bool(r.peopleOpen, d.peopleOpen),
    callSounds: bool(r.callSounds, d.callSounds),
    callSoundsVolume: Math.round(num(r.callSoundsVolume, d.callSoundsVolume, 0, 100)),
    callSoundsKind: r.callSoundsKind === "madeira" || r.callSoundsKind === "poleiro" ? r.callSoundsKind : d.callSoundsKind,
    hotkeyMute: pttBindingOf(r.hotkeyMute),
    hotkeyDeafen: pttBindingOf(r.hotkeyDeafen),
  });
}

/** Writes never throw into the UI: a full or blocked storage is logged and ignored. */
export function safeSetItem(storage: StorageLike, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch (e) {
    console.error(`storage: could not save ${key}`, e);
  }
}

export function saveSettings(storage: StorageLike, s: Settings): void {
  safeSetItem(storage, SETTINGS_KEY, JSON.stringify(s));
}

/** Settings shared by the shell and the settings dialog: one writer path, change notices. */
export type SettingsStore = { get(): Settings; save(s: Settings): void; subscribe(fn: () => void): () => void };

/** Loads once; `save` persists and notifies. Nothing else may write settings.v1 while it lives. */
export function createSettingsStore(storage: StorageLike): SettingsStore {
  let value = loadSettings(storage);
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    save(s) {
      // A key is never kept in two slots, whatever path the save came from.
      value = withoutConflicts(s);
      saveSettings(storage, value);
      for (const fn of [...listeners]) fn();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

/** Clamps to 0-200 (integer). Turns AGC off when the gain leaves 100 and AGC was on. */
export function setMicGain(
  s: Settings,
  pct: number,
): { settings: Settings; agcTurnedOff: boolean } {
  const micGainPct = Math.round(clamp(Number.isFinite(pct) ? pct : 100, 0, 200));
  const agcTurnedOff = micGainPct !== 100 && s.autoGainControl;
  return {
    settings: {
      ...s,
      micGainPct,
      autoGainControl: agcTurnedOff ? false : s.autoGainControl,
    },
    agcTurnedOff,
  };
}

/** The release time the slider writes: whole milliseconds, 0-1000 (a bad value keeps the old one). */
export function setPttRelease(s: Settings, ms: number): Settings {
  const pttReleaseMs = Number.isFinite(ms) ? Math.round(clamp(ms, 0, 1000)) : s.pttReleaseMs;
  return { ...s, pttReleaseMs };
}

/** The call-sound volume the slider writes: whole percent, 0-100 (a bad value keeps the old one). */
export function setCallSoundsVolume(s: Settings, pct: number): Settings {
  const callSoundsVolume = Number.isFinite(pct) ? Math.round(clamp(pct, 0, 100)) : s.callSoundsVolume;
  return { ...s, callSoundsVolume };
}

export function loadSession(storage: StorageLike): Session | null {
  const raw = readJson(storage, SESSION_KEY);
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.serverUrl !== "string" ||
    typeof r.token !== "string" ||
    typeof r.userId !== "number" ||
    !Number.isInteger(r.userId)
  ) {
    return null;
  }
  return { serverUrl: r.serverUrl, token: r.token, userId: r.userId };
}

export function saveSession(storage: StorageLike, s: Session): void {
  safeSetItem(storage, SESSION_KEY, JSON.stringify(s));
}

export function clearSession(storage: StorageLike): void {
  storage.removeItem(SESSION_KEY);
}
