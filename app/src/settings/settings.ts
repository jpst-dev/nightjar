import type { ShareCodec } from "@api/ShareCodec";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type Settings = {
  serverUrl: string | null;
  inputDeviceId: string | null;
  outputDeviceId: string | null;
  gateMode: "auto" | "manual";
  manualThresholdDb: number;
  micGainPct: number;
  autoGainControl: boolean;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  /** Screen-share codec chosen by the user; null follows the server's default. */
  shareCodec: ShareCodec | null;
};

export type Session = { serverUrl: string; token: string; userId: number };

export const defaultSettings: Settings = {
  serverUrl: null,
  inputDeviceId: null,
  outputDeviceId: null,
  gateMode: "auto",
  manualThresholdDb: -50,
  micGainPct: 100,
  autoGainControl: true,
  echoCancellation: true,
  noiseSuppression: true,
  shareCodec: null,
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
  return {
    serverUrl: str(r.serverUrl, d.serverUrl),
    inputDeviceId: str(r.inputDeviceId, d.inputDeviceId),
    outputDeviceId: str(r.outputDeviceId, d.outputDeviceId),
    gateMode: r.gateMode === "auto" || r.gateMode === "manual" ? r.gateMode : d.gateMode,
    manualThresholdDb: num(r.manualThresholdDb, d.manualThresholdDb, -80, -10),
    micGainPct: num(r.micGainPct, d.micGainPct, 0, 200),
    autoGainControl: bool(r.autoGainControl, d.autoGainControl),
    echoCancellation: bool(r.echoCancellation, d.echoCancellation),
    noiseSuppression: bool(r.noiseSuppression, d.noiseSuppression),
    shareCodec: r.shareCodec === "av1" || r.shareCodec === "h264" ? r.shareCodec : d.shareCodec,
  };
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
      value = s;
      saveSettings(storage, s);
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
