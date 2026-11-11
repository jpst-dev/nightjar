import { describe, expect, it } from "vitest";
import type { TimerLike } from "../lib/ws";
import { createChatReader, type ReconnectState } from "./chat-reader";
import { createReadPoster, type ReadPoster } from "./read-state";

const ROOM = 5;
const OTHER_ROOM = 6;

/** A poster that records what it was asked, and whether it was disposed. */
function recordingPoster() {
  const seen: [number, number][] = [];
  let flushed = 0;
  let disposed = false;
  const poster: ReadPoster = {
    seen: (c, id) => void seen.push([c, id]),
    flush: () => void flushed++,
    dispose: () => void (disposed = true),
  };
  return { poster, seen, flushes: () => flushed, disposed: () => disposed };
}

const state = (reads: [number, number][], channels = [ROOM, OTHER_ROOM]): ReconnectState => ({
  reads: new Map(reads),
  latest: new Map(),
  channels: new Map(channels.map((id) => [id, {}])),
});

describe("createChatReader", () => {
  it("forwards seen and flush to its poster", () => {
    const p = recordingPoster();
    const reader = createChatReader({ makePoster: () => p.poster });
    reader.seen(ROOM, 10);
    reader.flush();
    expect(p.seen).toEqual([[ROOM, 10]]);
    expect(p.flushes()).toBe(1);
  });

  it("a_reconnect_resends_what_the_server_does_not_have_on_a_new_poster", () => {
    const posters = [recordingPoster(), recordingPoster()];
    let made = 0;
    const reader = createChatReader({ makePoster: () => posters[made++]!.poster });
    reader.seen(ROOM, 10);
    reader.seen(OTHER_ROOM, 7);
    reader.reconnected(state([
      [ROOM, 9],
      [OTHER_ROOM, 7],
    ]));
    expect(posters[0]!.disposed()).toBe(true);
    // Only the room whose position the server lost; the other one is already there.
    expect(posters[1]!.seen).toEqual([[ROOM, 10]]);
  });

  it("a_reconnect_skips_deleted_rooms_and_positions_the_server_moved_past", () => {
    const posters = [recordingPoster(), recordingPoster()];
    let made = 0;
    const reader = createChatReader({ makePoster: () => posters[made++]!.poster });
    reader.seen(ROOM, 10);
    reader.seen(OTHER_ROOM, 7);
    reader.reconnected(state([[ROOM, 12]], [ROOM]));
    expect(posters[1]!.seen).toEqual([]);
  });

  it("dispose_stops_the_poster_and_later_calls_do_nothing", () => {
    const posters = [recordingPoster(), recordingPoster()];
    let made = 0;
    const reader = createChatReader({ makePoster: () => posters[made++]!.poster });
    reader.dispose();
    reader.seen(ROOM, 10);
    reader.reconnected(state([]));
    reader.flush();
    expect(posters[0]!.disposed()).toBe(true);
    expect(posters[0]!.seen).toEqual([]);
    expect(made).toBe(1);
  });

  // Task 7 carry: a read POST that failed before a reconnect would leave the in-call dot lit until the next message.
  it("a_failed_read_post_is_posted_again_after_the_reconnect", async () => {
    const posted: [number, number][] = [];
    let fail = true;
    const timers: TimerLike = { setTimeout: () => 0, clearTimeout: () => {} };
    const post = (c: number, id: number) => {
      posted.push([c, id]);
      return fail ? Promise.reject(new Error("offline")) : Promise.resolve();
    };
    const reader = createChatReader({ makePoster: () => createReadPoster({ post, timers }) });
    reader.seen(ROOM, 10);
    await Promise.resolve();
    // The view reports 10 once (it remembers what it reported); the old poster would drop 10 anyway.
    fail = false;
    reader.reconnected(state([[ROOM, 9]]));
    expect(posted).toEqual([
      [ROOM, 10],
      [ROOM, 10],
    ]);
  });
});
