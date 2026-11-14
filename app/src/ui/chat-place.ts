// Where a room's chat sits (spec "Chat structure"): the stage out of a call; in a call my room's chat sits under my
// call's band, another chat has its own head (no band), and while watching a share any chat is in the side panel.
// Pure: Shell keeps the place in state and renders the layout.

/**
 * `open`: a chat opened from a room row's button (out of a call, the stage's chat; in a call, another room's
 * chat). `inCallOpen`: my room's chat is open in a call (false = minimized). `call`: the room whose call this
 * place follows, set once a join succeeds; null out of a call, and while a join from outside is still connecting.
 */
export type ChatPlace = { open: number | null; inCallOpen: boolean; call: number | null };

export type ChatLayout = "none" | "stage" | "stage-under-band" | "stage-in-call" | "panel";

export type ChatPlaceView = {
  inCall: boolean;
  /** The room of my call; null out of a call. */
  myRoomId: number | null;
  openChatId: number | null;
  inCallOpen: boolean;
};

/** The app starts on the out-of-call screen, never on the last chat. */
export const NO_CHAT: ChatPlace = { open: null, inCallOpen: false, call: null };

/** The chat on screen: out of a call the open one; in a call another room's chat, else mine while it is open. */
export function shownChat(v: ChatPlaceView): number | null {
  if (!v.inCall) return v.openChatId;
  if (v.openChatId !== null) return v.openChatId;
  return v.inCallOpen ? v.myRoomId : null;
}

/** In a call, my room's chat is the one on screen: the band's chat button is lit. */
export function myChatShown(v: ChatPlaceView): boolean {
  return v.inCall && v.myRoomId !== null && shownChat(v) === v.myRoomId;
}

export function chatLayout(v: ChatPlaceView & { watching: boolean }): ChatLayout {
  if (shownChat(v) === null) return "none";
  if (!v.inCall) return "stage";
  if (v.watching) return "panel";
  return myChatShown(v) ? "stage-under-band" : "stage-in-call";
}

/**
 * What Esc (and the chat's X) does (when no dialog, menu or full screen takes it first): out of a call it closes
 * the chat; in a call another room's chat closes (back to the perch) and my room's chat minimizes.
 */
export function escAction(v: ChatPlaceView): "close" | "minimize" | null {
  if (v.openChatId !== null) return "close";
  if (v.inCall && v.inCallOpen && v.myRoomId !== null) return "minimize";
  return null;
}

/**
 * A room row's chat button. In a call my own room's chat opens in its in-call place, and another room's chat
 * replaces whatever was shown (closing it goes back to the perch). Same chat: unchanged.
 */
export function openChat(
  place: ChatPlace,
  channelId: number,
  v: { inCall: boolean; myRoomId: number | null },
): ChatPlace {
  if (v.inCall && channelId === v.myRoomId) {
    return place.open === null && place.inCallOpen ? place : { ...place, open: null, inCallOpen: true };
  }
  if (v.inCall) return place.open === channelId && !place.inCallOpen ? place : { ...place, open: channelId, inCallOpen: false };
  return place.open === channelId ? place : { ...place, open: channelId };
}

/**
 * A join that succeeded: any other chat closes and my room's chat follows the in-call rule, open or minimized by
 * the saved choice (`chatOpenInCall`). Shell applies it only once the join has succeeded.
 */
export function joinedPlace(place: ChatPlace, channelId: number, chatOpenInCall: boolean): ChatPlace {
  return place.open === null && place.inCallOpen === chatOpenInCall && place.call === channelId
    ? place
    : { open: null, inCallOpen: chatOpenInCall, call: channelId };
}

/**
 * The call is over (left, dropped, or a failed switch): whatever chat it was showing closes, back to the
 * out-of-call screen. A join from outside that never succeeded leaves the out-of-call chat as it was.
 */
export function callEndedPlace(place: ChatPlace, inCall: boolean): ChatPlace {
  return !inCall && place.call !== null ? NO_CHAT : place;
}

/** A deleted room closes its open chat. Unchanged (the same object) when nothing goes. */
export function withoutDeletedChat(place: ChatPlace, exists: (channelId: number) => boolean): ChatPlace {
  return place.open !== null && !exists(place.open) ? { ...place, open: null } : place;
}

