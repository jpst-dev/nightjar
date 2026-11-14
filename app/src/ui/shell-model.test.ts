import { describe, expect, it } from "vitest";
import type { Channel, ServerMessage, User } from "@api/index";
import { copy } from "../copy";
import { contrast, oklch } from "../theme/color-math";
import tokensCss from "../theme/tokens.css?raw";
import { callChatBadge } from "../chat/read-state";
import { reduce, type PresenceInfo, type ServerState } from "../state/reducer";
import type { ShareState } from "../share/session";
import { NO_WATCH } from "../share/watching";
import type { CallView } from "../voice/room";
import {
  AVATAR_COLORS,
  avatarColor,
  callChannelName,
  dockShare,
  dropBanners,
  meterProblem,
  joinStart,
  rejoinCancel,
  pipLeaveIsMine,
  pipPhase,
  pipSizeVars,
  playerControls,
  initials,
  joinAction,
  joinErrorText,
  listenOnlyNotice,
  meLocation,
  micProblemMeterText,
  moveAction,
  rememberChannel,
  shareCards,
  shareLayout,
  chatHeading,
  sidebarChannels,
  sidebarTextChannels,
  stageMeta,
  callRowStatus,
  stageStatus,
  statusMarks,
  stageTiles,
  type ShareCard,
  type ShownRead,
  pttDockKey,
  withMySpeaking,
} from "./shell-model";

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

function state(presence: Record<number, Record<number, PresenceInfo>> = {}): ServerState {
  return {
    me: user(1, "ana"),
    users: new Map([
      [1, user(1, "ana")],
      [2, user(2, "bia")],
      [3, user(3, "caio")],
      [4, user(4, "duda", true)],
    ]),
    channels: new Map([
      [10, channel(10, "Geral", 1)],
      [11, channel(11, "Jogando", 2)],
    ]),
    presence: new Map(
      Object.entries(presence).map(([ch, m]) => [
        Number(ch),
        new Map(Object.entries(m).map(([u, info]) => [Number(u), info] as const)),
      ]),
    ),
    held: new Map(),
    share: {} as ServerState["share"],
    reads: new Map(),
    latest: new Map(),
    mentions: new Map(),
    muted: new Set(),
    online: new Map(),
    myStatus: null,
    server: { name: null, icon: null },
    shareViewers: [],
  };
}

const idleShare: ShareState = { status: "idle", codec: null, audio: false };
const viewExtras = {
  watch: NO_WATCH,
  shareTracks: new Map(),
  windowHidden: false,
  lastDrop: null,
  micHeld: false,
  server: { micAllowed: true, receiveAllowed: true },
  micProblem: null,
};
const idle: CallView = { channelId: null, status: "idle", participants: new Map(), share: idleShare, ...viewExtras };
function inCall(
  channelId: number,
  participants: Record<number, { speaking: boolean; micMuted: boolean; sharing?: boolean; shareAudio?: boolean }>,
  status: CallView["status"] = "connected",
): CallView {
  return {
    channelId,
    status,
    participants: new Map(
      Object.entries(participants).map(([u, p]) => [Number(u), { sharing: false, shareAudio: false, ...p }] as const),
    ),
    share: idleShare,
    ...viewExtras,
  };
}

const off = { screenSharing: false };

const textChannel = (id: number, name: string, position = id): Channel => ({ id, kind: "text", name, position });

function withText(): ServerState {
  const s = state();
  s.channels.set(7, textChannel(7, "geral", 3));
  s.channels.set(8, textChannel(8, "avisos", 4));
  return s;
}

describe("sidebarTextChannels", () => {
  it("sidebar_text_channels_mark_open_and_unread", () => {
    const s = withText();
    s.latest = new Map([[7, 9], [8, 4], [10, 20]]);
    s.reads = new Map([[7, 5], [8, 4], [10, 1]]);
    expect(sidebarTextChannels(s, null)).toEqual([
      { id: 7, name: "geral", open: false, unread: true, mentions: 0, muted: false },
      { id: 8, name: "avisos", open: false, unread: false, mentions: 0, muted: false },
    ]);
    const shown = sidebarTextChannels(s, { id: 8, countsAsRead: false });
    expect(shown.map((c) => c.open)).toEqual([false, true]);
    expect(shown.map((c) => c.unread)).toEqual([true, false]);
  });

  it("text_dot_on_the_shown_channel_follows_counts_as_read", () => {
    const s = withText();
    s.latest = new Map([[7, 9]]);
    s.reads = new Map([[7, 5]]);
    const dot = (shown: Parameters<typeof sidebarTextChannels>[1]) => sidebarTextChannels(s, shown)[0]!.unread;
    expect(dot({ id: 7, countsAsRead: true })).toBe(false);
    expect(dot({ id: 7, countsAsRead: false })).toBe(true);
    expect(dot({ id: 8, countsAsRead: true })).toBe(true);
    expect(dot(null)).toBe(true);
  });

  it("text_channel_without_read_position_has_no_dot", () => {
    const s = withText();
    s.latest = new Map([[7, 9]]);
    expect(sidebarTextChannels(s, null)[0]!.unread).toBe(false);
  });

  it("own_message_does_not_light_the_text_dot", () => {
    const seeded = withText();
    seeded.latest = new Map([[7, 9]]);
    seeded.reads = new Map([[7, 5]]);
    const created = (authorId: number) =>
      ({
        type: "message_created",
        message: { id: 12, channel_id: 7, author_id: authorId, client_id: "c12", body: "oi", created_at: 0 },
      }) as ServerMessage;
    expect(sidebarTextChannels(seeded, null)[0]!.unread).toBe(true);
    const mine = reduce(seeded, created(1))!;
    expect(sidebarTextChannels(mine, null).find((c) => c.id === 7)!.unread).toBe(false);
    const theirs = reduce(seeded, created(2))!;
    expect(sidebarTextChannels(theirs, null).find((c) => c.id === 7)!.unread).toBe(true);
  });
});

