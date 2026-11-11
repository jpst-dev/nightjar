import { describe, expect, it } from "vitest";
import type { Message, MessagePage } from "@api/index";
import type { TimerLike } from "../lib/ws";
import { ChatSession, type ChatTransport } from "../chat/session";
import {
  NO_CHAT,
  chatLayout,
  escAction,
  joinedPlace,
  openChat,
  withoutDeletedChat,
  type ChatPlace,
} from "./chat-place";

const ROOM = 5;
const OTHER_ROOM = 6;

const out = { inCall: false, myRoomId: null, watching: false } as const;

describe("chatLayout out of a call", () => {
  it("out_of_call_open_chat_is_the_stage", () => {
    expect(chatLayout({ ...out, openChatId: ROOM, inCallOpen: false })).toBe("stage");
    // The in-call choice does not open anything out of a call.
    expect(chatLayout({ ...out, openChatId: null, inCallOpen: true })).toBe("none");
    expect(chatLayout({ ...out, openChatId: null, inCallOpen: false })).toBe("none");
  });

  it("the_app_starts_on_the_out_of_call_screen", () => {
    expect(NO_CHAT).toEqual({ open: null, inCallOpen: false });
    expect(chatLayout({ ...out, openChatId: NO_CHAT.open, inCallOpen: NO_CHAT.inCallOpen })).toBe("none");
  });
});

describe("escAction", () => {
  it("esc_closes_out_of_a_call", () => {
    expect(escAction({ inCall: false, myRoomId: null, openChatId: ROOM, inCallOpen: false })).toBe("close");
  });

  it("esc_does_nothing_with_no_chat", () => {
    expect(escAction({ inCall: false, myRoomId: null, openChatId: null, inCallOpen: false })).toBeNull();
    expect(escAction({ inCall: false, myRoomId: null, openChatId: null, inCallOpen: true })).toBeNull();
    expect(escAction({ inCall: true, myRoomId: ROOM, openChatId: null, inCallOpen: false })).toBeNull();
  });
});

describe("the place model", () => {
  it("opening_a_rooms_chat_out_of_a_call_sets_it_open", () => {
    expect(openChat(NO_CHAT, ROOM, { inCall: false, myRoomId: null })).toEqual({ open: ROOM, inCallOpen: false });
    const open: ChatPlace = { open: ROOM, inCallOpen: false };
    expect(openChat(open, OTHER_ROOM, { inCall: false, myRoomId: null })).toEqual({
      open: OTHER_ROOM,
      inCallOpen: false,
    });
    // The same chat again: nothing changes (the row button is not a toggle).
    expect(openChat(open, ROOM, { inCall: false, myRoomId: null })).toBe(open);
  });

  it("joining_the_rooms_call_hands_its_chat_to_the_in_call_rule", () => {
    const open: ChatPlace = { open: ROOM, inCallOpen: false };
    expect(joinedPlace(open, ROOM)).toEqual({ open: null, inCallOpen: false });
    // Another room's chat stays open (in a call it sits under my call's band).
    expect(joinedPlace(open, OTHER_ROOM)).toBe(open);
  });

  it("a_deleted_room_takes_its_open_chat_with_it", () => {
    const open: ChatPlace = { open: ROOM, inCallOpen: true };
    expect(withoutDeletedChat(open, (id) => id !== ROOM)).toEqual({ open: null, inCallOpen: true });
    expect(withoutDeletedChat(open, () => true)).toBe(open);
    expect(withoutDeletedChat(NO_CHAT, () => false)).toBe(NO_CHAT);
  });
});

// ---- the session and the place together ----

type Call = { method: string; path: string; resolve(v: unknown): void; reject(e: unknown): void };

function fakeTransport() {
  const calls: Call[] = [];
  const make =
    (method: string) =>
    (path: string): Promise<unknown> =>
      new Promise((resolve, reject) => calls.push({ method, path, resolve, reject }));
  return { calls, transport: { get: make("get"), post: make("post"), patch: make("patch"), del: make("del") } };
}

const noTimers: TimerLike = { setTimeout: () => 0, clearTimeout: () => {} };
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const msg = (id: number, over: Partial<Message> = {}): Message => ({
  id,
  channel_id: ROOM,
  author_id: 2,
  client_id: `c-${id}`,
  body: `m${id}`,
  created_at: 1_800_000_000 + id,
  edited_at: null,
  ...over,
});

describe("deleting the open room", () => {
  it("deleting_the_open_room_closes_its_chat", async () => {
    const { calls, transport } = fakeTransport();
    const session = new ChatSession({
      transport: transport as unknown as ChatTransport,
      myId: 1,
      timers: noTimers,
      newClientId: () => "c-mine",
    });
    let place = openChat(NO_CHAT, ROOM, { inCall: false, myRoomId: null });
    const opening = session.open(ROOM, 3, 3);
    calls.at(-1)!.resolve({ messages: [msg(1), msg(2), msg(3)], has_more: false } satisfies MessagePage);
    await opening;
    session.send("ainda enviando");
    const post = calls.at(-1)!;
    expect(post.method).toBe("post");

    // The event: the session closes its chat, and the place drops the room the state no longer has.
    session.onServerMessage({ type: "channel_deleted", channel_id: ROOM });
    const channels = new Set([OTHER_ROOM]);
    place = withoutDeletedChat(place, (id) => channels.has(id));
    expect(session.store.get()).toEqual({
      channelId: null,
      status: "idle",
      list: null,
      loadingOlder: false,
      loadingNewer: false,
    });
    expect(chatLayout({ ...out, openChatId: place.open, inCallOpen: place.inCallOpen })).toBe("none");
    expect(escAction({ inCall: false, myRoomId: null, openChatId: place.open, inCallOpen: false })).toBeNull();

    // Later events for that id and the pending send's late answer change nothing and throw nothing.
    session.onServerMessage({ type: "message_created", message: msg(4) });
    session.onServerMessage({ type: "message_updated", message: msg(3, { body: "x" }) });
    session.onServerMessage({ type: "message_deleted", channel_id: ROOM, message_id: 2 });
    post.resolve(msg(5, { author_id: 1, client_id: "c-mine" }));
    await flush();
    expect(session.store.get().list).toBeNull();
    expect(session.store.get().channelId).toBeNull();
  });
});
