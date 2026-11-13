import type { Audio } from "./call-state";
import type { CallStatus, CallView } from "./room";

export type CallSound =
  | "selfJoin"
  | "selfLeave"
  | "otherJoin"
  | "otherLeave"
  | "mute"
  | "unmute"
  | "deafen"
  | "undeafen"
  | "shareStart"
  | "shareStop";

/** What the sound logic needs from a `CallView`; the local user is excluded from both sets. */
export type SoundSnapshot = {
  channelId: number | null;
  status: CallStatus;
  others: ReadonlySet<number>;
  sharing: ReadonlySet<number>;
  /** The call ended without being asked to. */
  dropped: boolean;
};

/** Reduce a call view to a sound snapshot (everyone but `meId`). */
export function snapshotOf(view: CallView, meId: number): SoundSnapshot {
  const others = new Set<number>();
  const sharing = new Set<number>();
  for (const [id, p] of view.participants) {
    if (id === meId) continue;
    others.add(id);
    if (p.sharing) sharing.add(id);
  }
  return { channelId: view.channelId, status: view.status, others, sharing, dropped: view.lastDrop !== null };
}

function added(next: ReadonlySet<number>, prev: ReadonlySet<number>): number[] {
  return [...next].filter((id) => !prev.has(id));
}

/** Turns successive snapshots into the sounds to play. `base` is the last `connected` snapshot. */
export class CallSoundTracker {
  private base: SoundSnapshot | null = null;

  update(s: SoundSnapshot): CallSound[] {
    if (s.status === "connecting" || s.status === "reconnecting") return [];
    if (s.status === "idle") {
      const out: CallSound[] = this.base !== null && s.dropped ? ["selfLeave"] : [];
      this.base = null;
      return out;
    }
    const base = this.base;
    this.base = s;
    if (base === null || base.channelId !== s.channelId) return ["selfJoin"];
    const joined = added(s.others, base.others);
    const left = added(base.others, s.others);
    const out: CallSound[] = [];
    if (left.length > 0) out.push("otherLeave");
    if (joined.length > 0) out.push("otherJoin");
    if (added(base.sharing, s.sharing).some((id) => !left.includes(id))) out.push("shareStop");
    if (added(s.sharing, base.sharing).some((id) => !joined.includes(id))) out.push("shareStart");
    return out;
  }

  /** The user left on purpose: call before `call.leave()` so the idle that follows plays nothing. */
  leaveByUser(): CallSound[] {
    const out: CallSound[] = this.base !== null ? ["selfLeave"] : [];
    this.base = null;
    return out;
  }
}

/** The sound for a mute/deafen change, or null when neither changed. */
export function audioSound(prev: Audio, next: Audio): CallSound | null {
  if (prev.deafened !== next.deafened) return next.deafened ? "deafen" : "undeafen";
  if (prev.micMuted !== next.micMuted) return next.micMuted ? "mute" : "unmute";
  return null;
}