describe("mention counts in the sidebar", () => {
  it("text_rows_carry_mentions_and_muted", () => {
    const s = withText();
    s.mentions = new Map([[7, 2], [8, 4]]);
    s.muted = new Set([8]);
    const rows = (shown: ShownRead) => sidebarTextChannels(s, shown).map((c) => [c.mentions, c.muted]);
    expect(rows(null)).toEqual([[2, false], [0, true]]);
    expect(rows({ id: 7, countsAsRead: true })).toEqual([[0, false], [0, true]]);
    expect(rows({ id: 7, countsAsRead: false })).toEqual([[2, false], [0, true]]);
  });

  it("room_rows_carry_mentions_and_muted", () => {
    const s = state();
    s.mentions = new Map([[10, 3], [11, 1]]);
    s.muted = new Set([11]);
    const rows = sidebarChannels(s, idle);
    expect(rows.map((c) => [c.mentions, c.muted])).toEqual([[3, false], [0, true]]);
    expect(rows[0]!.mentions).toBeGreaterThan(0);
    const shown = sidebarChannels(s, idle, null, { id: 10, countsAsRead: true });
    expect(shown[0]!.mentions).toBe(0);
  });

  it("another_chat_shown_keeps_the_count", () => {
    const s = withText();
    s.mentions = new Map([[7, 2], [10, 2]]);
    const other = { id: 8, countsAsRead: true };
    expect(sidebarTextChannels(s, other).find((c) => c.id === 7)!.mentions).toBe(2);
    expect(sidebarChannels(s, idle, null, other).find((c) => c.id === 10)!.mentions).toBe(2);
  });
});

describe("chatHeading", () => {
  it("chat_heading_follows_the_channel", () => {
    let s = withText();
    expect(chatHeading(s.channels.get(7)!)).toEqual({
      kind: "text",
      title: "geral",
      place: "#geral",
      deleteBody: copy.chat.confirmDelete.bodyText,
    });
    expect(copy.chat.confirmDelete.bodyText).toContain("no canal");
    s = reduce(s, { type: "channel_updated", channel: textChannel(7, "novidades", 3) } as ServerMessage)!;
    const renamed = chatHeading(s.channels.get(7)!);
    expect(renamed.title).toBe("novidades");
    expect(renamed.place).toBe("#novidades");
    const room = chatHeading(s.channels.get(10)!);
    expect(room).toEqual({ kind: "voice", title: "Geral", place: "Geral", deleteBody: copy.chat.confirmDelete.body });
    expect(room.place).not.toContain("#");
    expect(room.deleteBody).toContain("na sala");
  });
});

