import { describe, expect, it } from "vitest";
import type { Channel, ServerMessage, ShareSettings, User } from "@api/index";
import type { TimerLike } from "../lib/ws";
import { reduce } from "../state/reducer";
import {
  callChatBadge,
  callChatDot,
  countLabel,
  countsAsRead,
  createReadPoster,
  hasUnread,
  mentionCount,
  readPosition,
  textChannelDot,
  type CountState,
  type ReadState,
} from "./read-state";

const ROOM = 10;
const OTHER_ROOM = 11;

function reads(r: Record<number, number>, latest: Record<number, number>): ReadState {
  const toMap = (o: Record<number, number>) => new Map(Object.entries(o).map(([k, v]) => [Number(k), v] as const));
  return { reads: toMap(r), latest: toMap(latest) };
}

const user = (id: number, username: string): User => ({ id, username, is_admin: false, server_muted: false, server_deafened: false, disabled: false, display_name: null, avatar: null });
const channel = (id: number): Channel => ({ id, kind: "voice", name: `c${id}`, position: id });

function fakeTimers() {
  let nextId = 1;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const timers: TimerLike = {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      pending.delete(id as number);
    },
  };
  return {
    timers,
    pending,
    delays: () => [...pending.values()].map((p) => p.ms),
    fire() {
      const [id, t] = [...pending.entries()][0]!;
      pending.delete(id);
      t.fn();
    },
  };
}

function poster(result: (channelId: number, id: number) => Promise<void> = () => Promise.resolve()) {
  const t = fakeTimers();
  const posts: [number, number][] = [];
  const p = createReadPoster({
    post: (channelId, id) => {
      posts.push([channelId, id]);
      return result(channelId, id);
    },
    timers: t.timers,
  });
  return { t, posts, p };
}

describe("read position and unread", () => {
  it("missing_read_position_means_read", () => {
    const s = reads({}, { [ROOM]: 8 });
    expect(readPosition(s, ROOM)).toBe(8);
    expect(hasUnread(s, ROOM)).toBe(false);
    expect(readPosition(s, OTHER_ROOM)).toBe(0);
    expect(hasUnread(s, OTHER_ROOM)).toBe(false);
    const saved = reads({ [ROOM]: 5 }, { [ROOM]: 8 });
    expect(readPosition(saved, ROOM)).toBe(5);
    expect(hasUnread(saved, ROOM)).toBe(true);
  });

  it("no_dot_from_history_before_any_saved_position", () => {
    const s = reduce(null, {
      type: "hello_ok",
      api_version: 1,
      user: user(1, "ana"),
      users: [user(1, "ana"), user(2, "bia")],
      channels: [channel(ROOM)],
      voice: [],
      share: {} as ShareSettings,
      reads: [],
      latest: [{ channel_id: ROOM, message_id: 8 }],
      mentions: [],
      muted: [],
      status: "online",
      presence: [],
      server: { name: null, icon: null },
      share_viewers: [],
    } as ServerMessage)!;
    expect(callChatDot(s, ROOM, false)).toBe(false);
    // Only what arrives after it counts.
    const next = reduce(s, {
      type: "message_created",
      message: { id: 9, channel_id: ROOM, author_id: 2, client_id: "c9", body: "oi", created_at: 0 },
    } as ServerMessage)!;
    expect(callChatDot(next, ROOM, false)).toBe(true);
  });
});

