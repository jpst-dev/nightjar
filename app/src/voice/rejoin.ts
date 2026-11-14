import type { DropReason } from "./call-state";
import type { CallStatus } from "./room";

/** From the drop: an attempt starts only before this; one in flight at the deadline may finish. */
export const REJOIN_WINDOW_MS = 120000;
/** The wait before the first attempt, then after each failed one; the last repeats. */
export const REJOIN_DELAYS_MS = [1000, 2000, 4000, 8000, 15000] as const;
/** A drop this soon after a successful rejoin keeps the earlier deadline (a flapping server gives up). */
export const STABLE_MS = 30000;
/** While in a call, Shell notes "alive" this often. */
export const ALIVE_TICK_MS = 10000;
/** A drop seen this long after the last "alive" is a PC that slept (or a frozen app): no rejoin. */
export const SLEEP_GAP_MS = 90000;

export type RejoinReason = "server-restart" | "reconnect-failed";

export function rejoinable(r: DropReason): r is RejoinReason {
  return r === "server-restart" || r === "reconnect-failed";
}

export type RejoinView =
  | { phase: "off" }
  | { phase: "waiting"; channelId: number; reason: RejoinReason; deadline: number; nextAt: number }
  | { phase: "joining"; channelId: number; reason: RejoinReason; deadline: number }
  | { phase: "gave-up"; channelId: number; reason: RejoinReason; why: "timeout" | "channel-gone" };

export type AttemptOutcome = "joined" | "retry" | "refused" | "superseded";

/** The part of a `CallView` the rejoin reads. */
export type CallEnd = { status: CallStatus; channelId: number | null; lastDrop: DropReason | null };

/** A call that had been connected (or reconnecting) ended on its own. */
export function dropOf(prev: CallEnd, next: CallEnd): { channelId: number; reason: DropReason } | null {
  if (prev.status !== "connected" && prev.status !== "reconnecting") return null;
  if (prev.channelId === null || next.status !== "idle" || next.lastDrop === null) return null;
  return { channelId: prev.channelId, reason: next.lastDrop };
}

/** A resolved `Call.join` of an attempt: joined, dropped before connecting, or replaced by another join. */
export function joinOutcome(now: CallEnd, channelId: number): AttemptOutcome {
  if (now.status === "connected" && now.channelId === channelId) return "joined";
  if (now.lastDrop !== null) return rejoinable(now.lastDrop) ? "retry" : "refused";
  return "superseded";
}

/** A rejected `Call.join` of an attempt. Not an app error (a LiveKit connect failure, an `Error`) is retried. */
export function joinErrorOutcome(e: unknown): "retry" | "refused" {
  if (typeof e !== "object" || e === null || !("kind" in e)) return "retry";
  const kind = (e as { kind: unknown }).kind;
  if (kind === "unreachable") return "retry";
  if (kind === "unauthorized") return "refused";
  if (kind === "api") {
    const status = (e as { status?: unknown }).status;
    return typeof status === "number" && (status >= 500 || status === 429) ? "retry" : "refused";
  }
  return "retry";
}

/**
 * When to go back to the room after a drop, and what to show. Pure: an injected clock and no timers; the
 * caller sets one timer on `wakeAt()`, calls `tick()` then, and reports each attempt with `attemptEnded()`.
 */
export class RejoinPolicy {
  private v: RejoinView = { phase: "off" };
  private online = false;
  private lastAlive: number | null = null;
  private failures = 0;
  /** The last successful rejoin and its chain's deadline. */
  private joined: { at: number; deadline: number } | null = null;
  private listeners = new Set<() => void>();

  constructor(private now: () => number) {}

  get view(): RejoinView {
    return this.v;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  alive(): void {
    this.lastAlive = this.now();
  }

  dropped(channelId: number, reason: DropReason): void {
    const now = this.now();
    if (!rejoinable(reason)) {
      this.set({ phase: "off" });
      return;
    }
    if (this.v.phase === "joining") {
      this.failed(now);
      return;
    }
    if (this.lastAlive !== null && now - this.lastAlive > SLEEP_GAP_MS) {
      this.set({ phase: "off" });
      return;
    }
    const keep = this.joined !== null && now - this.joined.at < STABLE_MS;
    const deadline = keep ? this.joined!.deadline : now + REJOIN_WINDOW_MS;
    this.failures = 0;
    this.set({ phase: "waiting", channelId, reason, deadline, nextAt: now + REJOIN_DELAYS_MS[0] });
  }

  setOnline(online: boolean): void {
    if (online === this.online) return;
    this.online = online;
    const v = this.v;
    if (v.phase !== "waiting") return;
    this.set(online ? { ...v, nextAt: Math.min(v.nextAt, this.now()) } : { ...v });
  }

  wakeAt(): number | null {
    const v = this.v;
    if (v.phase !== "waiting") return null;
    return this.online ? Math.min(v.nextAt, v.deadline) : v.deadline;
  }

  /** The room to join now, or null. */
  tick(isVoiceRoom: (id: number) => boolean): number | null {
    const v = this.v;
    if (v.phase !== "waiting") return null;
    const now = this.now();
    if (now >= v.deadline) {
      this.set({ phase: "gave-up", channelId: v.channelId, reason: v.reason, why: "timeout" });
      return null;
    }
    if (!this.online || now < v.nextAt) return null;
    if (!isVoiceRoom(v.channelId)) {
      this.set({ phase: "gave-up", channelId: v.channelId, reason: v.reason, why: "channel-gone" });
      return null;
    }
    this.set({ phase: "joining", channelId: v.channelId, reason: v.reason, deadline: v.deadline });
    return v.channelId;
  }

  attemptEnded(o: AttemptOutcome): void {
    const v = this.v;
    if (v.phase !== "joining") return;
    const now = this.now();
    if (o === "joined") {
      this.joined = { at: now, deadline: v.deadline };
      this.set({ phase: "off" });
    } else if (o === "retry") {
      this.failed(now);
    } else {
      this.set({ phase: "off" });
    }
  }

  cancel(): void {
    if (this.v.phase !== "off") this.set({ phase: "off" });
  }

  private failed(now: number): void {
    const v = this.v;
    if (v.phase !== "joining") return;
    if (now >= v.deadline) {
      this.set({ phase: "gave-up", channelId: v.channelId, reason: v.reason, why: "timeout" });
      return;
    }
    this.failures += 1;
    const delay = REJOIN_DELAYS_MS[Math.min(this.failures, REJOIN_DELAYS_MS.length - 1)]!;
    this.set({ phase: "waiting", channelId: v.channelId, reason: v.reason, deadline: v.deadline, nextAt: now + delay });
  }

  private set(v: RejoinView): void {
    if (v.phase === "off" && this.v.phase === "off") return;
    this.v = v;
    for (const fn of [...this.listeners]) fn();
  }
}