describe("sidebarChannels", () => {
  it("lists voice channels in order with presence sorted by name", () => {
    const s = state({ 10: { 3: off, 2: { screenSharing: true } } });
    const model = sidebarChannels(s, idle);
    expect(model.map((c) => c.name)).toEqual(["Geral", "Jogando"]);
    expect(model[0]!.people.map((p) => [p.name, p.screenSharing])).toEqual([
      ["bia", true],
      ["caio", false],
    ]);
    expect(model[1]!.people).toEqual([]);
  });

  it("hides disabled users", () => {
    const s = state({ 10: { 4: off, 2: off } });
    expect(sidebarChannels(s, idle)[0]!.people.map((p) => p.id)).toEqual([2]);
  });

  it("shows mute and speaking only for the channel the user is in", () => {
    const s = state({ 10: { 1: off, 2: off }, 11: { 3: off } });
    const call = inCall(10, {
      1: { speaking: true, micMuted: false },
      2: { speaking: false, micMuted: true },
      // A stale entry for a user in another channel must not leak into that channel.
      3: { speaking: true, micMuted: true },
    });
    const [geral, jogando] = sidebarChannels(s, call);
    expect(geral!.here).toBe(true);
    expect(geral!.people.map((p) => [p.name, p.speaking, p.micMuted])).toEqual([
      ["ana", true, false],
      ["bia", false, true],
    ]);
    expect(jogando!.here).toBe(false);
    expect(jogando!.people.map((p) => [p.name, p.speaking, p.micMuted])).toEqual([
      ["caio", false, false],
    ]);
  });

  it("never shows speaking in a room I am not in (no audio arrives from there)", () => {
    const s = state({ 10: { 1: off }, 11: { 3: off } });
    // Even a stale unmuted, speaking entry for caio (in Jogando) stays off.
    const call = inCall(10, { 1: { speaking: false, micMuted: false }, 3: { speaking: true, micMuted: false } });
    const jogando = sidebarChannels(s, call)[1]!;
    expect(jogando.people.map((p) => [p.name, p.speaking])).toEqual([["caio", false]]);
    expect(sidebarChannels(s, idle)[1]!.people.map((p) => p.speaking)).toEqual([false]);
  });

  it("marks deafened only on my own row", () => {
    const s = state({ 10: { 1: off, 2: off } });
    const call = inCall(10, {
      1: { speaking: false, micMuted: true },
      2: { speaking: false, micMuted: true },
    });
    const [geral] = sidebarChannels(s, call, { id: 1, deafened: true });
    expect(geral!.people.map((p) => [p.name, p.deafened])).toEqual([
      ["ana", true],
      ["bia", false],
    ]);
    const [notDeaf] = sidebarChannels(s, call, { id: 1, deafened: false });
    expect(notDeaf!.people.map((p) => p.deafened)).toEqual([false, false]);
  });

  it("never shows speaking for someone whose mic is off, me or remote", () => {
    const s = state({ 10: { 1: off, 2: off, 3: off } });
    const call = inCall(10, {
      1: { speaking: true, micMuted: true },
      2: { speaking: true, micMuted: true },
      3: { speaking: true, micMuted: false },
    });
    const [geral] = sidebarChannels(s, call);
    expect(geral!.people.map((p) => [p.name, p.speaking, p.micMuted])).toEqual([
      ["ana", false, true],
      ["bia", false, true],
      ["caio", true, false],
    ]);
  });

  it("is not here when the call is idle", () => {
    const model = sidebarChannels(state(), { ...idle, channelId: 10 });
    expect(model[0]!.here).toBe(false);
  });

  const unreadRoom = (): ServerState => {
    const s = state();
    s.latest = new Map([[10, 5]]);
    s.reads = new Map([[10, 3]]);
    return s;
  };
  const roomDot = (s: ServerState, call: CallView = idle, shown: ShownRead = null, id = 10) =>
    sidebarChannels(s, call, null, shown).find((c) => c.id === id)!.unread;

  it("room_row_dot_follows_the_read_position", () => {
    expect(roomDot(unreadRoom())).toBe(true);
    const read = unreadRoom();
    read.reads = new Map([[10, 5]]);
    expect(roomDot(read)).toBe(false);
    const empty = unreadRoom();
    empty.latest = new Map();
    expect(roomDot(empty)).toBe(false);
  });

  it("room_row_dot_is_off_on_the_chat_on_screen_that_counts_as_read", () => {
    const s = unreadRoom();
    expect(roomDot(s, idle, { id: 10, countsAsRead: true })).toBe(false);
    expect(roomDot(s, idle, { id: 10, countsAsRead: false })).toBe(true);
    expect(roomDot(s, idle, { id: 11, countsAsRead: true })).toBe(true);
  });

  it("my_room_row_dot_in_a_call", () => {
    const s = unreadRoom();
    const call = inCall(10, { 1: { speaking: false, micMuted: false } });
    expect(roomDot(s, call, null)).toBe(true);
    expect(roomDot(s, call, { id: 10, countsAsRead: true })).toBe(false);
  });

  it("muted_room_keeps_unread_and_drops_the_count", () => {
    const s = unreadRoom();
    s.muted = new Set([10]);
    s.mentions = new Map([[10, 2]]);
    const row = sidebarChannels(s, idle).find((c) => c.id === 10)!;
    expect([row.unread, row.mentions]).toEqual([true, 0]);
  });

  it("my_own_message_lights_no_room_dot", () => {
    const s = state();
    s.latest = new Map([[10, 5]]);
    s.reads = new Map([[10, 5]]);
    const mine = reduce(s, {
      type: "message_created",
      message: { id: 6, channel_id: 10, author_id: 1, client_id: "c6", body: "oi", created_at: 0 },
    } as ServerMessage)!;
    expect(roomDot(mine)).toBe(false);
  });

  it("deleting_the_unread_message_clears_the_room_dot", () => {
    const s = unreadRoom();
    const deleted = reduce(s, {
      type: "message_deleted",
      channel_id: 10,
      message_id: 5,
      latest_message_id: 3,
    } as ServerMessage)!;
    expect(roomDot(deleted)).toBe(false);
  });

  it("history_before_my_first_read_position_lights_no_room_dot", () => {
    // No read position for the room yet: the position falls back to the newest message (spec: history from before
    // my first position never counts).
    const s = state();
    const theirs = reduce(s, {
      type: "message_created",
      message: { id: 4, channel_id: 10, author_id: 2, client_id: "c4", body: "oi", created_at: 0 },
    } as ServerMessage)!;
    expect(theirs.reads.has(10)).toBe(false);
    expect(roomDot(theirs)).toBe(false);
  });

  it("read_updated_at_the_latest_clears_the_room_dot", () => {
    const read = reduce(unreadRoom(), {
      type: "read_updated",
      channel_id: 10,
      last_read_message_id: 5,
    } as ServerMessage)!;
    expect(roomDot(read)).toBe(false);
  });

  it("hello_ok_after_a_reconnect_recomputes_the_room_dot", () => {
    const s = unreadRoom();
    const hello = (lastRead: number) =>
      ({
        type: "hello_ok",
        api_version: 1,
        user: s.me,
        users: [...s.users.values()],
        channels: [...s.channels.values()],
        voice: [],
        share: s.share,
        reads: [{ channel_id: 10, last_read_message_id: lastRead }],
        latest: [{ channel_id: 10, message_id: 9 }],
        mentions: [],
        muted: [],
        status: "online",
        presence: [],
        server: { name: null, icon: null },
        share_viewers: [],
      }) as ServerMessage;
    expect(roomDot(reduce(s, hello(4))!)).toBe(true);
    expect(roomDot(reduce(s, hello(9))!)).toBe(false);
  });

  it("my_room_with_the_chat_minimized_lights_the_corner_and_the_row", () => {
    const s = unreadRoom();
    const call = inCall(10, { 1: { speaking: false, micMuted: false } });
    expect(callChatBadge(s, 10, false).dot).toBe(true);
    expect(roomDot(s, call, null)).toBe(true);
  });
});

describe("joinAction", () => {
  it("joins when idle or when the target is another channel", () => {
    expect(joinAction(idle, 10)).toBe("join");
    expect(joinAction({ ...idle, channelId: 10 }, 10)).toBe("join");
    expect(joinAction(inCall(10, {}), 11)).toBe("join");
  });

  it("ignores a click on the channel the call is already in or entering", () => {
    expect(joinAction(inCall(10, {}), 10)).toBe("ignore");
    expect(joinAction(inCall(10, {}, "connecting"), 10)).toBe("ignore");
    expect(joinAction(inCall(10, {}, "reconnecting"), 10)).toBe("ignore");
  });
});

describe("moveAction", () => {
  const channels = state().channels;

  it("follows a move only from a connected call into another room", () => {
    expect(moveAction(idle, 10, channels)).toBe("ignore");
    expect(moveAction({ ...idle, channelId: 10 }, 10, channels)).toBe("ignore");
    expect(moveAction(inCall(10, {}, "connecting"), 11, channels)).toBe("ignore");
    expect(moveAction(inCall(10, {}), 10, channels)).toBe("ignore");
    expect(moveAction(inCall(10, {}), 11, channels)).toBe("join");
  });

  it("ignores a move to a channel the app does not know as a voice room", () => {
    const withText = new Map(channels).set(12, { ...channel(12, "geral"), kind: "text" });
    expect(moveAction(inCall(10, {}), 99, withText)).toBe("ignore");
    expect(moveAction(inCall(10, {}), 12, withText)).toBe("ignore");
    expect(moveAction(inCall(10, {}), 11, undefined)).toBe("ignore");
  });
});

describe("meLocation", () => {
  it("is out of call when idle", () => {
    expect(meLocation(state(), idle)).toEqual({ text: copy.shell.outOfCall, inCall: false });
  });

  it("names the channel while in a call", () => {
    expect(meLocation(state(), inCall(10, {}))).toEqual({ text: "Em Geral", inCall: true });
  });

  it("is in the call while connecting or reconnecting", () => {
    expect(meLocation(state(), inCall(11, {}, "connecting")).inCall).toBe(true);
    expect(meLocation(state(), inCall(11, {}, "reconnecting")).text).toBe("Em Jogando");
  });

  it("is out of call for an unknown channel or without server state", () => {
    expect(meLocation(state(), inCall(99, {})).text).toBe(copy.shell.outOfCall);
    expect(meLocation(null, inCall(10, {})).text).toBe(copy.shell.outOfCall);
  });
});

