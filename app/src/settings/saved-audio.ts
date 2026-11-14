import type { Audio } from "../voice/call-state";
import { safeSetItem, type StorageLike } from "./settings";

/** The person's own mute and deafen (never the effective state), global: the mic and speakers are this PC's. */
export const AUDIO_KEY = "audio.v1";

function readRaw(storage: StorageLike): Record<string, unknown> {
  try {
    const raw = storage.getItem(AUDIO_KEY);
    const v: unknown = raw === null ? null : JSON.parse(raw);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The saved state; anything invalid is unmuted. Deafened implies muted; not deafened clears `mutedBeforeDeafen`. */
export function loadAudio(storage: StorageLike): Audio {
  const r = readRaw(storage);
  const flag = (k: string) => r[k] === true;
  const deafened = flag("deafened");
  return {
    micMuted: deafened || flag("micMuted"),
    deafened,
    mutedBeforeDeafen: deafened && flag("mutedBeforeDeafen"),
  };
}

export function saveAudio(storage: StorageLike, a: Audio): void {
  const { micMuted, deafened, mutedBeforeDeafen } = a;
  safeSetItem(storage, AUDIO_KEY, JSON.stringify({ micMuted, deafened, mutedBeforeDeafen }));
}
