import { describe, expect, it } from "vitest";
import type { Message, MessagePage } from "@api/index";
import type { TimerLike } from "../lib/ws";
import { ChatSession, type ChatTransport } from "../chat/session";
import { defaultSettings } from "../settings/settings";
import {
  NO_CHAT,
  callEndedPlace,
  chatActive,
  chatEscYields,
  chatLayout,
  chatStep,
  composerFocusFor,
  escAction,
  joinSucceeded,
  joinedPlace,
  myChatShown,
  openChat,
  shownChat,
  takesComposerFocus,
  withoutDeletedChat,
  type ChatPlace,
} from "./chat-place";

const ROOM = 5;
const OTHER_ROOM = 6;
const TEXT = 7;

const out = { inCall: false, myRoomId: null, watching: false } as const;

/** The view Shell derives from a place: in a call in `myRoomId` (null = out of a call). */
const viewOf = (p: ChatPlace, myRoomId: number | null, watching = false) => ({
  inCall: myRoomId !== null,
  myRoomId,
  openChatId: p.open,
  inCallOpen: p.inCallOpen,
  watching,
});
const ctx = (myRoomId: number | null) => ({ inCall: myRoomId !== null, myRoomId });

describe("chatLayout out of a call", () => {
  it("out_of_call_open_chat_is_the_stage", () => {
    expect(chatLayout({ ...out, openChatId: ROOM, inCallOpen: false })).toBe("stage");
    // The in-call choice does not open anything out of a call.
    expect(chatLayout({ ...out, openChatId: null, inCallOpen: true })).toBe("none");
    expect(chatLayout({ ...out, openChatId: null, inCallOpen: false })).toBe("none");
  });

  it("the_app_starts_on_the_out_of_call_screen", () => {
    expect(NO_CHAT).toEqual({ open: null, inCallOpen: false, call: null });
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
    expect(openChat(NO_CHAT, ROOM, { inCall: false, myRoomId: null })).toEqual({
      open: ROOM,
      inCallOpen: false,
      call: null,
    });
    const open: ChatPlace = { open: ROOM, inCallOpen: false, call: null };
    expect(openChat(open, OTHER_ROOM, { inCall: false, myRoomId: null })).toEqual({
      open: OTHER_ROOM,
      inCallOpen: false,
      call: null,
    });
    // The same chat again: nothing changes (the row button is not a toggle).
    expect(openChat(open, ROOM, { inCall: false, myRoomId: null })).toBe(open);
  });

  it("joining_the_rooms_call_hands_its_chat_to_the_in_call_rule", () => {
    const open: ChatPlace = { open: ROOM, inCallOpen: false, call: null };
    expect(joinedPlace(open, ROOM, false)).toEqual({ open: null, inCallOpen: false, call: ROOM });
    expect(joinedPlace(open, ROOM, true)).toEqual({ open: null, inCallOpen: true, call: ROOM });
  });

  it("a_deleted_room_takes_its_open_chat_with_it", () => {
    const open: ChatPlace = { open: ROOM, inCallOpen: true, call: OTHER_ROOM };
    expect(withoutDeletedChat(open, (id) => id !== ROOM)).toEqual({ open: null, inCallOpen: true, call: OTHER_ROOM });
    expect(withoutDeletedChat(open, () => true)).toBe(open);
    expect(withoutDeletedChat(NO_CHAT, () => false)).toBe(NO_CHAT);
  });
});

