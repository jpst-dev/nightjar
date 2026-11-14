import { describe, expect, it } from "vitest";
import type { Channel, ServerMessage, ShareSettings, User } from "@api/index";
import { channelOf, reduce, textChannels, visibleUsers, voiceChannels, type ServerState } from "./reducer";

const share: ShareSettings = {
  codec: "av1",
  default_fps: 30,
  max_fps: 60,
  max_height: 1080,
  bitrate_kbps_30: 6000,
  bitrate_kbps_60: 9000,
} as ShareSettings;

const user = (id: number, username: string, disabled = false): User => ({
  id,
  username,
  is_admin: false,
  server_muted: false,
  server_deafened: false,
  disabled,
  display_name: null,
  avatar: null,
});
const channel = (id: number, name: string, position = id): Channel => ({
  id,
  kind: "voice",
  name,
  position,
});

type Hello = Extract<ServerMessage, { type: "hello_ok" }>;
function hello(channels: Channel[], voice: Hello["voice"] = []): ServerMessage {
  return {
    type: "hello_ok",
    api_version: 1,
    user: user(1, "ana"),
    users: [user(1, "ana"), user(2, "bia"), user(3, "caio")],
    channels,
    voice,
    share,
    reads: [],
    latest: [],
    mentions: [],
    muted: [],
    status: "online",
    presence: [],
    server: { name: null, icon: null },
    share_viewers: [],
  } as ServerMessage;
}

function start(channels: Channel[] = [channel(1, "a"), channel(2, "b")], voice: Hello["voice"] = []) {
  const s = reduce(null, hello(channels, voice));
  if (!s) throw new Error("no state");
  return s;
}

const presenceIds = (s: ServerState, ch: number) => [...(s.presence.get(ch)?.keys() ?? [])];