describe("stageTiles", () => {
  it("puts me first, then the others by name, with call state", () => {
    const call = inCall(10, {
      3: { speaking: false, micMuted: true },
      2: { speaking: true, micMuted: false },
      1: { speaking: false, micMuted: false },
    });
    expect(stageTiles(state(), call, 1)).toEqual([
      { id: 1, name: "ana", photo: null, isMe: true, speaking: false, micMuted: false, deafened: false, sharing: false, serverMuted: false, serverDeafened: false, localMuted: false },
      { id: 2, name: "bia", photo: null, isMe: false, speaking: true, micMuted: false, deafened: false, sharing: false, serverMuted: false, serverDeafened: false, localMuted: false },
      { id: 3, name: "caio", photo: null, isMe: false, speaking: false, micMuted: true, deafened: false, sharing: false, serverMuted: false, serverDeafened: false, localMuted: false },
    ]);
  });

  it("carries who is sharing", () => {
    const call = inCall(10, {
      1: { speaking: false, micMuted: false, sharing: true },
      2: { speaking: false, micMuted: false },
    });
    expect(stageTiles(state(), call, 1).map((t) => [t.name, t.sharing])).toEqual([
      ["ana", true],
      ["bia", false],
    ]);
  });

  it("carries deafened on my tile only, alongside the mute", () => {
    const call = inCall(10, {
      1: { speaking: false, micMuted: true },
      2: { speaking: false, micMuted: true },
    });
    const tiles = stageTiles(state(), call, 1, true);
    expect(tiles.map((t) => [t.name, t.micMuted, t.deafened])).toEqual([
      ["ana", true, true],
      ["bia", true, false],
    ]);
  });

  it("never shows speaking for someone whose mic is off, me or remote", () => {
    const call = inCall(10, {
      1: { speaking: true, micMuted: true },
      2: { speaking: true, micMuted: true },
      3: { speaking: true, micMuted: false },
    });
    expect(stageTiles(state(), call, 1).map((t) => [t.name, t.speaking, t.micMuted])).toEqual([
      ["ana", false, true],
      ["bia", false, true],
      ["caio", true, false],
    ]);
  });

  it("hides disabled users and names unknown ones by id", () => {
    const call = inCall(10, {
      4: { speaking: false, micMuted: false },
      7: { speaking: false, micMuted: false },
    });
    expect(stageTiles(state(), call, 1).map((t) => t.name)).toEqual(["#7"]);
  });

  it("is empty when not in a call", () => {
    expect(stageTiles(state(), idle, 1)).toEqual([]);
  });
});

describe("withMySpeaking", () => {
  it("push-to-talk sets my speaking ring from the talk state, nobody else's", () => {
    const call = inCall(10, {
      1: { speaking: false, micMuted: false },
      2: { speaking: true, micMuted: false },
    });
    const talking = withMySpeaking(call, 1, true);
    expect(stageTiles(state(), talking, 1).map((t) => [t.name, t.speaking])).toEqual([
      ["ana", true],
      ["bia", true],
    ]);
    const closed = withMySpeaking(inCall(10, { 1: { speaking: true, micMuted: false } }), 1, false);
    expect(closed.participants.get(1)?.speaking).toBe(false);
    // The original view is not changed.
    expect(call.participants.get(1)?.speaking).toBe(false);
  });

  it("null (push-to-talk off) or me not in the call leaves the view as it is", () => {
    const call = inCall(10, { 2: { speaking: true, micMuted: false } });
    expect(withMySpeaking(call, 1, null)).toBe(call);
    expect(withMySpeaking(call, 1, true)).toBe(call);
  });

  describe("while the mic is held", () => {
    const held = (speaking: boolean) => ({
      ...inCall(10, { 1: { speaking, micMuted: false }, 2: { speaking: true, micMuted: false } }),
      micHeld: true,
    });

    it("my ring is off with push-to-talk off", () => {
      expect(withMySpeaking(held(true), 1, null).participants.get(1)?.speaking).toBe(false);
    });

    it("my ring is off with push-to-talk on, key down or up", () => {
      expect(withMySpeaking(held(true), 1, true).participants.get(1)?.speaking).toBe(false);
      expect(withMySpeaking(held(false), 1, true).participants.get(1)?.speaking).toBe(false);
      expect(withMySpeaking(held(true), 1, false).participants.get(1)?.speaking).toBe(false);
    });

    it("the others' rings stay", () => {
      expect(withMySpeaking(held(true), 1, null).participants.get(2)?.speaking).toBe(true);
    });

    it("me not in the call leaves the view as it is", () => {
      const call = { ...inCall(10, { 2: { speaking: true, micMuted: false } }), micHeld: true };
      expect(withMySpeaking(call, 1, null)).toBe(call);
    });
  });
});

describe("pttDockKey", () => {
  const view = { enabled: true, keyName: "V", talk: false, failed: false };

  it("names the key while push-to-talk is on and working", () => {
    expect(pttDockKey(view)).toBe("V");
  });

  it("is null while off or failed, so the pill shows the plain mic label", () => {
    expect(pttDockKey({ ...view, enabled: false })).toBeNull();
    expect(pttDockKey({ ...view, failed: true })).toBeNull();
  });
});

describe("stageStatus", () => {
  it("shows the server status when the call is connected or idle", () => {
    expect(stageStatus("online", "connected")).toEqual({ text: copy.main.status.online, tone: "ok" });
    expect(stageStatus("connecting", "idle")).toEqual({
      text: copy.main.status.connecting,
      tone: "muted",
    });
  });

  it("puts a lost server connection first", () => {
    expect(stageStatus("offline", "connected")).toEqual({
      text: copy.main.status.offline,
      tone: "danger",
    });
  });

  it("shows call progress", () => {
    expect(stageStatus("online", "connecting").text).toBe(copy.stage.call.connecting);
    expect(stageStatus("online", "reconnecting")).toEqual({
      text: copy.stage.call.reconnecting,
      tone: "muted",
    });
  });
});