describe("the chat in a call", () => {
  it("first_call_starts_minimized", () => {
    expect(defaultSettings.chatOpenInCall).toBe(false);
    const place = joinedPlace(NO_CHAT, ROOM, defaultSettings.chatOpenInCall);
    expect(place).toEqual({ open: null, inCallOpen: false, call: ROOM });
    // Minimized: the perch screen, nothing on the stage, Esc left alone.
    expect(shownChat(viewOf(place, ROOM))).toBeNull();
    expect(chatLayout(viewOf(place, ROOM))).toBe("none");
    expect(escAction(viewOf(place, ROOM))).toBeNull();
  });

  it("last_choice_holds_across_rooms", () => {
    // Room A: the corner button opens my room's chat, and the choice is saved.
    const inA = joinedPlace(NO_CHAT, ROOM, false);
    const opened = chatStep(inA, { kind: "my-chat" }, ctx(ROOM));
    expect(opened.save).toBe(true);
    // Leaving saves nothing; joining room B opens its chat by the saved choice.
    const left = callEndedPlace(opened.place, false);
    expect(left).toEqual(NO_CHAT);
    const inB = joinedPlace(left, OTHER_ROOM, opened.save!);
    expect(shownChat(viewOf(inB, OTHER_ROOM))).toBe(OTHER_ROOM);
    expect(chatLayout(viewOf(inB, OTHER_ROOM))).toBe("stage-under-band");
    // Minimizing in B is saved too, and the next call starts minimized.
    const min = chatStep(inB, { kind: "my-chat" }, ctx(OTHER_ROOM));
    expect(min.save).toBe(false);
    const again = joinedPlace(callEndedPlace(min.place, false), ROOM, min.save!);
    expect(chatLayout(viewOf(again, ROOM))).toBe("none");
  });

  it("in_call_open_chat_shrinks_the_call_to_the_band", () => {
    const place = joinedPlace(NO_CHAT, ROOM, true);
    const v = viewOf(place, ROOM);
    expect(shownChat(v)).toBe(ROOM);
    expect(chatLayout(v)).toBe("stage-under-band");
    // The band's chat button is lit; the same click minimizes back to the perch.
    expect(myChatShown(v)).toBe(true);
    const min = chatStep(place, { kind: "my-chat" }, ctx(ROOM));
    expect(chatLayout(viewOf(min.place, ROOM))).toBe("none");
    expect(myChatShown(viewOf(min.place, ROOM))).toBe(false);
    // My room's row button opens it in the same place.
    const row = chatStep(min.place, { kind: "row", channelId: ROOM }, ctx(ROOM));
    expect(row.place).toEqual(place);
  });

  it("another_chat_in_a_call_has_no_band", () => {
    for (const mine of [false, true]) {
      const place = joinedPlace(NO_CHAT, ROOM, mine);
      const other = chatStep(place, { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM)).place;
      const v = viewOf(other, ROOM);
      expect(shownChat(v)).toBe(OTHER_ROOM);
      expect(chatLayout(v)).toBe("stage-in-call");
      // The band's button is not lit (it leads to my room's chat).
      expect(myChatShown(v)).toBe(false);
      // X or Esc goes back to the perch, not to my room's chat.
      expect(escAction(v)).toBe("close");
      const closed = chatStep(other, { kind: "dismiss" }, ctx(ROOM)).place;
      expect(chatLayout(viewOf(closed, ROOM))).toBe("none");
      // The band's chat button leads to my room's chat.
      const toMine = chatStep(other, { kind: "my-chat" }, ctx(ROOM)).place;
      expect(shownChat(viewOf(toMine, ROOM))).toBe(ROOM);
      expect(myChatShown(viewOf(toMine, ROOM))).toBe(true);
    }
  });

  it("a_text_channel_in_a_call_has_no_band", () => {
    const place = joinedPlace(NO_CHAT, ROOM, true);
    const text = chatStep(place, { kind: "row", channelId: TEXT }, ctx(ROOM)).place;
    expect(chatLayout(viewOf(text, ROOM))).toBe("stage-in-call");
    expect(chatLayout({ ...viewOf(text, ROOM), watching: true })).toBe("panel");
  });

  it("back_to_call_closes_only_another_chat", () => {
    const mine = joinedPlace(NO_CHAT, ROOM, true);
    // My room's chat open, or the perch: nothing changes (same object).
    expect(chatStep(mine, { kind: "back-to-call" }, ctx(ROOM)).place).toBe(mine);
    const perch = joinedPlace(NO_CHAT, ROOM, false);
    expect(chatStep(perch, { kind: "back-to-call" }, ctx(ROOM)).place).toBe(perch);
    // Another chat: it closes, nothing is saved, no focus move.
    const other = chatStep(mine, { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM)).place;
    const back = chatStep(other, { kind: "back-to-call" }, ctx(ROOM));
    expect(back).toEqual({ place: { ...other, open: null }, save: null, focus: null });
    expect(chatLayout(viewOf(back.place, ROOM))).toBe("none");
    // Out of a call: nothing.
    const out = { open: OTHER_ROOM, inCallOpen: false, call: null };
    expect(chatStep(out, { kind: "back-to-call" }, { inCall: false, myRoomId: null }).place).toBe(out);
  });

  it("watching_puts_any_chat_in_the_panel", () => {
    const mine = joinedPlace(NO_CHAT, ROOM, true);
    expect(chatLayout(viewOf(mine, ROOM, true))).toBe("panel");
    const other = chatStep(mine, { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM)).place;
    expect(chatLayout(viewOf(other, ROOM, true))).toBe("panel");
    expect(shownChat(viewOf(other, ROOM, true))).toBe(OTHER_ROOM);
    // Minimized, nothing opens beside the video.
    expect(chatLayout(viewOf(joinedPlace(NO_CHAT, ROOM, false), ROOM, true))).toBe("none");
    // Esc closes the panel: my room's chat minimizes, another room's chat closes.
    expect(escAction(viewOf(mine, ROOM, true))).toBe("minimize");
    expect(chatLayout(viewOf(chatStep(mine, { kind: "dismiss" }, ctx(ROOM)).place, ROOM, true))).toBe("none");
    expect(chatLayout(viewOf(chatStep(other, { kind: "dismiss" }, ctx(ROOM)).place, ROOM, true))).toBe("none");
  });

  it("esc_minimizes_in_a_call", () => {
    const place = joinedPlace(NO_CHAT, ROOM, true);
    expect(escAction(viewOf(place, ROOM))).toBe("minimize");
    const step = chatStep(place, { kind: "dismiss" }, ctx(ROOM));
    expect(step.place).toEqual({ open: null, inCallOpen: false, call: ROOM });
    expect(step.save).toBe(false);
    // Focus goes to the corner chat button that takes the band's place.
    expect(step.focus).toEqual({ kind: "corner" });
  });

  it("leaving_the_call_closes_the_in_call_chat", () => {
    const mine = joinedPlace(NO_CHAT, ROOM, true);
    const other = chatStep(mine, { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM)).place;
    for (const place of [mine, other, joinedPlace(NO_CHAT, ROOM, false)]) {
      const left = callEndedPlace(place, false);
      expect(left).toEqual(NO_CHAT);
      // Back to the out-of-call screen.
      expect(chatLayout(viewOf(left, null))).toBe("none");
    }
    // Still in the call (or switching rooms): nothing changes.
    expect(callEndedPlace(mine, true)).toBe(mine);
  });
});

