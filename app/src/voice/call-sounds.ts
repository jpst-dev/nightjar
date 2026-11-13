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
  | "shareStop"
  | "viewerJoin"
  | "viewerLeave";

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

/**
 * A share that appears this soon after its owner's otherJoin is the arrival itself: LiveKit emits a
 * participant before its publications, so "arrives sharing" takes two snapshots.
 */
export const JOIN_SHARE_MS = 2000;

/** Turns successive snapshots into the sounds to play. `base` is the last `connected` snapshot. */
export class CallSoundTracker {
  private base: SoundSnapshot | null = null;
  /** When each person's otherJoin played, for `JOIN_SHARE_MS`. */
  private joinedAt = new Map<number, number>();

  constructor(private readonly now: () => number = Date.now) {}

  update(s: SoundSnapshot): CallSound[] {
    if (s.status === "connecting" || s.status === "reconnecting") return [];
    if (s.status === "idle") {
      const out: CallSound[] = this.base !== null && s.dropped ? ["selfLeave"] : [];
      this.reset();
      return out;
    }
    const base = this.base;
    this.base = s;
    if (base === null || base.channelId !== s.channelId) {
      this.joinedAt.clear();
      return ["selfJoin"];
    }
    const t = this.now();
    const joined = added(s.others, base.others);
    const left = added(base.others, s.others);
    for (const id of left) this.joinedAt.delete(id);
    for (const id of joined) this.joinedAt.set(id, t);
    const justJoined = (id: number) => {
      const at = this.joinedAt.get(id);
      return at !== undefined && t - at < JOIN_SHARE_MS;
    };
    const out: CallSound[] = [];
    if (left.length > 0) out.push("otherLeave");
    if (joined.length > 0) out.push("otherJoin");
    if (added(base.sharing, s.sharing).some((id) => !left.includes(id))) out.push("shareStop");
    if (added(s.sharing, base.sharing).some((id) => !justJoined(id))) out.push("shareStart");
    return out;
  }

  /** The user left on purpose: call before `call.leave()` so the idle that follows plays nothing. */
  leaveByUser(): CallSound[] {
    const out: CallSound[] = this.base !== null ? ["selfLeave"] : [];
    this.reset();
    return out;
  }

  private reset() {
    this.base = null;
    this.joinedAt.clear();
  }
}

/** The sound for a mute/deafen change, or null when neither changed. */
export function audioSound(prev: Audio, next: Audio): CallSound | null {
  if (prev.deafened !== next.deafened) return next.deafened ? "deafen" : "undeafen";
  if (prev.micMuted !== next.micMuted) return next.micMuted ? "mute" : "unmute";
  return null;
}