describe("callRowStatus", () => {
  it("call_row_status_is_short_with_the_full_text_kept", () => {
    expect(callRowStatus("online", "connected")).toEqual({ text: "Conectado", full: "Conectado", tone: "ok" });
    expect(callRowStatus("online", "connecting")).toEqual({
      text: "Entrando...",
      full: "Entrando na chamada...",
      tone: "muted",
    });
    expect(callRowStatus("online", "reconnecting")).toEqual({
      text: "Reconectando...",
      full: "Reconectando à chamada...",
      tone: "muted",
    });
    expect(callRowStatus("connecting", "connected")).toEqual({
      text: "Conectando...",
      full: "Conectando ao servidor...",
      tone: "muted",
    });
    expect(callRowStatus("offline", "connected")).toEqual({
      text: "Sem conexão",
      full: "Sem conexão com o servidor. Tentando de novo...",
      tone: "danger",
    });
  });
});

describe("joinErrorText", () => {
  it("maps app errors", () => {
    expect(joinErrorText({ kind: "unreachable" })).toBe(copy.connection.unreachable);
  });

  it("has no microphone texts (a join no longer fails on the mic)", () => {
    expect(joinErrorText(new DOMException("x", "NotFoundError"))).toBe(copy.stage.joinFailed);
  });

  it("falls back to a generic message", () => {
    expect(joinErrorText(new Error("boom"))).toBe(copy.stage.joinFailed);
  });
});

describe("listen-only texts", () => {
  it("listen_only_notice_per_cause", () => {
    expect(listenOnlyNotice("missing")).toBe(
      "Você entrou só para ouvir: nenhum microfone encontrado. Conecte um e clique no microfone.",
    );
    expect(listenOnlyNotice("blocked")).toBe(
      "Você entrou só para ouvir: o acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança › Microfone. Depois clique no microfone.",
    );
    expect(listenOnlyNotice("failed")).toBe(
      "Você entrou só para ouvir: não foi possível ligar o microfone. Clique no microfone para tentar de novo.",
    );
  });

  it("meter_text_per_cause", () => {
    expect(micProblemMeterText("missing")).toBe("Nenhum microfone encontrado. Conecte um para medir o nível.");
    expect(micProblemMeterText("blocked")).toBe(
      "O acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança › Microfone.",
    );
    expect(micProblemMeterText("failed")).toBe("Não foi possível ligar o microfone para medir o nível.");
  });

  it("the_other_listen_only_texts_are_the_spec_ones", () => {
    expect(copy.stage.listenOnly.lost).toBe(
      "O microfone parou de funcionar. Você continua na chamada só para ouvir; clique no microfone para tentar de novo.",
    );
    expect(copy.stage.listenOnly.back).toBe("Microfone conectado. Os outros já podem ouvir você.");
    expect(copy.stage.listenOnly.backMuted).toBe("Microfone conectado. Você continua silenciado.");
    expect(copy.stage.dock.noMic).toBe("Sem microfone");
    expect(copy.shell.noMic).toBe("Sem microfone. Clique para tentar de novo.");
  });
});

describe("avatar", () => {
  it("uses the first letter, upper case", () => {
    expect(initials("bia")).toBe("B");
    expect(initials("  élio")).toBe("É");
    expect(initials("")).toBe("?");
  });

  it("picks a stable color from the fixed set", () => {
    expect(avatarColor(1)).toBe(avatarColor(1 + AVATAR_COLORS.length));
    expect(new Set([1, 2, 3, 4, 5, 6].map(avatarColor)).size).toBe(AVATAR_COLORS.length);
  });

  // Spec "Visual identity": white initials at >= 4.5:1, away from the accent and speak hues.
  // The same tokens the UI paints with (theme/tokens.css), not copies of their values.
  const token = (name: string): string => {
    const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(tokensCss);
    if (!m) throw new Error(`token ${name} not found in tokens.css`);
    return m[1]!;
  };
  const dist = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

  it.each(AVATAR_COLORS)("%s keeps white initials readable and off the accent/speak hues", (c) => {
    expect(contrast("#ffffff", c)).toBeGreaterThanOrEqual(4.5);
    const { c: chroma, h } = oklch(c);
    if (chroma >= 0.03) {
      expect(dist(h, oklch(token("--accent")).h)).toBeGreaterThanOrEqual(40);
      expect(dist(h, oklch(token("--speak")).h)).toBeGreaterThanOrEqual(40);
    }
  });

  it("is the planned set: teal, rust, rose, violet, blue, warm gray", () => {
    expect(AVATAR_COLORS).toEqual(["#2a6f7c", "#a8492e", "#a63d6a", "#6a4fb0", "#2a6a9e", "#66605a"]);
  });
});

describe("channel deleted mid-call", () => {
  const deleted = () => {
    const s = state();
    s.channels.delete(10);
    return s;
  };

  it("remembers the call's channel while it is known", () => {
    expect(rememberChannel(null, state(), inCall(10, {}))).toEqual({ id: 10, name: "Geral" });
    const memo = { id: 10, name: "Geral" };
    expect(rememberChannel(memo, deleted(), inCall(10, {}))).toBe(memo);
    expect(rememberChannel(memo, state(), idle)).toBeNull();
    expect(rememberChannel(memo, state(), inCall(11, {}))).toEqual({ id: 11, name: "Jogando" });
  });

  it("stage header keeps the last known name while the call is up", () => {
    const memo = { id: 10, name: "Geral" };
    expect(callChannelName(deleted(), inCall(10, {}), memo)).toBe("Geral");
    expect(callChannelName(state(), inCall(10, {}), null)).toBe("Geral");
    expect(callChannelName(deleted(), inCall(10, {}), { id: 11, name: "Jogando" })).toBeNull();
    expect(callChannelName(state(), idle, memo)).toBeNull();
  });

  it("own-user bar keeps the last known name while the call is up", () => {
    const memo = { id: 10, name: "Geral" };
    expect(meLocation(deleted(), inCall(10, {}), memo)).toEqual({ text: "Em Geral", inCall: true });
    expect(meLocation(deleted(), idle, memo)).toEqual({ text: copy.shell.outOfCall, inCall: false });
  });
});