describe("reduce", () => {
  it("hello_ok_replaces_state", () => {
    const s1 = start([channel(1, "a"), channel(2, "b")], [
      { channel_id: 2, participants: [{ user_id: 2, screen_sharing: false }] },
    ]);
    expect(s1.presence.get(2)?.has(2)).toBe(true);
    const s2 = reduce(s1, hello([channel(1, "a")]))!;
    expect([...s2.channels.keys()]).toEqual([1]);
    expect(s2.presence.has(2)).toBe(false);
    expect(s2.me.id).toBe(1);
  });

  it("voice_event_unknown_channel_ignored", () => {
    const s = start();
    for (const type of ["voice_joined", "voice_left", "screen_share_started", "screen_share_stopped"] as const) {
      const next = reduce(s, { type, channel_id: 99, user_id: 2 } as ServerMessage)!;
      expect(next.presence.has(99)).toBe(false);
      expect([...next.presence.keys()]).toEqual([...s.presence.keys()]);
    }
  });

  it("channel_updated_unknown_id_not_upserted", () => {
    let s = start();
    s = reduce(s, { type: "channel_deleted", channel_id: 2 } as ServerMessage)!;
    s = reduce(s, { type: "channel_updated", channel: channel(2, "zzz") } as ServerMessage)!;
    expect(s.channels.has(2)).toBe(false);
    s = reduce(s, { type: "channel_updated", channel: channel(1, "renamed") } as ServerMessage)!;
    expect(s.channels.get(1)?.name).toBe("renamed");
  });

  it("channel_created_adds_channel", () => {
    const s = reduce(start(), { type: "channel_created", channel: channel(5, "e") } as ServerMessage)!;
    expect(s.channels.get(5)?.name).toBe("e");
  });

  it("channel_deleted_drops_presence", () => {
    let s = start();
    s = reduce(s, { type: "voice_joined", channel_id: 2, user_id: 2 } as ServerMessage)!;
    s = reduce(s, { type: "channel_deleted", channel_id: 2 } as ServerMessage)!;
    expect(s.channels.has(2)).toBe(false);
    expect(s.presence.has(2)).toBe(false);
  });

  it("user_joined_upserts_by_id", () => {
    let s = start();
    s = reduce(s, { type: "user_disabled", user_id: 2 } as ServerMessage)!;
    expect(s.users.get(2)?.disabled).toBe(true);
    s = reduce(s, { type: "user_joined", user: user(2, "bia", false) } as ServerMessage)!;
    expect(s.users.get(2)?.disabled).toBe(false);
    expect(s.users.size).toBe(3);
    s = reduce(s, { type: "user_joined", user: user(9, "dani") } as ServerMessage)!;
    expect(s.users.size).toBe(4);
  });

  it("user_disabled_removes_from_visible_and_presence", () => {
    let s = start();
    s = reduce(s, { type: "voice_joined", channel_id: 1, user_id: 2 } as ServerMessage)!;
    s = reduce(s, { type: "voice_joined", channel_id: 2, user_id: 2 } as ServerMessage)!;
    s = reduce(s, { type: "user_disabled", user_id: 2 } as ServerMessage)!;
    expect(s.users.get(2)?.disabled).toBe(true);
    expect(visibleUsers(s).map((u) => u.username)).toEqual(["ana", "caio"]);
    expect(presenceIds(s, 1)).toEqual([]);
    expect(presenceIds(s, 2)).toEqual([]);
    expect(channelOf(s, 2)).toBeNull();
  });

  it("voice_joined_moves_user", () => {
    const join = (ch: number) => ({ type: "voice_joined", channel_id: ch, user_id: 2 }) as ServerMessage;
    const left = (ch: number) => ({ type: "voice_left", channel_id: ch, user_id: 2 }) as ServerMessage;
    const base = reduce(start(), join(1))!;
    expect(channelOf(base, 2)).toBe(1);

    const a = reduce(reduce(base, left(1))!, join(2))!;
    expect(channelOf(a, 2)).toBe(2);
    expect(presenceIds(a, 1)).toEqual([]);

    const b = reduce(reduce(base, join(2))!, left(1))!;
    expect(channelOf(b, 2)).toBe(2);
    expect(presenceIds(b, 1)).toEqual([]);
  });

  it("screen_share_flags_follow_events", () => {
    let s = start();
    s = reduce(s, { type: "voice_joined", channel_id: 1, user_id: 2 } as ServerMessage)!;
    s = reduce(s, { type: "screen_share_started", channel_id: 1, user_id: 2 } as ServerMessage)!;
    expect(s.presence.get(1)?.get(2)?.screenSharing).toBe(true);
    s = reduce(s, { type: "screen_share_stopped", channel_id: 1, user_id: 2 } as ServerMessage)!;
    expect(s.presence.get(1)?.get(2)?.screenSharing).toBe(false);
  });

  it("does not mutate the previous state", () => {
    const s = start();
    reduce(s, { type: "voice_joined", channel_id: 1, user_id: 2 } as ServerMessage);
    expect(s.presence.get(1)?.size ?? 0).toBe(0);
  });

  it("events_before_hello_ok_ignored", () => {
    expect(reduce(null, { type: "voice_joined", channel_id: 1, user_id: 2 } as ServerMessage)).toBeNull();
    expect(reduce(null, { type: "unauthorized" } as ServerMessage)).toBeNull();
  });

  it("version_mismatch and unauthorized leave state unchanged", () => {
    const s = start();
    expect(reduce(s, { type: "unauthorized" } as ServerMessage)).toBe(s);
    expect(reduce(s, { type: "version_mismatch", server_min: 2, server_max: 3 } as ServerMessage)).toBe(s);
  });
});

