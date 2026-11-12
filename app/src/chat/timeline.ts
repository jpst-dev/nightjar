// The message list of one chat: confirmed messages (ascending id, no duplicate id) plus my
// pending sends, and the rows the chat view draws from them (day separators, the "Novas mensagens"
// line, grouping). Pure: no React, no I/O. Every function returns a new list (or the same one when
// nothing changes); `unreadFrom` is set by the session and only carried along here.

import type { Message, MessagePage, ServerMessage } from "@api/index";
import { copy } from "../copy";

/** The image of a send: shown from the user's own file until its message arrives. */
export type PendingImage = {
  /** Object URL of the picked file; the session revokes it when the send leaves the list. */
  localUrl: string;
  width: number;
  height: number;
  /** Upload progress, 0–1. */
  progress: number;
  /** The upload's name once it finished: a retry posts again without uploading (D7). */
  name?: string;
};

export type Pending = {
  clientId: string;
  body: string;
  /** `uploading`: the image goes first; the message is posted after it. */
  state: "uploading" | "sending" | "failed";
  error?: string;
  /** Unix seconds, like `Message.created_at`. */
  createdAt: number;
  image?: PendingImage;
};

export type ChatList = {
  channelId: number;
  /** Confirmed, ascending id, no duplicate id. */
  messages: Message[];
  /** In send order, shown after the confirmed ones. */
  pending: Pending[];
  hasOlder: boolean;
  hasNewer: boolean;
  /** Id of the first message under "Novas mensagens", fixed while the chat stays open. */
  unreadFrom: number | null;
};

export type Row =
  | { kind: "day"; label: string; key: string }
  | { kind: "unread"; key: string }
  | { kind: "message"; message: Message; first: boolean; key: string }
  | { kind: "pending"; pending: Pending; first: boolean; key: string };

/** Rows by the same author at most this many seconds apart share a group. */
const GROUP_WINDOW_S = 300;

export function emptyList(channelId: number): ChatList {
  return { channelId, messages: [], pending: [], hasOlder: false, hasNewer: false, unreadFrom: null };
}

/** Merges by id (a later copy wins) and sorts ascending. */
function merge(a: Message[], b: Message[]): Message[] {
  const byId = new Map<number, Message>();
  for (const m of a) byId.set(m.id, m);
  for (const m of b) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) => x.id - y.id);
}

/**
 * Pending sends whose message is in the page are confirmed: they are dropped. Client ids are random,
 * so a matching `client_id` alone is enough (no author check).
 */
function pendingAfter(pending: Pending[], page: MessagePage): Pending[] {
  if (pending.length === 0) return pending;
  const sent = new Set(page.messages.map((m) => m.client_id));
  return pending.some((p) => sent.has(p.clientId)) ? pending.filter((p) => !sent.has(p.clientId)) : pending;
}

export function withPage(list: ChatList, page: MessagePage, dir: "initial" | "older" | "newer"): ChatList {
  const pending = pendingAfter(list.pending, page);
  switch (dir) {
    case "initial":
      return { ...list, messages: merge([], page.messages), pending, hasOlder: page.has_more, hasNewer: false };
    case "older":
      return { ...list, messages: merge(page.messages, list.messages), pending, hasOlder: page.has_more };
    case "newer":
      return { ...list, messages: merge(list.messages, page.messages), pending, hasNewer: page.has_more };
  }
}

/** Reload: the confirmed messages are replaced; `unreadFrom` and the unconfirmed pending sends stay. */
export function replaceWith(list: ChatList, page: MessagePage, hasNewer: boolean): ChatList {
  const pending = pendingAfter(list.pending, page);
  return { ...list, messages: merge([], page.messages), pending, hasOlder: page.has_more, hasNewer };
}

function isLoaded(list: ChatList, id: number): boolean {
  return list.messages.some((m) => m.id === id);
}

function withoutPending(list: ChatList, clientId: string): ChatList {
  if (!list.pending.some((p) => p.clientId === clientId)) return list;
  return { ...list, pending: list.pending.filter((p) => p.clientId !== clientId) };
}

export function applyEvent(list: ChatList, msg: ServerMessage, myId: number): ChatList {
  switch (msg.type) {
    case "message_created": {
      const { message } = msg;
      if (message.channel_id !== list.channelId) return list;
      const confirmed = message.author_id === myId ? withoutPending(list, message.client_id) : list;
      // Not at the end: the message arrives with the newer pages when scrolling down.
      if (confirmed.hasNewer && !isLoaded(confirmed, message.id)) return confirmed;
      return { ...confirmed, messages: merge(confirmed.messages, [message]) };
    }
    case "message_updated": {
      const { message } = msg;
      if (message.channel_id !== list.channelId || !isLoaded(list, message.id)) return list;
      return { ...list, messages: list.messages.map((m) => (m.id === message.id ? message : m)) };
    }
    case "message_deleted":
      if (msg.channel_id !== list.channelId || !isLoaded(list, msg.message_id)) return list;
      return { ...list, messages: list.messages.filter((m) => m.id !== msg.message_id) };
    default:
      return list;
  }
}