describe("statusMarks", () => {
  const p = { micMuted: false, deafened: false, serverMuted: false, serverDeafened: false };

  it("shows nothing when neither is on", () => {
    expect(statusMarks(p)).toEqual({ icons: [], text: null });
  });

  it("shows the mic alone when only muted", () => {
    expect(statusMarks({ ...p, micMuted: true })).toEqual({
      icons: [{ name: "micOff", server: false }],
      text: copy.shell.micOff,
    });
  });

  it("shows mic-off on the left and headphones-off on the right when both", () => {
    expect(statusMarks({ ...p, micMuted: true, deafened: true })).toEqual({
      icons: [
        { name: "micOff", server: false },
        { name: "headOff", server: false },
      ],
      text: copy.shell.micAndAudioOff,
    });
  });

  it("shows headphones alone when deafened without mute", () => {
    expect(statusMarks({ ...p, deafened: true })).toEqual({
      icons: [{ name: "headOff", server: false }],
      text: copy.shell.audioOff,
    });
  });

  it("a server mute replaces the own mic mark", () => {
    expect(statusMarks({ ...p, micMuted: true, serverMuted: true })).toEqual({
      icons: [{ name: "micOff", server: true }],
      text: "Silenciado no servidor",
    });
  });

  it("a server deafen shows the headphones as a server mark", () => {
    expect(statusMarks({ ...p, micMuted: true, serverDeafened: true })).toEqual({
      icons: [{ name: "headOff", server: true }],
      text: "Áudio desativado no servidor",
    });
  });
});

describe("server and local flags in the models", () => {
  it("stageTiles carries the server flags from the user and the local mute", () => {
    const s = state();
    s.users.set(2, { ...s.users.get(2)!, server_muted: true });
    s.users.set(3, { ...s.users.get(3)!, server_deafened: true });
    const call = inCall(10, {
      1: { speaking: false, micMuted: false },
      2: { speaking: false, micMuted: false },
      3: { speaking: false, micMuted: false },
    });
    const tiles = stageTiles(s, call, 1, false, "", (id) => id === 3);
    expect(tiles.map((t) => [t.id, t.serverMuted, t.serverDeafened, t.localMuted])).toEqual([
      [1, false, false, false],
      [2, true, false, false],
      [3, false, true, true],
    ]);
  });

  it("sidebarChannels carries them too", () => {
    const s = state({ 10: { 2: off } });
    s.users.set(2, { ...s.users.get(2)!, server_muted: true });
    const people = sidebarChannels(s, idle, null, null, "", (id) => id === 2)[0]!.people;
    expect(people.map((x) => [x.serverMuted, x.serverDeafened, x.localMuted])).toEqual([[true, false, true]]);
  });
});

describe("dockShare", () => {
  const idle: ShareState = { status: "idle", codec: null, audio: false };

  it("idle and able to share: Compartilhar, enabled", () => {
    expect(dockShare(idle, true)).toEqual({ kind: "start", disabled: false, label: copy.stage.dock.share });
  });

  it("idle before the server's share settings: disabled, says it is waiting", () => {
    expect(dockShare(idle, false)).toEqual({ kind: "start", disabled: true, label: copy.stage.dock.waitingServer });
  });

  it("picking: no second dialog, no stop yet (closing the picker cancels)", () => {
    const picking: ShareState = { status: "picking", codec: null, audio: false };
    expect(dockShare(picking, true)).toEqual({ kind: "start", disabled: true, label: copy.stage.dock.share });
    expect(dockShare(picking, false)).toEqual({ kind: "start", disabled: true, label: copy.stage.dock.share });
  });

  it("live: the menu, whatever canShare says", () => {
    const live: ShareState = { status: "live", codec: "av1", audio: true };
    expect(dockShare(live, true)).toEqual({ kind: "live" });
    expect(dockShare(live, false)).toEqual({ kind: "live" });
  });
});

describe("shareCards", () => {
  const quiet = { speaking: false, micMuted: false };
  const watching = (watched: number[], focused: number | null) => ({ watched, focused, detached: null });
  const withWatch = (c: CallView, watched: number[], focused: number | null): CallView => ({
    ...c,
    watch: watching(watched, focused),
  });

  it("share_cards_list_sharers_with_watch_state", () => {
    const call = withWatch(
      inCall(10, {
        1: { ...quiet, sharing: true },
        2: { ...quiet, sharing: true, shareAudio: true },
        3: { ...quiet },
        4: { ...quiet, sharing: true },
        7: { ...quiet, sharing: true },
      }),
      [2],
      2,
    );
    expect(shareCards(state(), call, 1)).toEqual([
      { id: 2, name: "bia", photo: null, watched: true, focused: true, isMe: false, sharing: true, audio: true },
      { id: 7, name: "#7", photo: null, watched: false, focused: false, isMe: false, sharing: true, audio: false },
      { id: 1, name: "ana", photo: null, watched: false, focused: false, isMe: true, sharing: true, audio: false },
    ]);
  });

  it("focused_card_first", () => {
    const call = withWatch(
      inCall(10, { 1: { ...quiet, sharing: true }, 2: { ...quiet, sharing: true }, 3: { ...quiet, sharing: true } }),
      [2, 3],
      3,
    );
    expect(shareCards(state(), call, 1).map((c) => [c.name, c.focused, c.watched])).toEqual([
      ["caio", true, true],
      ["bia", false, true],
      ["ana", false, false],
    ]);
  });

  it("watched_non_sharer_shows_placeholder", () => {
    const call = withWatch(inCall(10, { 2: { ...quiet }, 3: { ...quiet, sharing: true } }), [2], 2);
    expect(shareCards(state(), call, 1)).toEqual([
      { id: 2, name: "bia", photo: null, watched: true, focused: true, isMe: false, sharing: false, audio: false },
      { id: 3, name: "caio", photo: null, watched: false, focused: false, isMe: false, sharing: true, audio: false },
    ]);
  });

  it("is empty when not in a call", () => {
    expect(shareCards(state(), idle, 1)).toEqual([]);
  });
});