describe("reduce: presence of unknown or disabled users", () => {
  const join = (ch: number, u: number) => ({ type: "voice_joined", channel_id: ch, user_id: u }) as ServerMessage;
  const left = (ch: number, u: number) => ({ type: "voice_left", channel_id: ch, user_id: u }) as ServerMessage;
  const joinedUser = (u: User) => ({ type: "user_joined", user: u }) as ServerMessage;

  it("voice_joined_for_unknown_user_is_not_presence", () => {
    const s = reduce(start(), join(1, 9))!;
    expect(presenceIds(s, 1)).toEqual([]);
    expect(channelOf(s, 9)).toBeNull();
  });

  it("voice_joined_for_disabled_user_is_not_presence", () => {
    let s = reduce(start(), { type: "user_disabled", user_id: 2 } as ServerMessage)!;
    s = reduce(s, join(1, 2))!;
    expect(presenceIds(s, 1)).toEqual([]);
  });

  it("hello_ok_snapshot_skips_unknown_and_disabled_participants", () => {
    const s = reduce(
      null,
      {
        ...(hello([channel(1, "a")]) as Hello),
        users: [user(1, "ana"), user(2, "bia", true)],
        voice: [
          {
            channel_id: 1,
            participants: [
              { user_id: 1, screen_sharing: false },
              { user_id: 2, screen_sharing: false },
              { user_id: 9, screen_sharing: false },
            ],
          },
        ],
      } as ServerMessage,
    )!;
    expect(presenceIds(s, 1)).toEqual([1]);
  });

  it("a_later_user_joined_shows_the_user_in_the_channel", () => {
    let s = reduce(start(), join(2, 9))!;
    s = reduce(s, { type: "screen_share_started", channel_id: 2, user_id: 9 } as ServerMessage)!;
    s = reduce(s, joinedUser(user(9, "zeca")))!;
    expect(channelOf(s, 9)).toBe(2);
    expect(s.presence.get(2)?.get(9)?.screenSharing).toBe(true);
  });

  it("re_enabled_user_still_in_the_room_reappears", () => {
    let s = reduce(start(), join(1, 2))!;
    s = reduce(s, { type: "user_disabled", user_id: 2 } as ServerMessage)!;
    expect(channelOf(s, 2)).toBeNull();
    s = reduce(s, joinedUser(user(2, "bia")))!;
    expect(channelOf(s, 2)).toBe(1);
  });

  it("a_user_who_left_before_user_joined_is_not_shown", () => {
    let s = reduce(start(), join(1, 9))!;
    s = reduce(s, left(1, 9))!;
    s = reduce(s, joinedUser(user(9, "zeca")))!;
    expect(channelOf(s, 9)).toBeNull();
  });

  it("held_presence_of_a_deleted_channel_is_dropped", () => {
    let s = reduce(start(), join(1, 9))!;
    s = reduce(s, { type: "channel_deleted", channel_id: 1 } as ServerMessage)!;
    s = reduce(s, { type: "channel_created", channel: channel(1, "a") } as ServerMessage)!;
    s = reduce(s, joinedUser(user(9, "zeca")))!;
    expect(channelOf(s, 9)).toBeNull();
  });
});

