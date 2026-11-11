// Where a room's chat sits (spec "Chat structure"): the stage out of a call; in a call under my call's band or,
// while watching a share, in the side panel. Pure: Shell keeps the place in state and renders the layout.

/**
 * `open`: a chat opened from a room row's button (out of a call, the stage's chat; in a call, another room's
 * chat under my band). `inCallOpen`: my room's chat is open in a call (false = minimized).
 */
export type ChatPlace = { open: number | null; inCallOpen: boolean };

export type ChatLayout = "none" | "stage" | "stage-under-band" | "panel";

export type ChatPlaceView = {
  inCall: boolean;
  /** The room of my call; null out of a call. */
  myRoomId: number | null;
  openChatId: number | null;
  inCallOpen: boolean;
};

/** The app starts on the out-of-call screen, never on the last chat. */
export const NO_CHAT: ChatPlace = { open: null, inCallOpen: false };

/** The chat on screen: out of a call the open one; in a call another room's chat, else mine while it is open. */
export function shownChat(v: ChatPlaceView): number | null {
  if (!v.inCall) return v.openChatId;
  if (v.openChatId !== null) return v.openChatId;
  return v.inCallOpen ? v.myRoomId : null;
}

export function chatLayout(v: ChatPlaceView & { watching: boolean }): ChatLayout {
  if (shownChat(v) === null) return "none";
  if (!v.inCall) return "stage";
  return v.watching ? "panel" : "stage-under-band";
}

/**
 * What Esc does to the chat (when no dialog, menu or full screen takes it first): out of a call it closes the
 * chat; in a call another room's chat closes (back to the perch) and my room's chat minimizes.
 */
export function escAction(v: ChatPlaceView): "close" | "minimize" | null {
  if (v.openChatId !== null) return "close";
  if (v.inCall && v.inCallOpen && v.myRoomId !== null) return "minimize";
  return null;
}

/** A room row's chat button. In a call my own room's chat opens in its in-call place. Same chat: unchanged. */
export function openChat(
  place: ChatPlace,
  channelId: number,
  v: { inCall: boolean; myRoomId: number | null },
): ChatPlace {
  if (v.inCall && channelId === v.myRoomId) {
    return place.open === null && place.inCallOpen ? place : { open: null, inCallOpen: true };
  }
  return place.open === channelId ? place : { ...place, open: channelId };
}

/** Joining a room's call: its chat, if open, becomes my room's chat and follows the in-call rule. */
export function joinedPlace(place: ChatPlace, channelId: number): ChatPlace {
  return place.open === channelId ? { ...place, open: null } : place;
}

/** A deleted room closes its open chat. Unchanged (the same object) when nothing goes. */
export function withoutDeletedChat(place: ChatPlace, exists: (channelId: number) => boolean): ChatPlace {
  return place.open !== null && !exists(place.open) ? { ...place, open: null } : place;
}