describe("pipPhase", () => {
  const card = (o: Partial<ShareCard> = {}): ShareCard => ({
    id: 2,
    name: "ana",
    photo: null,
    watched: true,
    focused: true,
    isMe: false,
    sharing: true,
    audio: false,
    ...o,
  });

  it("shows_a_watched_live_share", () => {
    expect(pipPhase(2, card())).toBe("show");
  });

  it("waits_while_the_share_is_briefly_gone", () => {
    // A republish (codec switch, the sharer's reconnect) or my own reconnect.
    expect(pipPhase(2, card({ sharing: false }))).toBe("grace");
    expect(pipPhase(2, undefined)).toBe("grace");
  });

  it("closes_once_nothing_is_detached", () => {
    // Unwatched, left the call (pruned) or my leave: the detached id is cleared.
    expect(pipPhase(null, card())).toBe("close");
    expect(pipPhase(null, undefined)).toBe("close");
  });
});

describe("shareLayout", () => {
  const card = (id: number, name: string, o: Partial<ShareCard> = {}): ShareCard => ({
    id,
    name,
    photo: null,
    watched: false,
    focused: false,
    isMe: false,
    sharing: true,
    audio: false,
    ...o,
  });
  const ids = (l: ReturnType<typeof shareLayout>) => l.slots.map((s) => s.card.id);
  const mainId = (l: ReturnType<typeof shareLayout>) => l.slots.find((s) => s.main)?.card.id ?? null;

  it("is_empty_without_cards", () => {
    expect(shareLayout([])).toEqual({ mode: "cards-only", slots: [] });
  });

  it("shows_cards_only_when_nothing_is_watched", () => {
    const l = shareLayout([card(1, "bia"), card(2, "ana", { isMe: true })]);
    expect(l.mode).toBe("cards-only");
    expect(mainId(l)).toBeNull();
    expect(l.slots.every((s) => s.later)).toBe(true);
  });

  it("puts_the_focused_share_in_main", () => {
    const l = shareLayout([card(3, "caio", { watched: true, focused: true }), card(1, "ana", { watched: true })]);
    expect(l.mode).toBe("split");
    expect(mainId(l)).toBe(3);
  });

  it("is_solo_with_only_the_main_card", () => {
    expect(shareLayout([card(1, "ana", { watched: true, focused: true })]).mode).toBe("solo");
  });

  it("keeps_the_dom_order_by_name_whatever_the_focus", () => {
    // A detached player's <video> must never move in the DOM (React would move or remount it).
    const a = shareLayout([card(2, "bia", { watched: true, focused: true }), card(1, "ana", { watched: true })]);
    const b = shareLayout([card(1, "ana", { watched: true, focused: true }), card(2, "bia", { watched: true })]);
    expect(ids(a)).toEqual([1, 2]);
    expect(ids(b)).toEqual([1, 2]);
    expect(mainId(a)).toBe(2);
    expect(mainId(b)).toBe(1);
  });

  it("orders_same_names_by_id", () => {
    expect(ids(shareLayout([card(5, "ana"), card(4, "ana")]))).toEqual([4, 5]);
  });

  it("shows_unwatched_cards_after_the_watched_in_the_rail", () => {
    const l = shareLayout([
      card(3, "caio", { watched: true, focused: true }),
      card(2, "bia", { watched: true }),
      card(1, "ana"),
      card(4, "duda", { isMe: true }),
    ]);
    const later = Object.fromEntries(l.slots.map((s) => [s.card.id, s.later]));
    expect(later).toEqual({ 1: true, 2: false, 3: false, 4: true });
  });
});

describe("pipLeaveIsMine", () => {
  const a = { el: "a" };
  const b = { el: "b" };

  it("reports_when_nothing_is_in_pip_any_more", () => {
    expect(pipLeaveIsMine(null, a)).toBe(true);
  });

  it("reports_when_this_element_is_still_the_pip_element", () => {
    // Unmounted while in PiP: the exit is async, the element is still the PiP one.
    expect(pipLeaveIsMine(a, a)).toBe(true);
  });

  it("ignores_the_old_video_after_another_replaced_it", () => {
    expect(pipLeaveIsMine(b, a)).toBe(false);
  });
});

describe("pipSizeVars", () => {
  it("sizes_the_video_like_the_pip_window", () => {
    expect(pipSizeVars({ width: 960, height: 540 })).toEqual({ "--pip-w": "960px", "--pip-h": "540px" });
  });

  it("rounds_fractional_sizes", () => {
    expect(pipSizeVars({ width: 640.4, height: 359.6 })).toEqual({ "--pip-w": "640px", "--pip-h": "360px" });
  });

  it("is_null_for_an_empty_window", () => {
    // Not laid out yet: keep the grid size rather than a 0x0 element (lowest layer).
    expect(pipSizeVars({ width: 0, height: 360 })).toBeNull();
  });
});

describe("playerControls", () => {
  it("compact: only stop watching", () => {
    expect(playerControls({ compact: true, audio: true, canDetach: true, full: false })).toEqual(["unwatch"]);
  });

  it("main with audio and picture-in-picture: everything, in order", () => {
    expect(playerControls({ compact: false, audio: true, canDetach: true, full: false })).toEqual([
      "volume",
      "detach",
      "stats",
      "fullscreen",
      "unwatch",
    ]);
  });

  it("main without audio: no volume", () => {
    expect(playerControls({ compact: false, audio: false, canDetach: true, full: false })).toEqual([
      "detach",
      "stats",
      "fullscreen",
      "unwatch",
    ]);
  });

  it("main where picture-in-picture is unavailable: no detach", () => {
    expect(playerControls({ compact: false, audio: true, canDetach: false, full: false })).toEqual([
      "volume",
      "stats",
      "fullscreen",
      "unwatch",
    ]);
  });

  it("full screen: no stats (its dialog would open outside the full screen, unseen)", () => {
    expect(playerControls({ compact: false, audio: true, canDetach: true, full: true })).toEqual([
      "volume",
      "detach",
      "fullscreen",
      "unwatch",
    ]);
  });
});

describe("stageMeta", () => {
  it("is nothing until the first person is on the list", () => {
    expect(stageMeta(0, 0, false)).toBeNull();
    expect(stageMeta(0, 1, true)).toBeNull();
  });

  it("counts the people in the call", () => {
    expect(stageMeta(4, 0, false)).toBe("4 na chamada");
    expect(stageMeta(1, 2, false)).toBe("1 na chamada");
  });

  it("counts the live screens while watching", () => {
    expect(stageMeta(4, 1, true)).toBe("1 tela ao vivo");
    expect(stageMeta(4, 3, true)).toBe("3 telas ao vivo");
  });
});

