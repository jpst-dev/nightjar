// Server moderation (admin server mute / deafen) as it affects my own audio controls.
import type { User } from "@api/User";
import { toggleDeafen, toggleMute, type Audio } from "./call-state";

export type ServerBlock = { mic: boolean; receive: boolean };

/** What the server forces on a person: a server deafen also blocks the mic. An older
 *  server sends neither flag, so both are coerced to real booleans. */
export function serverBlock(u: Pick<User, "server_muted" | "server_deafened"> | undefined): ServerBlock {
  if (!u) return { mic: false, receive: false };
  const muted = u.server_muted === true;
  const deafened = u.server_deafened === true;
  return { mic: muted || deafened, receive: deafened };
}

/** The one permission check for moderation in the app. */
export function canModerate(u: User): boolean {
  return u.is_admin;
}

export type EffectiveAudio = {
  micMuted: boolean;
  deafened: boolean;
  micLocked: boolean;
  audioLocked: boolean;
  /** No Mic in the call (listen-only) and the server does not lock it: a click retries. */
  micMissing: boolean;
};

/**
 * My own audio state with the server block and a missing mic (`noMic`, listen-only) laid over it.
 * The person's own choice (`a`) is never changed by either.
 */
export function effectiveAudio(a: Audio, b: ServerBlock, noMic = false): EffectiveAudio {
  return {
    micMuted: a.micMuted || b.mic || noMic,
    deafened: a.deafened || b.receive,
    micLocked: b.mic,
    audioLocked: b.receive,
    micMissing: noMic && !b.mic,
  };
}

/** A mute/deafen toggle is ignored while the matching control is locked by the server. */
export function guardToggle(a: Audio, b: ServerBlock, kind: "mute" | "deafen"): Audio {
  if (kind === "mute") return b.mic ? a : toggleMute(a);
  return b.receive ? a : toggleDeafen(a);
}