describe("in-call dot", () => {
  it("dot_lights_for_unread_in_my_room_when_its_chat_is_not_visible", () => {
    const s = reads({ [ROOM]: 5, [OTHER_ROOM]: 1 }, { [ROOM]: 8, [OTHER_ROOM]: 3 });
    expect(callChatDot(s, ROOM, false)).toBe(true);
    expect(callChatDot(s, ROOM, true)).toBe(false);
    const myRoomRead = reads({ [ROOM]: 8, [OTHER_ROOM]: 1 }, { [ROOM]: 8, [OTHER_ROOM]: 3 });
    expect(callChatDot(myRoomRead, ROOM, false)).toBe(false);
  });

  it("dot_lights_on_join_for_messages_from_before_joining", () => {
    const s = reads({ [ROOM]: 5 }, { [ROOM]: 8 });
    expect(callChatDot(s, null, false)).toBe(false);
    expect(callChatDot(s, ROOM, false)).toBe(true);
  });

  it("no_dot_after_the_newest_unread_message_is_deleted", () => {
    let s = reduce(null, {
      type: "hello_ok",
      api_version: 1,
      user: user(1, "ana"),
      users: [user(1, "ana"), user(2, "bia")],
      channels: [channel(ROOM)],
      voice: [],
      share: {} as ShareSettings,
      reads: [{ channel_id: ROOM, last_read_message_id: 9 }],
      latest: [{ channel_id: ROOM, message_id: 9 }],
      mentions: [],
      muted: [],
      status: "online",
      presence: [],
      server: { name: null, icon: null },
      share_viewers: [],
    } as ServerMessage)!;
    s = reduce(s, {
      type: "message_created",
      message: { id: 10, channel_id: ROOM, author_id: 2, client_id: "c10", body: "ops", created_at: 0 },
    } as ServerMessage)!;
    expect(callChatDot(s, ROOM, false)).toBe(true);
    s = reduce(s, { type: "message_deleted", channel_id: ROOM, message_id: 10, latest_message_id: 9 })!;
    expect(callChatDot(s, ROOM, false)).toBe(false);
  });

  it("no_dot_out_of_a_call", () => {
    const s = reads({ [ROOM]: 0, [OTHER_ROOM]: 0 }, { [ROOM]: 8, [OTHER_ROOM]: 3 });
    expect(callChatDot(s, null, false)).toBe(false);
    expect(callChatDot(s, null, true)).toBe(false);
  });
});

describe("text channel dot", () => {
  const TEXT = 7;

  it("text_dot_on_the_shown_channel_follows_counts_as_read", () => {
    const s = reads({ [TEXT]: 3 }, { [TEXT]: 6 });
    // Shown and counting as read: no dot, even before the read is posted.
    expect(textChannelDot(s, TEXT, true)).toBe(false);
    // Shown but scrolled up or the window hidden: the dot.
    expect(textChannelDot(s, TEXT, false)).toBe(true);
    expect(textChannelDot(reads({ [TEXT]: 6 }, { [TEXT]: 6 }), TEXT, false)).toBe(false);
  });

  it("text_channel_without_read_position_has_no_dot", () => {
    const s = reads({}, { [TEXT]: 6 });
    expect(textChannelDot(s, TEXT, false)).toBe(false);
  });
});

describe("read poster", () => {
  it("poster_posts_at_most_every_two_seconds", () => {
    const { t, posts, p } = poster();
    p.seen(ROOM, 1);
    expect(posts).toEqual([[ROOM, 1]]);
    expect(t.delays()).toEqual([2000]);
    p.seen(ROOM, 2);
    p.seen(ROOM, 3);
    expect(posts).toEqual([[ROOM, 1]]);
    // Another channel has its own window.
    p.seen(OTHER_ROOM, 7);
    expect(posts).toEqual([
      [ROOM, 1],
      [OTHER_ROOM, 7],
    ]);
    t.fire();
    expect(posts.slice(2)).toEqual([[ROOM, 3]]);
    // The trailing post opens a new window.
    p.seen(ROOM, 4);
    expect(posts.length).toBe(3);
    t.fire(); // OTHER_ROOM: nothing pending
    expect(posts.length).toBe(3);
    t.fire();
    expect(posts.slice(3)).toEqual([[ROOM, 4]]);
    t.fire(); // nothing pending: the window closes
    expect(t.pending.size).toBe(0);
    p.seen(ROOM, 5);
    expect(posts.slice(4)).toEqual([[ROOM, 5]]);
  });

  it("poster_never_goes_backwards", async () => {
    const { t, posts, p } = poster((_ch, id) => (id === 6 ? Promise.reject(new Error("offline")) : Promise.resolve()));
    p.seen(ROOM, 5);
    p.seen(ROOM, 3);
    p.seen(ROOM, 5);
    t.fire();
    expect(posts).toEqual([[ROOM, 5]]);
    p.seen(ROOM, 4);
    p.seen(ROOM, 5);
    expect(posts).toEqual([[ROOM, 5]]);
    p.seen(ROOM, 6); // rejected: swallowed, not retried
    t.fire();
    p.seen(ROOM, 6);
    expect(posts).toEqual([
      [ROOM, 5],
      [ROOM, 6],
    ]);
    await Promise.resolve();
    expect(t.pending.size).toBe(0);
    p.seen(ROOM, 7);
    expect(posts).toEqual([
      [ROOM, 5],
      [ROOM, 6],
      [ROOM, 7],
    ]);
  });

  it("flush_posts_the_pending_id_now", () => {
    const { t, posts, p } = poster();
    p.seen(ROOM, 1);
    p.seen(ROOM, 3);
    p.flush();
    expect(posts).toEqual([
      [ROOM, 1],
      [ROOM, 3],
    ]);
    expect(t.pending.size).toBe(0);
    p.flush();
    expect(posts.length).toBe(2);

    const d = poster();
    d.p.seen(ROOM, 1);
    d.p.seen(ROOM, 2);
    d.p.dispose();
    expect(d.t.pending.size).toBe(0);
    expect(d.posts).toEqual([[ROOM, 1]]);
  });
});