/** Adds a send; a `clientId` already pending is left as it is. */
export function addPending(list: ChatList, p: Pending): ChatList {
  if (list.pending.some((q) => q.clientId === p.clientId)) return list;
  return { ...list, pending: [...list.pending, p] };
}

/**
 * My send succeeded: drops its pending and merges the message by id. While newer pages are missing it is
 * not appended (like `message_created`): it arrives with the newer pages, or the session reloads the end.
 */
export function confirm(list: ChatList, message: Message): ChatList {
  if (message.channel_id !== list.channelId) return list;
  const rest = withoutPending(list, message.client_id);
  // The reply carries `preview: null` (fetched after it): a loaded copy may already have the card.
  if (isLoaded(rest, message.id)) return rest;
  if (rest.hasNewer && !isLoaded(rest, message.id)) return rest;
  return { ...rest, messages: merge(rest.messages, [message]) };
}

function updatePending(list: ChatList, clientId: string, change: (p: Pending) => Pending): ChatList {
  if (!list.pending.some((p) => p.clientId === clientId)) return list;
  return { ...list, pending: list.pending.map((p) => (p.clientId === clientId ? change(p) : p)) };
}

export function failPending(list: ChatList, clientId: string, error?: string): ChatList {
  return updatePending(list, clientId, (p) => {
    const failed: Pending = { ...p, state: "failed" };
    if (error === undefined) delete failed.error;
    else failed.error = error;
    return failed;
  });
}

/**
 * Back to "sending", same `clientId` (the server dedupes a send that did reach it); an image not yet
 * uploaded goes back to "uploading" from 0.
 */
export function retryPending(list: ChatList, clientId: string): ChatList {
  return updatePending(list, clientId, (p) => {
    const { error: _error, ...rest } = p;
    if (rest.image && rest.image.name === undefined) {
      return { ...rest, state: "uploading", image: { ...rest.image, progress: 0 } };
    }
    return { ...rest, state: "sending" };
  });
}

function uploading(list: ChatList, clientId: string): Pending | undefined {
  return list.pending.find((p) => p.clientId === clientId && p.state === "uploading" && p.image);
}

/**
 * The upload progress (0–1, kept in whole percents) of an image still uploading; anything else, or a tick
 * within the same percent, is left as it is.
 */
export function setProgress(list: ChatList, clientId: string, progress: number): ChatList {
  const p = uploading(list, clientId);
  const percent = Math.round(progress * 100) / 100;
  if (!p?.image || p.image.progress === percent) return list;
  const image = { ...p.image, progress: percent };
  return updatePending(list, clientId, (q) => ({ ...q, image }));
}

/** The upload finished: the image keeps its name and the message is being posted. */
export function setUploaded(list: ChatList, clientId: string, name: string): ChatList {
  const p = uploading(list, clientId);
  if (!p?.image) return list;
  const image = { ...p.image, progress: 1, name };
  return updatePending(list, clientId, (q) => ({ ...q, state: "sending", image }));
}

export function discardPending(list: ChatList, clientId: string): ChatList {
  return withoutPending(list, clientId);
}

function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/**
 * The rows to draw: a day row where a local day starts, the unread line before the first loaded
 * message with id ≥ `unreadFrom` (just before that message's day row, if it starts a day), then
 * the message; pending sends follow as mine. A row is `first` of its group unless the previous
 * row is by the same author, at most 300 s earlier, on the same day, with no unread line between.
 */
export function rows(list: ChatList, myId: number, now: Date): Row[] {
  const out: Row[] = [];
  let prev: { author: number; at: number; day: string } | null = null;
  let unreadPlaced = false;

  const place = (author: number, at: number, key: string, unreadHere: boolean): boolean => {
    const date = new Date(at * 1000);
    const day = localDayKey(date);
    if (unreadHere) out.push({ kind: "unread", key: "unread" });
    const newDay = prev === null || prev.day !== day;
    if (newDay) out.push({ kind: "day", label: dayLabel(date, now), key: `day:${key}` });
    const first = prev === null || newDay || unreadHere || prev.author !== author || at - prev.at > GROUP_WINDOW_S;
    prev = { author, at, day };
    return first;
  };

  for (const message of list.messages) {
    const unreadHere = !unreadPlaced && list.unreadFrom !== null && message.id >= list.unreadFrom;
    if (unreadHere) unreadPlaced = true;
    const key = `m:${message.id}`;
    const first = place(message.author_id, message.created_at, key, unreadHere);
    out.push({ kind: "message", message, first, key });
  }
  for (const pending of list.pending) {
    const key = `p:${pending.clientId}`;
    const first = place(myId, pending.createdAt, key, false);
    out.push({ kind: "pending", pending, first, key });
  }
  return out;
}

/** "Hoje", "Ontem", "12 de novembro", or "12 de novembro de 2025" in another year (local time). */
export function dayLabel(at: Date, now: Date): string {
  const day = localDayKey(at);
  if (day === localDayKey(now)) return copy.chat.today;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day === localDayKey(yesterday)) return copy.chat.yesterday;
  const year = at.getFullYear() === now.getFullYear() ? undefined : at.getFullYear();
  return copy.chat.date(at.getDate(), at.getMonth(), year);
}

/** "21:05": local time, 24 h, zero-padded. */
export function timeLabel(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