describe("shown names and photos", () => {
  it("views use the display name, order by it and carry the photo", () => {
    const s = state({ 10: { 1: off, 2: off } });
    s.users.set(1, { ...user(1, "ana"), display_name: "Zeca", avatar: "z.webp" });
    s.users.set(2, { ...user(2, "bia"), display_name: "Ana" });
    const people = sidebarChannels(s, idle, null, null, "http://h")[0]!.people;
    expect(people.map((p) => [p.name, p.photo])).toEqual([
      ["Ana", null],
      ["Zeca", "http://h/files/z.webp"],
    ]);
    const call = inCall(10, { 1: { speaking: false, micMuted: false }, 2: { speaking: false, micMuted: false } });
    expect(stageTiles(s, call, 1, false, "http://h").map((t) => [t.name, t.photo])).toEqual([
      ["Zeca", "http://h/files/z.webp"],
      ["Ana", null],
    ]);
  });
});

describe("withMySpeaking while my mic is server-blocked", () => {
  it("my ring is off whatever the gate or push-to-talk say, the others' stay", () => {
    const call = inCall(10, { 1: { speaking: true, micMuted: false }, 2: { speaking: true, micMuted: false } });
    for (const talk of [null, true, false]) {
      const v = withMySpeaking(call, 1, talk, true);
      expect(v.participants.get(1)?.speaking).toBe(false);
      expect(v.participants.get(2)?.speaking).toBe(true);
    }
    expect(call.participants.get(1)?.speaking).toBe(true);
  });
});

describe("dropBanners", () => {
  it("drop_banners_per_rejoin_phase", () => {
    const waiting = { phase: "waiting", channelId: 7, reason: "server-restart", deadline: 1, nextAt: 1 } as const;
    expect(dropBanners(waiting, "server-restart", "Geral")).toEqual({
      drop: null,
      rejoin: "O servidor reiniciou. Voltando para Geral...",
    });
    const joining = { phase: "joining", channelId: 7, reason: "reconnect-failed", deadline: 1 } as const;
    expect(dropBanners(joining, "reconnect-failed", null)).toEqual({
      drop: null,
      rejoin: "A chamada caiu. Voltando para a sala...",
    });
    const timeout = { phase: "gave-up", channelId: 7, reason: "reconnect-failed", why: "timeout" } as const;
    expect(dropBanners(timeout, "reconnect-failed", "Geral")).toEqual({
      drop: "A chamada caiu e não deu para voltar em 2 minutos. Entre de novo no canal.",
      rejoin: null,
    });
    const restartTimeout = { ...timeout, reason: "server-restart" } as const;
    expect(dropBanners(restartTimeout, "server-restart", "Geral").drop).toBe(
      "A chamada caiu porque o servidor reiniciou, e não deu para voltar em 2 minutos. Entre de novo no canal.",
    );
    const gone = { phase: "gave-up", channelId: 7, reason: "server-restart", why: "channel-gone" } as const;
    expect(dropBanners(gone, "server-restart", null)).toEqual({
      drop: "A chamada terminou porque o canal foi apagado.",
      rejoin: null,
    });
    expect(dropBanners({ phase: "off" }, "removed", null)).toEqual({ drop: "Você foi removido da chamada.", rejoin: null });
    expect(dropBanners({ phase: "off" }, null, null)).toEqual({ drop: null, rejoin: null });
  });
});

describe("rejoin actions", () => {
  const waiting = { phase: "waiting", channelId: 7, reason: "server-restart", deadline: 1, nextAt: 1 } as const;
  const joining = { phase: "joining", channelId: 7, reason: "server-restart", deadline: 1 } as const;
  const gaveUp = { phase: "gave-up", channelId: 7, reason: "server-restart", why: "timeout" } as const;

  it("cancelling_from_the_banner_during_an_attempt_leaves_the_call", () => {
    expect(rejoinCancel("banner", joining)).toEqual({ cancel: true, leaveCall: true, hideDrop: true });
    expect(rejoinCancel("banner", waiting)).toEqual({ cancel: true, leaveCall: false, hideDrop: true });
  });

  it("every_person_action_ends_the_rejoin", () => {
    for (const by of ["room", "move", "leave", "logout", "tray"] as const) {
      for (const v of [waiting, joining, gaveUp]) {
        // A room click or a move joins (superseding the attempt); leave, logout and the tray leave themselves.
        expect(rejoinCancel(by, v)).toEqual({ cancel: true, leaveCall: false, hideDrop: false });
      }
    }
    expect(rejoinCancel("room", { phase: "off" })).toEqual({ cancel: false, leaveCall: false, hideDrop: false });
  });

  it("an_attempt_keeps_the_page_and_the_stage_messages", () => {
    expect(joinStart(true)).toEqual({ showStage: false, clearMessages: false });
    expect(joinStart(false)).toEqual({ showStage: true, clearMessages: true });
  });
});

describe("meterProblem", () => {
  it("meter_problem_per_state", () => {
    expect(meterProblem({ inCall: true, hasMic: true, callProblem: "blocked", preview: null })).toBeNull();
    expect(meterProblem({ inCall: true, hasMic: true, callProblem: null, preview: null })).toBeNull();
    expect(meterProblem({ inCall: true, hasMic: false, callProblem: "blocked", preview: null })).toBe("blocked");
    expect(meterProblem({ inCall: true, hasMic: false, callProblem: null, preview: "blocked" })).toBeNull();
    expect(meterProblem({ inCall: false, hasMic: false, callProblem: null, preview: "blocked" })).toBe("blocked");
    expect(meterProblem({ inCall: false, hasMic: false, callProblem: null, preview: "missing" })).toBe("missing");
    expect(meterProblem({ inCall: false, hasMic: false, callProblem: null, preview: null })).toBeNull();
  });

  it("open_mic_settings_text_is_the_spec_one", () => {
    expect(copy.shell.openMicSettings).toBe("Abrir configurações do Windows");
  });
});