describe("reduce: read state", () => {
  const ME = 1;
  const msg = (id: number, channelId: number, authorId: number): ServerMessage =>
    ({
      type: "message_created",
      message: { id, channel_id: channelId, author_id: authorId, client_id: `c${id}`, body: "oi", created_at: 0 },
    }) as ServerMessage;
  const readUpdated = (channelId: number, id: number) =>
    ({ type: "read_updated", channel_id: channelId, last_read_message_id: id }) as ServerMessage;

  function startRead() {
    return reduce(null, {
      ...(hello([channel(1, "a"), channel(2, "b"), channel(3, "c")]) as Hello),
      reads: [
        { channel_id: 1, last_read_message_id: 5 },
        { channel_id: 99, last_read_message_id: 3 },
      ],
      latest: [
        { channel_id: 1, message_id: 8 },
        { channel_id: 2, message_id: 4 },
        { channel_id: 99, message_id: 9 },
      ],
    } as ServerMessage)!;
  }
  const entries = (m: Map<number, number>) => [...m.entries()].sort((a, b) => a[0] - b[0]);

  it("hello_ok_fills_reads_and_latest", () => {
    const s = startRead();
    // A known channel missing from `reads` is read up to its newest message (0 when it has none).
    expect(entries(s.reads)).toEqual([
      [1, 5],
      [2, 4],
      [3, 0],
    ]);
    expect(entries(s.latest)).toEqual([
      [1, 8],
      [2, 4],
    ]);
  });

  it("own_message_from_another_pc_moves_my_read_position", () => {
    const s = reduce(startRead(), msg(9, 1, ME))!;
    expect(s.latest.get(1)).toBe(9);
    expect(s.reads.get(1)).toBe(9);
  });

  it("others_message_raises_latest_only", () => {
    let s = reduce(startRead(), msg(9, 1, 2))!;
    expect(s.latest.get(1)).toBe(9);
    expect(s.reads.get(1)).toBe(5);
    s = reduce(s, msg(7, 1, 2))!;
    expect(s.latest.get(1)).toBe(9);
    s = reduce(s, msg(1, 3, 2))!;
    expect(s.latest.get(3)).toBe(1);
    expect(s.reads.get(3)).toBe(0);
  });

  it("message_deleted_sets_latest_to_the_servers_newest", () => {
    const deleted = (channelId: number, id: number, latest: number) =>
      ({ type: "message_deleted", channel_id: channelId, message_id: id, latest_message_id: latest }) as ServerMessage;
    let s = reduce(startRead(), msg(9, 1, 2))!;
    // The newest goes: latest drops to the previous one; reads untouched.
    s = reduce(s, deleted(1, 9, 8))!;
    expect(s.latest.get(1)).toBe(8);
    expect(s.reads.get(1)).toBe(5);
    // An older one goes: latest unchanged, same state.
    expect(reduce(s, deleted(1, 6, 8))).toBe(s);
    // The last one goes: the entry is removed.
    s = reduce(s, deleted(2, 4, 0))!;
    expect(s.latest.has(2)).toBe(false);
    expect(s.reads.get(2)).toBe(4);
    // A channel without an entry and nothing left: same state.
    expect(reduce(s, deleted(3, 1, 0))).toBe(s);
  });

  it("read_updated_only_moves_forward", () => {
    let s = reduce(startRead(), readUpdated(1, 7))!;
    expect(s.reads.get(1)).toBe(7);
    const same = reduce(s, readUpdated(1, 6))!;
    expect(same).toBe(s);
    s = reduce(s, readUpdated(1, 8))!;
    expect(s.reads.get(1)).toBe(8);
  });

  it("channel_created_starts_read", () => {
    let s = reduce(startRead(), { type: "channel_created", channel: channel(5, "e") } as ServerMessage)!;
    expect(s.reads.get(5)).toBe(0);
    expect(s.latest.has(5)).toBe(false);
    s = reduce(s, msg(20, 5, 2))!;
    expect(s.reads.get(5)).toBe(0);
    expect(s.latest.get(5)).toBe(20);
  });

  it("channel_deleted_drops_read_state", () => {
    const s = reduce(startRead(), { type: "channel_deleted", channel_id: 1 } as ServerMessage)!;
    expect(s.reads.has(1)).toBe(false);
    expect(s.latest.has(1)).toBe(false);
    expect(s.reads.get(2)).toBe(4);
  });

  it("read_events_for_unknown_channels_are_ignored", () => {
    const s = startRead();
    expect(s.reads.has(99)).toBe(false);
    expect(s.latest.has(99)).toBe(false);
    expect(reduce(s, msg(30, 99, 2))).toBe(s);
    expect(reduce(s, msg(30, 99, ME))).toBe(s);
    expect(reduce(s, readUpdated(99, 30))).toBe(s);
    expect(
      reduce(s, { type: "message_deleted", channel_id: 99, message_id: 30, latest_message_id: 2 } as ServerMessage),
    ).toBe(s);
  });
});

describe("selectors", () => {
  it("voiceChannels sorts by position then id and filters kind", () => {
    const s = start([channel(3, "c", 1), channel(1, "a", 2), channel(2, "b", 1)]);
    expect(voiceChannels(s).map((c) => c.id)).toEqual([2, 3, 1]);
  });

  it("text_channels_in_creation_order_without_rooms", () => {
    const text = (id: number, name: string, position = id): Channel => ({ id, kind: "text", name, position });
    const s = start([text(5, "e", 2), channel(1, "a"), text(4, "d", 1), text(3, "c", 2), channel(2, "b")]);
    expect(textChannels(s).map((c) => c.id)).toEqual([4, 3, 5]);
    expect(voiceChannels(s).map((c) => c.id)).toEqual([1, 2]);
  });
});