/** What the user did: a room row's chat button, my room's chat button (corner or band), "back to call" (another chat's head), or X / Esc. */
export type ChatInput = { kind: "row"; channelId: number } | { kind: "my-chat" } | { kind: "back-to-call" } | { kind: "dismiss" };

/** Where the focus goes after the step: a room's chat button in the list, the corner or the band's chat button. */
export type ChatFocus = { kind: "room"; channelId: number } | { kind: "corner" } | { kind: "band" } | null;

/** The new place, the `chatOpenInCall` value to save (null = save nothing) and where the focus goes. */
export type ChatStep = { place: ChatPlace; save: boolean | null; focus: ChatFocus };

/**
 * One user action on the chat. Every open or minimize of my room's chat in a call saves the choice; another
 * room's chat and the chats out of a call save nothing. Closing returns the focus to that room's chat button;
 * minimizing to the corner button; opening from the corner to the band's button (the same spot).
 */
export function chatStep(place: ChatPlace, input: ChatInput, c: { inCall: boolean; myRoomId: number | null }): ChatStep {
  const v: ChatPlaceView = { ...c, openChatId: place.open, inCallOpen: place.inCallOpen };
  if (input.kind === "row") {
    const mine = c.inCall && input.channelId === c.myRoomId;
    return { place: openChat(place, input.channelId, c), save: mine ? true : null, focus: null };
  }
  if (input.kind === "my-chat") {
    if (!c.inCall || c.myRoomId === null) return { place, save: null, focus: null };
    if (myChatShown(v)) return { place: { ...place, open: null, inCallOpen: false }, save: false, focus: { kind: "corner" } };
    return { place: { ...place, open: null, inCallOpen: true }, save: true, focus: { kind: "band" } };
  }
  if (input.kind === "back-to-call") {
    // The head button of another chat: in a call it closes that chat (another room's or a text channel), back to the call.
    if (!c.inCall || place.open === null) return { place, save: null, focus: null };
    return { place: { ...place, open: null }, save: null, focus: null };
  }
  const esc = escAction(v);
  if (esc === "close") {
    return { place: { ...place, open: null }, save: null, focus: { kind: "room", channelId: place.open! } };
  }
  if (esc === "minimize") return { place: { ...place, inCallOpen: false }, save: false, focus: { kind: "corner" } };
  return { place, save: null, focus: null };
}

/**
 * The chat's Esc gives way to an open dialog (`aria-modal`), even one under its layer (a join that resolves while
 * Settings is open mounts the chat's layer last), and to full screen, where Esc is the browser's.
 */
export function chatEscYields(v: { fullscreen: boolean; modalOpen: boolean }): boolean {
  return v.fullscreen || v.modalOpen;
}

/** The shown chat can count as read: the window is visible and no full-screen share covers it. */
export function chatActive(v: { windowHidden: boolean; fullscreen: boolean }): boolean {
  return !v.windowHidden && !v.fullscreen;
}

/**
 * A join's promise resolved: the place moves only when the call is connected to that room. A superseded join
 * resolves too, also while a later join of the same room is still connecting (A, then B, then A).
 */
export function joinSucceeded(now: { status: string; channelId: number | null }, channelId: number): boolean {
  return now.status === "connected" && now.channelId === channelId;
}

/** How the last user action came: a pointer (mouse, pen, touch) or the keyboard. */
export type InputKind = "pointer" | "keyboard";

/**
 * The chat whose composer takes the focus once its list is ready, after a user action that leaves `shownAfter` on
 * screen: only a pointer action asks for it; a keyboard action keeps the focus rules (null).
 */
export function composerFocusFor(by: InputKind | null, shownAfter: number | null): number | null {
  return by === "pointer" ? shownAfter : null;
}

/**
 * The chat `channelId`'s composer takes the asked-for focus now: it is the one asked for, its list is ready and no
 * dialog (`aria-modal`) holds the focus.
 */
export function takesComposerFocus(
  request: number | null,
  channelId: number,
  ready: boolean,
  modalOpen = false,
): boolean {
  return ready && !modalOpen && request !== null && request === channelId;
}
