// Server moderation (admin server mute / deafen) as it affects my own audio controls.
import type { User } from "@api/User";
import { toggleDeafen, toggleMute, type Audio } from "./call-state";

export type ServerBlock = { mic: boolean; receive: boolean };

/** What the server forces on a person: a server deafen also blocks the mic. */
export function serverBlock(u: Pick<User, "server_muted" | "server_deafened"> | undefined): ServerBlock {
  if (!u) return { mic: false, receive: false };
  return { mic: u.server_muted || u.server_deafened, receive: u.server_deafened };
}

/** The one permission check for moderation in the app. */
export function canModerate(u: User): boolean {
  return u.is_admin;
}

export type EffectiveAudio = { micMuted: boolean; deafened: boolean; micLocked: boolean; audioLocked: boolean };

/** My own audio state with the server block laid over it. */
export function effectiveAudio(a: Audio, b: ServerBlock): EffectiveAudio {
  return {
    micMuted: a.micMuted || b.mic,
    deafened: a.deafened || b.receive,
    micLocked: b.mic,
    audioLocked: b.receive,
  };
}

/** A mute/deafen toggle is ignored while the matching control is locked by the server. */
export function guardToggle(a: Audio, b: ServerBlock, kind: "mute" | "deafen"): Audio {
  if (kind === "mute") return b.mic ? a : toggleMute(a);
  return b.receive ? a : toggleDeafen(a);
}