describe("mentions and mute", () => {
  const helloWith = (over: Partial<Hello>): ServerMessage =>
    ({ ...(hello([channel(1, "a"), channel(2, "b")]) as Hello), ...over }) as ServerMessage;

  it("hello_ok_sets_mentions_and_muted", () => {
    const s = reduce(
      null,
      helloWith({
        mentions: [
          { channel_id: 1, count: 3 },
          { channel_id: 2, count: 0 },
          { channel_id: 99, count: 4 },
        ],
        muted: [2, 99],
      }),
    )!;
    expect([...s.mentions]).toEqual([[1, 3]]);
    expect([...s.muted]).toEqual([2]);
    const again = reduce(s, hello([channel(1, "a")]))!;
    expect(again.mentions.size).toBe(0);
    expect(again.muted.size).toBe(0);
  });

  it("hello_ok_without_mention_fields_leaves_them_empty", () => {
    // A server rolled back to the pre-4d build omits `mentions` and `muted`.
    const old = { ...(hello([channel(1, "a")]) as Hello), mentions: undefined, muted: undefined } as unknown as ServerMessage;
    const s = reduce(null, old)!;
    expect(s.mentions.size).toBe(0);
    expect(s.muted.size).toBe(0);
  });

  it("mention_count_zero_removes_the_entry", () => {
    let s = start();
    s = reduce(s, { type: "mention_count", channel_id: 1, count: 2 } as ServerMessage)!;
    expect(s.mentions.get(1)).toBe(2);
    s = reduce(s, { type: "mention_count", channel_id: 1, count: 5 } as ServerMessage)!;
    expect(s.mentions.get(1)).toBe(5);
    s = reduce(s, { type: "mention_count", channel_id: 1, count: 0 } as ServerMessage)!;
    expect(s.mentions.has(1)).toBe(false);
    const same = reduce(s, { type: "mention_count", channel_id: 1, count: 0 } as ServerMessage)!;
    expect(same).toBe(s);
  });

  it("mute_updated_toggles", () => {
    let s = start();
    s = reduce(s, { type: "mute_updated", channel_id: 2, muted: true } as ServerMessage)!;
    expect(s.muted.has(2)).toBe(true);
    const before = s;
    s = reduce(s, { type: "mute_updated", channel_id: 2, muted: true } as ServerMessage)!;
    expect(s).toBe(before);
    s = reduce(s, { type: "mute_updated", channel_id: 2, muted: false } as ServerMessage)!;
    expect(s.muted.has(2)).toBe(false);
  });

  it("channel_deleted_drops_counts_and_mute", () => {
    let s = reduce(null, helloWith({ mentions: [{ channel_id: 1, count: 3 }], muted: [1] }))!;
    s = reduce(s, { type: "channel_deleted", channel_id: 1 } as ServerMessage)!;
    expect(s.mentions.has(1)).toBe(false);
    expect(s.muted.has(1)).toBe(false);
  });

  it("unknown_channel_count_is_ignored", () => {
    const s = start();
    expect(reduce(s, { type: "mention_count", channel_id: 99, count: 2 } as ServerMessage)).toBe(s);
    expect(reduce(s, { type: "mute_updated", channel_id: 99, muted: true } as ServerMessage)).toBe(s);
  });
});