describe("joining and leaving (ruling 1)", () => {
  it("joining_closes_any_other_chat", () => {
    const outside: ChatPlace = { open: OTHER_ROOM, inCallOpen: false, call: null };
    expect(joinedPlace(outside, ROOM, false)).toEqual({ open: null, inCallOpen: false, call: ROOM });
    // Switching calls with another room's chat open closes it too.
    const inA = chatStep(joinedPlace(NO_CHAT, ROOM, true), { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM)).place;
    expect(joinedPlace(inA, 7, true)).toEqual({ open: null, inCallOpen: true, call: 7 });
  });

  it("a_failed_join_keeps_the_out_of_call_chat", () => {
    // The place changes only once the join succeeds: a failed join never applies `joinedPlace`, and the
    // call ending afterwards leaves the out-of-call chat as it was.
    const outside: ChatPlace = { open: ROOM, inCallOpen: false, call: null };
    expect(callEndedPlace(outside, false)).toBe(outside);
    expect(chatLayout(viewOf(outside, null))).toBe("stage");
  });

  it("a_failed_switch_ends_the_call_and_closes_its_chat", () => {
    const inA = joinedPlace(NO_CHAT, ROOM, true);
    // While the switch connects the call is still up; when it fails the call is over.
    expect(callEndedPlace(inA, true)).toBe(inA);
    expect(callEndedPlace(inA, false)).toEqual(NO_CHAT);
  });
});

