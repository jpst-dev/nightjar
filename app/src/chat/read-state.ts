// Read positions, unread state and the in-call chat dot (spec "Read state and indicators"), plus
// the read poster that sends my read position to the server. Pure except for the poster's timers.

import type { TimerLike } from "../lib/ws";
import type { ServerState } from "../state/reducer";

export type ReadState = Pick<ServerState, "reads" | "latest">;

/** My read position in a channel. Missing means read: up to its newest message, or 0. */
export function readPosition(s: ReadState, channelId: number): number {
  return s.reads.get(channelId) ?? s.latest.get(channelId) ?? 0;
}

export function hasUnread(s: ReadState, channelId: number): boolean {
  return (s.latest.get(channelId) ?? 0) > readPosition(s, channelId);
}

/** The dot on my room's chat button: in a call, my room's chat not the visible one, and unread in it. */
export function callChatDot(s: ReadState, myRoomId: number | null, myRoomChatOpen: boolean): boolean {
  return myRoomId !== null && !myRoomChatOpen && hasUnread(s, myRoomId);
}

/**
 * The dot on a text channel's row: unread, unless this is the channel on screen and its chat counts as read
 * (`shownAndRead`), so the dot does not blink on each new message before the read is posted.
 */
export function textChannelDot(s: ReadState, channelId: number, shownAndRead: boolean): boolean {
  return !shownAndRead && hasUnread(s, channelId);
}

/** A chat counts as read when it is visible, the window is not hidden and the list is at its end. */
export function countsAsRead(v: { chatVisible: boolean; windowHidden: boolean; atEnd: boolean }): boolean {
  return v.chatVisible && !v.windowHidden && v.atEnd;
}

export interface ReadPosterOptions {
  post: (channelId: number, id: number) => Promise<void>;
  timers?: TimerLike;
  intervalMs?: number;
}

export interface ReadPoster {
  /** The newest id the user has seen in a channel. */
  seen(channelId: number, id: number): void;
  /** Posts every pending id now (on close). */
  flush(): void;
  /** Cancels the timers without posting. */
  dispose(): void;
}

const defaultTimers: TimerLike = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

type Slot = { posted: number; pending: number | null; timer: unknown };

/**
 * Leading + trailing per channel: the first `seen` posts at once; later ones within `intervalMs` become one
 * post of the highest id when the window ends (which opens a new window). Never posts an id at or below the
 * last posted one. A failed post is dropped: the next higher id posts.
 */
export function createReadPoster(opts: ReadPosterOptions): ReadPoster {
  const timers = opts.timers ?? defaultTimers;
  const intervalMs = opts.intervalMs ?? 2000;
  const slots = new Map<number, Slot>();
  let disposed = false;

  function send(channelId: number, slot: Slot, id: number): void {
    slot.posted = id;
    slot.pending = null;
    try {
      opts.post(channelId, id).catch(() => {});
    } catch {
      // A throwing post is treated like a rejected one.
    }
  }

  function openWindow(channelId: number, slot: Slot): void {
    slot.timer = timers.setTimeout(() => {
      slot.timer = null;
      if (slot.pending !== null) {
        send(channelId, slot, slot.pending);
        openWindow(channelId, slot);
      }
    }, intervalMs);
  }

  return {
    seen(channelId, id) {
      if (disposed) return;
      let slot = slots.get(channelId);
      if (!slot) {
        slot = { posted: 0, pending: null, timer: null };
        slots.set(channelId, slot);
      }
      if (id <= Math.max(slot.posted, slot.pending ?? 0)) return;
      if (slot.timer !== null) {
        slot.pending = id;
        return;
      }
      send(channelId, slot, id);
      openWindow(channelId, slot);
    },
    flush() {
      for (const [channelId, slot] of slots) {
        if (slot.pending === null) continue;
        if (slot.timer !== null) timers.clearTimeout(slot.timer);
        slot.timer = null;
        send(channelId, slot, slot.pending);
      }
    },
    dispose() {
      disposed = true;
      for (const slot of slots.values()) if (slot.timer !== null) timers.clearTimeout(slot.timer);
      slots.clear();
    },
  };
}