describe("countsAsRead", () => {
  it("counts_as_read_needs_visible_unhidden_and_at_end", () => {
    expect(countsAsRead({ chatVisible: true, windowHidden: false, atEnd: true })).toBe(true);
    expect(countsAsRead({ chatVisible: false, windowHidden: false, atEnd: true })).toBe(false);
    expect(countsAsRead({ chatVisible: true, windowHidden: true, atEnd: true })).toBe(false);
    expect(countsAsRead({ chatVisible: true, windowHidden: false, atEnd: false })).toBe(false);
  });
});

function counts(mentions: Record<number, number>, muted: number[] = [], r: Record<number, number> = {}, latest: Record<number, number> = {}): CountState {
  return {
    ...reads(r, latest),
    mentions: new Map(Object.entries(mentions).map(([k, v]) => [Number(k), v] as const)),
    muted: new Set(muted),
  };
}

describe("mention counts", () => {
  it("mention_count_on_the_shown_channel_follows_counts_as_read", () => {
    const s = counts({ [ROOM]: 3 });
    expect(mentionCount(s, ROOM, true)).toBe(0);
    expect(mentionCount(s, ROOM, false)).toBe(3);
    expect(mentionCount(s, OTHER_ROOM, true)).toBe(0);
    expect(mentionCount(counts({ [OTHER_ROOM]: 2 }), OTHER_ROOM, false)).toBe(2);
    // On screen, but scrolled up, hidden or covered: countsAsRead is false, the count shows.
    const v = { chatVisible: true, windowHidden: false, atEnd: false };
    expect(mentionCount(s, ROOM, countsAsRead(v))).toBe(3);
    expect(mentionCount(s, ROOM, countsAsRead({ ...v, atEnd: true }))).toBe(0);
  });

  it("muted_row_has_no_count", () => {
    const s = counts({ [ROOM]: 3 }, [ROOM], { [ROOM]: 5 }, { [ROOM]: 8 });
    expect(mentionCount(s, ROOM, false)).toBe(0);
    // The server kept counting: Reativar shows it.
    expect(mentionCount({ ...s, muted: new Set() }, ROOM, false)).toBe(3);
    // The unread dot stays (the row dims it).
    expect(textChannelDot(s, ROOM, false)).toBe(true);
  });

  it("count_label_caps_at_99", () => {
    expect(countLabel(1)).toBe("1");
    expect(countLabel(99)).toBe("99");
    expect(countLabel(100)).toBe("99+");
  });

  it("call_chat_badge_count_replaces_the_dot", () => {
    const s = counts({ [ROOM]: 2 }, [], { [ROOM]: 5 }, { [ROOM]: 8 });
    expect(callChatBadge(s, ROOM, false)).toEqual({ count: 2, dot: false });
    expect(callChatBadge({ ...s, muted: new Set([ROOM]) }, ROOM, false)).toEqual({ count: 0, dot: true });
    expect(callChatBadge(s, ROOM, true)).toEqual({ count: 0, dot: false });
    expect(callChatBadge(s, null, false)).toEqual({ count: 0, dot: false });
    expect(callChatBadge(counts({}, [], { [ROOM]: 5 }, { [ROOM]: 8 }), ROOM, false)).toEqual({ count: 0, dot: true });
  });
});