describe("the saved choice and the focus (rulings 2 and 3)", () => {
  it("every_open_and_minimize_in_a_call_is_saved", () => {
    const min = joinedPlace(NO_CHAT, ROOM, false);
    // Corner button, my room's row button, the band's button while another chat is open: open, saved.
    expect(chatStep(min, { kind: "my-chat" }, ctx(ROOM)).save).toBe(true);
    expect(chatStep(min, { kind: "row", channelId: ROOM }, ctx(ROOM)).save).toBe(true);
    const other = chatStep(min, { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM)).place;
    expect(chatStep(other, { kind: "my-chat" }, ctx(ROOM)).save).toBe(true);
    // The band's button and Esc (or the panel's X) on my room's chat: minimize, saved.
    const open = joinedPlace(NO_CHAT, ROOM, true);
    expect(chatStep(open, { kind: "my-chat" }, ctx(ROOM)).save).toBe(false);
    expect(chatStep(open, { kind: "dismiss" }, ctx(ROOM)).save).toBe(false);
  });

  it("another_rooms_chat_and_out_of_call_chats_save_nothing", () => {
    const open = joinedPlace(NO_CHAT, ROOM, true);
    const other = chatStep(open, { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM));
    expect(other.save).toBeNull();
    expect(chatStep(other.place, { kind: "dismiss" }, ctx(ROOM)).save).toBeNull();
    const outside = chatStep(NO_CHAT, { kind: "row", channelId: ROOM }, ctx(null));
    expect(outside.save).toBeNull();
    expect(chatStep(outside.place, { kind: "dismiss" }, ctx(null)).save).toBeNull();
  });

  it("closing_returns_focus_to_the_rooms_chat_button", () => {
    const outside = chatStep(NO_CHAT, { kind: "row", channelId: OTHER_ROOM }, ctx(null));
    expect(outside.focus).toBeNull();
    expect(chatStep(outside.place, { kind: "dismiss" }, ctx(null)).focus).toEqual({
      kind: "room",
      channelId: OTHER_ROOM,
    });
    const other = chatStep(joinedPlace(NO_CHAT, ROOM, false), { kind: "row", channelId: OTHER_ROOM }, ctx(ROOM));
    expect(chatStep(other.place, { kind: "dismiss" }, ctx(ROOM)).focus).toEqual({
      kind: "room",
      channelId: OTHER_ROOM,
    });
  });

  it("minimizing_focuses_the_corner_button_and_opening_the_bands", () => {
    const min = joinedPlace(NO_CHAT, ROOM, false);
    const opened = chatStep(min, { kind: "my-chat" }, ctx(ROOM));
    expect(opened.focus).toEqual({ kind: "band" });
    expect(chatStep(opened.place, { kind: "my-chat" }, ctx(ROOM)).focus).toEqual({ kind: "corner" });
    // With nothing to dismiss, Esc changes nothing.
    const none = chatStep(min, { kind: "dismiss" }, ctx(ROOM));
    expect(none).toEqual({ place: min, save: null, focus: null });
  });
});

describe("the composer after a pointer open (M3)", () => {
  it("a_pointer_open_asks_for_the_shown_chats_composer", () => {
    // Sidebar chat button, corner button, band chat button: whatever is shown after the step.
    const outside = chatStep(NO_CHAT, { kind: "row", channelId: OTHER_ROOM }, ctx(null)).place;
    expect(composerFocusFor("pointer", shownChat(viewOf(outside, null)))).toBe(OTHER_ROOM);
    const min = joinedPlace(NO_CHAT, ROOM, false);
    const opened = chatStep(min, { kind: "my-chat" }, ctx(ROOM)).place;
    expect(composerFocusFor("pointer", shownChat(viewOf(opened, ROOM)))).toBe(ROOM);
    // "Entrar na chamada" landing in my room's open chat.
    expect(composerFocusFor("pointer", shownChat(viewOf(joinedPlace(outside, OTHER_ROOM, true), OTHER_ROOM)))).toBe(
      OTHER_ROOM,
    );
    // Minimizing (or landing minimized) shows no chat: nothing to focus.
    expect(composerFocusFor("pointer", shownChat(viewOf(min, ROOM)))).toBeNull();
  });

  it("a_keyboard_open_keeps_the_focus_rules", () => {
    expect(composerFocusFor("keyboard", ROOM)).toBeNull();
    expect(composerFocusFor(null, ROOM)).toBeNull();
  });

  it("the_composer_takes_the_focus_once_its_chats_list_is_ready", () => {
    expect(takesComposerFocus(ROOM, ROOM, false)).toBe(false);
    expect(takesComposerFocus(ROOM, ROOM, true)).toBe(true);
    expect(takesComposerFocus(ROOM, OTHER_ROOM, true)).toBe(false);
    expect(takesComposerFocus(null, ROOM, true)).toBe(false);
    // An open dialog keeps its focus.
    expect(takesComposerFocus(ROOM, ROOM, true, true)).toBe(false);
  });
});