describe("online presence", () => {
  const helloWith = (over: Partial<Hello>): ServerMessage =>
    ({ ...(hello([channel(1, "a")]) as Hello), ...over }) as ServerMessage;

  it("hello_ok with presence and status", () => {
    const s = reduce(
      null,
      helloWith({
        status: "dnd",
        presence: [
          { user_id: 1, state: "dnd" },
          { user_id: 2, state: "away" },
        ],
      }),
    )!;
    expect(s.online.get(1)).toBe("dnd");
    expect(s.online.get(2)).toBe("away");
    expect(s.online.size).toBe(2);
    expect(s.myStatus).toBe("dnd");
  });

  it("hello_ok_without_presence_fields", () => {
    const old = { ...(hello([channel(1, "a")]) as Hello), presence: undefined, status: undefined } as unknown as ServerMessage;
    const s = reduce(null, old)!;
    expect(s.online.size).toBe(0);
    expect(s.myStatus).toBeNull();
  });

  it("hello_ok replaces the online map", () => {
    let s = reduce(null, helloWith({ presence: [{ user_id: 2, state: "online" }] }))!;
    s = reduce(s, helloWith({ presence: [{ user_id: 3, state: "away" }] }))!;
    expect([...s.online.keys()]).toEqual([3]);
  });

  it("presence_updated sets and offline deletes", () => {
    let s = reduce(null, helloWith({ presence: [] }))!;
    s = reduce(s, { type: "presence_updated", user_id: 2, state: "online" } as ServerMessage)!;
    expect(s.online.get(2)).toBe("online");
    s = reduce(s, { type: "presence_updated", user_id: 2, state: "away" } as ServerMessage)!;
    expect(s.online.get(2)).toBe("away");
    s = reduce(s, { type: "presence_updated", user_id: 2, state: "offline" } as ServerMessage)!;
    expect(s.online.has(2)).toBe(false);
  });

  it("presence_updated is idempotent", () => {
    const s = reduce(null, helloWith({ presence: [{ user_id: 2, state: "online" }] }))!;
    expect(reduce(s, { type: "presence_updated", user_id: 2, state: "online" } as ServerMessage)).toBe(s);
    expect(reduce(s, { type: "presence_updated", user_id: 9, state: "offline" } as ServerMessage)).toBe(s);
  });

  it("presence_updated for an unknown user is kept", () => {
    let s = reduce(null, helloWith({ presence: [] }))!;
    s = reduce(s, { type: "presence_updated", user_id: 77, state: "online" } as ServerMessage)!;
    expect(s.users.has(77)).toBe(false);
    expect(s.online.get(77)).toBe("online");
  });

  it("status_updated sets myStatus", () => {
    let s = reduce(null, helloWith({ status: "online" }))!;
    s = reduce(s, { type: "status_updated", status: "invisible" } as ServerMessage)!;
    expect(s.myStatus).toBe("invisible");
    expect(reduce(s, { type: "status_updated", status: "invisible" } as ServerMessage)).toBe(s);
  });

  it("hello_ok from an older server", () => {
    const old = {
      ...(hello([channel(1, "a")]) as object),
      users: [{ id: 1, username: "ana", is_admin: false, server_muted: false, server_deafened: false, disabled: false }],
    } as Record<string, unknown>;
    delete old.server;
    delete old.share_viewers;
    const s = reduce(null, old as unknown as ServerMessage)!;
    expect(s.server).toEqual({ name: null, icon: null });
    expect(s.shareViewers).toEqual([]);
    expect(s.users.get(1)?.username).toBe("ana");
  });

  it("user_updated replaces the user", () => {
    let s = start();
    const u = { ...user(2, "bia"), display_name: "Bia", avatar: "x.webp" };
    s = reduce(s, { type: "user_updated", user: u } as ServerMessage)!;
    expect(s.users.get(2)).toEqual(u);
    expect(s.users.size).toBe(3);
  });

  it("user_updated for the signed-in user updates me", () => {
    let s = start();
    const u = { ...user(1, "ana"), display_name: "Ana" };
    s = reduce(s, { type: "user_updated", user: u } as ServerMessage)!;
    expect(s.me.display_name).toBe("Ana");
  });

  it("user_updated for an unknown user adds it", () => {
    let s = start();
    s = reduce(s, { type: "user_updated", user: user(9, "dani") } as ServerMessage)!;
    expect(s.users.get(9)?.username).toBe("dani");
  });

  it("server_updated sets the identity", () => {
    let s = start();
    s = reduce(s, { type: "server_updated", server: { name: "Casa", icon: "i.webp" } } as ServerMessage)!;
    expect(s.server).toEqual({ name: "Casa", icon: "i.webp" });
  });

  it("share_viewers sets the list", () => {
    let s = start();
    s = reduce(s, { type: "share_viewers", user_ids: [2, 3], quiet: false } as ServerMessage)!;
    expect(s.shareViewers).toEqual([2, 3]);
    s = reduce(s, { type: "share_viewers", user_ids: [], quiet: true } as ServerMessage)!;
    expect(s.shareViewers).toEqual([]);
  });

  it("hello_ok keeps share_viewers", () => {
    const msg = { ...(hello([channel(1, "a")]) as object), share_viewers: [3] } as unknown as ServerMessage;
    expect(reduce(null, msg)!.shareViewers).toEqual([3]);
  });
});