describe("fix round 1", () => {
  it("chat_esc_yields_to_dialogs_and_full_screen", () => {
    expect(chatEscYields({ fullscreen: false, modalOpen: false })).toBe(false);
    // An open dialog (aria-modal) takes Esc first, even when the chat's layer mounted after it.
    expect(chatEscYields({ fullscreen: false, modalOpen: true })).toBe(true);
    // Full screen: Esc is the browser's.
    expect(chatEscYields({ fullscreen: true, modalOpen: false })).toBe(true);
  });

  it("a_full_screen_share_does_not_count_the_chat_as_read", () => {
    expect(chatActive({ windowHidden: false, fullscreen: false })).toBe(true);
    expect(chatActive({ windowHidden: false, fullscreen: true })).toBe(false);
    expect(chatActive({ windowHidden: true, fullscreen: false })).toBe(false);
  });

  it("a_join_moves_the_place_only_once_connected_to_that_room", () => {
    // A, then B, then A again: the first A's join returns early while the second A is still connecting.
    expect(joinSucceeded({ status: "connecting", channelId: ROOM }, ROOM)).toBe(false);
    // The second A's join resolves once connected.
    expect(joinSucceeded({ status: "connected", channelId: ROOM }, ROOM)).toBe(true);
    // A superseded join for another room, a reconnecting call, or no call at all: no move.
    expect(joinSucceeded({ status: "connected", channelId: OTHER_ROOM }, ROOM)).toBe(false);
    expect(joinSucceeded({ status: "reconnecting", channelId: ROOM }, ROOM)).toBe(false);
    expect(joinSucceeded({ status: "idle", channelId: null }, ROOM)).toBe(false);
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
/** These tests send no image. */
const noUploads = () => ({ done: new Promise<never>(() => {}), abort: () => {} });
const noObjectUrls = { create: () => "blob:none", revoke: () => {} };
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const msg = (id: number, over: Partial<Message> = {}): Message => ({
  id,
  channel_id: ROOM,
  author_id: 2,
  client_id: `c-${id}`,
  body: `m${id}`,
  created_at: 1_800_000_000 + id,
  edited_at: null,
  mentions: [],
  mentions_everyone: false,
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
      upload: noUploads,
      objectUrls: noObjectUrls,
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
    session.onServerMessage({ type: "message_deleted", channel_id: ROOM, message_id: 2, latest_message_id: 4 });
    post.resolve(msg(5, { author_id: 1, client_id: "c-mine" }));
    await flush();
    expect(session.store.get().list).toBeNull();
    expect(session.store.get().channelId).toBeNull();
  });
});

describe("text channels", () => {
  it("text_channel_opens_in_the_panel_while_watching", () => {
    const step = chatStep({ ...NO_CHAT, call: ROOM }, { kind: "row", channelId: TEXT }, ctx(ROOM));
    expect(step.place.open).toBe(TEXT);
    expect(step.place.call).toBe(ROOM);
    expect(chatLayout({ ...viewOf(step.place, ROOM), watching: true })).toBe("panel");
  });

  it("esc_closes_a_text_channel_in_a_call", () => {
    const place: ChatPlace = { open: TEXT, inCallOpen: false, call: ROOM };
    expect(escAction(viewOf(place, ROOM, true))).toBe("close");
    const step = chatStep(place, { kind: "dismiss" }, ctx(ROOM));
    expect(step.place.open).toBeNull();
    expect(step.save).toBeNull();
    expect(step.focus).toEqual({ kind: "room", channelId: TEXT });
  });

  it("deleted_text_channel_closes_its_chat", () => {
    const place: ChatPlace = { open: TEXT, inCallOpen: false, call: null };
    expect(withoutDeletedChat(place, (id) => id !== TEXT).open).toBeNull();
  });
});
