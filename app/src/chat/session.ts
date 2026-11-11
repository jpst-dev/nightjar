// The open chat's controller: loads a room's history around my read position, pages older and newer
// messages, sends with "sending"/"failed" states, reloads after a reconnect and keeps the drafts and the
// unsent messages of closed chats. No React: the view reads `store` and calls the methods. The list itself
// is shaped only by `timeline.ts`.

import type { Message, MessagePage, ServerMessage } from "@api/index";
import type { Api } from "../lib/api";
import { messageFor, type AppError } from "../lib/errors";
import type { TimerLike } from "../lib/ws";
import { createStore, type Store } from "../state/store";
import {
  addPending,
  applyEvent,
  confirm,
  discardPending,
  emptyList,
  failPending,
  replaceWith,
  retryPending,
  withPage,
  type ChatList,
  type Pending,
} from "./timeline";

export type ChatTransport = Pick<Api, "get" | "post" | "patch" | "del">;
export type ChatStatus = "idle" | "loading" | "ready" | "error";
export type ChatSnapshot = {
  channelId: number | null;
  status: ChatStatus;
  list: ChatList | null;
  loadingOlder: boolean;
  loadingNewer: boolean;
};

export interface ChatSessionDeps {
  transport: ChatTransport;
  myId: number;
  timers: TimerLike;
  newClientId: () => string;
  /** No answer to a send in this time marks it failed (a late success still confirms it). */
  sendTimeoutMs?: number;
  /** Milliseconds, like `Date.now` (the default); gives a pending send its `createdAt`. */
  now?: () => number;
}

const PAGE = 50;
/** Messages shown above the "Novas mensagens" line when a chat opens there. */
const BEFORE_UNREAD = 25;
const SEND_TIMEOUT_MS = 15000;

type Opened = { channelId: number; readPosition: number; latest: number };
/** The pages around the read position: `after` is null when the chat opens at its end. */
type Around = { before: MessagePage; after: MessagePage | null };
type Fetched<T> = { value: T; events: ServerMessage[] } | { error: AppError };
/** One POST of a pending send; only the latest attempt per client id may fail it. */
type Attempt = { channelId: number; timer: unknown };

const IDLE: ChatSnapshot = { channelId: null, status: "idle", list: null, loadingOlder: false, loadingNewer: false };

function asAppError(e: unknown): AppError {
  return typeof e === "object" && e !== null && "kind" in e ? (e as AppError) : { kind: "unreachable" };
}

/** No answer, or the server failed: the same send may go again. A 4xx will fail again. */
function retryable(e: AppError): boolean {
  return e.kind === "unreachable" || (e.kind === "api" && e.status >= 500);
}

type ChatEvent = Extract<ServerMessage, { type: "message_created" | "message_updated" | "message_deleted" }>;

function isChatEvent(m: ServerMessage): m is ChatEvent {
  return m.type === "message_created" || m.type === "message_updated" || m.type === "message_deleted";
}

function eventChannel(m: ChatEvent): number {
  return m.type === "message_deleted" ? m.channel_id : m.message.channel_id;
}

export class ChatSession {
  readonly store: Store<ChatSnapshot> = createStore<ChatSnapshot>(IDLE);

  private readonly transport: ChatTransport;
  private readonly myId: number;
  private readonly timers: TimerLike;
  private readonly newClientId: () => string;
  private readonly sendTimeoutMs: number;
  private readonly now: () => number;

  private opened: Opened | null = null;
  /** Bumped by open, close and reload: a load answer from an older epoch is dropped. */
  private epoch = 0;
  private readonly drafts = new Map<number, string>();
  /**
   * The pending sends of every chat whose list is not shown (closed, or still loading), by channel. Their
   * POSTs and timeouts keep updating them; the next open of that chat starts its list from them.
   */
  private readonly kept = new Map<number, Pending[]>();
  private readonly attempts = new Map<string, Attempt>();
  /** Chat events seen while a load is in flight, replayed onto its page (the page may predate them). */
  private log: { seq: number; msg: ServerMessage }[] = [];
  private seq = 0;
  private loads = 0;

  constructor(deps: ChatSessionDeps) {
    this.transport = deps.transport;
    this.myId = deps.myId;
    this.timers = deps.timers;
    this.newClientId = deps.newClientId;
    this.sendTimeoutMs = deps.sendTimeoutMs ?? SEND_TIMEOUT_MS;
    this.now = deps.now ?? Date.now;
  }

  /** `latest <= readPosition`: the last 50, no line. Otherwise 25 up to the position and 50 after it. */
  async open(channelId: number, readPosition: number, latest: number): Promise<void> {
    this.reset();
    const opened: Opened = { channelId, readPosition, latest };
    this.opened = opened;
    const epoch = this.epoch;
    this.store.set({ channelId, status: "loading", list: null, loadingOlder: false, loadingNewer: false });

    const r = await this.fetch(() => this.requestAround(opened));
    if (epoch !== this.epoch) return;
    if ("error" in r) {
      this.store.set({ ...this.store.get(), status: "error" });
      return;
    }
    const { before, after } = r.value;
    // The sends kept while the chat was closed; the page drops the ones it already holds.
    const pending = this.kept.get(channelId) ?? [];
    this.kept.delete(channelId);
    let list = withPage({ ...emptyList(channelId), pending }, before, "initial");
    if (after) list = { ...withPage(list, after, "newer"), unreadFrom: after.messages[0]?.id ?? null };
    this.update({ status: "ready", list: this.replay(list, r.events) });
  }

  /** Runs `open` again with the same values after it failed ("Tentar de novo"); otherwise does nothing. */
  async retryOpen(): Promise<void> {
    const o = this.opened;
    if (!o || this.store.get().status !== "error") return;
    await this.open(o.channelId, o.readPosition, o.latest);
  }

  /** Drops the list; its sends in flight go on and are kept for the next open, and the drafts stay. */
  close(): void {
    this.reset();
    this.store.set(IDLE);
  }

  /** Closes and drops every kept send with its timer (the login ends). The session stays usable. */
  dispose(): void {
    this.close();
    this.kept.clear();
    for (const attempt of this.attempts.values()) this.timers.clearTimeout(attempt.timer);
    this.attempts.clear();
  }

  async loadOlder(): Promise<void> {
    const snap = this.store.get();
    const first = snap.list?.messages[0];
    if (!snap.list || snap.loadingOlder || !snap.list.hasOlder || !first) return;
    await this.loadPage("older", `before=${first.id}&limit=${PAGE}`, snap.list.channelId);
  }

  async loadNewer(): Promise<void> {
    const snap = this.store.get();
    const last = snap.list?.messages[snap.list.messages.length - 1];
    if (!snap.list || snap.loadingNewer || !snap.list.hasNewer || !last) return;
    await this.loadPage("newer", `after=${last.id}&limit=${PAGE}`, snap.list.channelId);
  }

  send(text: string): void {
    const list = this.store.get().list;
    if (!list) return;
    const clientId = this.newClientId();
    const createdAt = Math.floor(this.now() / 1000);
    this.update({ list: addPending(list, { clientId, body: text, state: "sending", createdAt }) });
    this.post(list.channelId, clientId, text);
  }

  /** Resends a send that failed without a reason, with the same client id (the server dedupes). */
  retry(clientId: string): void {
    const list = this.store.get().list;
    const p = list?.pending.find((q) => q.clientId === clientId);
    if (!list || !p || p.state !== "failed" || p.error !== undefined) return;
    this.update({ list: retryPending(list, clientId) });
    this.post(list.channelId, clientId, p.body);
  }

  discard(clientId: string): void {
    const list = this.store.get().list;
    if (list) this.update({ list: discardPending(list, clientId) });
  }

  /** The list changes only through the server's `message_updated`. */
  async edit(messageId: number, text: string): Promise<AppError | null> {
    try {
      await this.transport.patch<Message>(`/api/messages/${messageId}`, { body: text });
      return null;
    } catch (e) {
      return asAppError(e);
    }
  }

  /** The list changes only through the server's `message_deleted`. */
  async remove(messageId: number): Promise<AppError | null> {
    try {
      await this.transport.del(`/api/messages/${messageId}`);
      return null;
    } catch (e) {
      return asAppError(e);
    }
  }

  onServerMessage(m: ServerMessage): void {
    if (m.type === "hello_ok") {
      // A chat opens only after the main screen is up, so any hello_ok while one is open is a reconnect.
      const o = this.opened;
      if (!o) return;
      const list = this.store.get().list;
      if (!list) void this.open(o.channelId, o.readPosition, o.latest);
      // At its end: the latest page, like the end of the chat it shows (the line stays where it was drawn).
      else if (!list.hasNewer) void this.reload(() => this.requestLatest(o.channelId));
      else void this.reload(() => this.requestAround(o));
      return;
    }
    if (m.type === "channel_deleted") {
      if (this.opened?.channelId === m.channel_id) this.close();
      this.setKept(m.channel_id, []);
      return;
    }
    if (m.type === "message_created" && m.message.author_id === this.myId) this.confirmKept(m.message);
    if (!isChatEvent(m) || eventChannel(m) !== this.opened?.channelId) return;
    if (this.loads > 0) this.log.push({ seq: ++this.seq, msg: m });
    const list = this.store.get().list;
    if (!list) return;
    const away = m.type === "message_created" && this.confirmsAwayFromEnd(list, m.message);
    this.update({ list: applyEvent(list, m, this.myId) });
    if (away) this.reloadEnd();
  }

  draft(channelId: number): string {
    return this.drafts.get(channelId) ?? "";
  }

  setDraft(channelId: number, text: string): void {
    if (text === "") this.drafts.delete(channelId);
    else this.drafts.set(channelId, text);
  }

  /**
   * My send was confirmed while newer pages are missing: it was not appended (that would leave a gap that
   * `loadNewer` then skips), so the chat moves to its end.
   */
  private confirmsAwayFromEnd(list: ChatList, message: Message): boolean {
    return (
      message.author_id === this.myId &&
      message.channel_id === list.channelId &&
      list.hasNewer &&
      list.pending.some((p) => p.clientId === message.client_id)
    );
  }

  /** The latest page replaces the confirmed messages; the pending sends and the line stay. */
  private reloadEnd(): void {
    const o = this.opened;
    if (o) void this.reload(() => this.requestLatest(o.channelId));
  }

  /** The confirmed messages are replaced by `request`'s pages; the pending sends and the line stay. */
  private async reload(request: () => Promise<Around>): Promise<void> {
    const epoch = ++this.epoch;
    this.update({ loadingOlder: false, loadingNewer: false });
    const r = await this.fetch(request);
    const current = this.store.get().list;
    if (epoch !== this.epoch || "error" in r || !current) return;
    const { before, after } = r.value;
    let list = replaceWith(current, before, after?.has_more ?? false);
    if (after) list = withPage(list, after, "newer");
    // A page asked for during the reload was cut from the old list: drop it.
    this.epoch++;
    this.update({ list: this.replay(list, r.events), loadingOlder: false, loadingNewer: false });
  }

  private async loadPage(dir: "older" | "newer", query: string, channelId: number): Promise<void> {
    const loading = (on: boolean): Partial<ChatSnapshot> =>
      dir === "older" ? { loadingOlder: on } : { loadingNewer: on };
    const epoch = this.epoch;
    this.update(loading(true));
    const r = await this.fetch(() => this.transport.get<MessagePage>(this.pagePath(channelId, query)));
    const current = this.store.get().list;
    if (epoch !== this.epoch || !current) return;
    if ("error" in r) this.update(loading(false));
    else this.update({ list: this.replay(withPage(current, r.value, dir), r.events), ...loading(false) });
  }

  private requestLatest(channelId: number): Promise<Around> {
    return this.transport
      .get<MessagePage>(this.pagePath(channelId, `limit=${PAGE}`))
      .then((before) => ({ before, after: null }));
  }

  private requestAround(o: Opened): Promise<Around> {
    if (o.latest <= o.readPosition) return this.requestLatest(o.channelId);
    return Promise.all([
      this.transport.get<MessagePage>(this.pagePath(o.channelId, `before=${o.readPosition + 1}&limit=${BEFORE_UNREAD}`)),
      this.transport.get<MessagePage>(this.pagePath(o.channelId, `after=${o.readPosition}&limit=${PAGE}`)),
    ]).then(([before, after]) => ({ before, after }));
  }

  private pagePath(channelId: number, query: string): string {
    return `/api/channels/${channelId}/messages?${query}`;
  }

  /** Runs a load and hands back its value with the chat events seen while it was in flight. */
  private async fetch<T>(run: () => Promise<T>): Promise<Fetched<T>> {
    const mark = this.seq;
    this.loads++;
    try {
      const value = await run();
      return { value, events: this.log.filter((e) => e.seq > mark).map((e) => e.msg) };
    } catch (e) {
      return { error: asAppError(e) };
    } finally {
      if (--this.loads === 0) this.log = [];
    }
  }

  private replay(list: ChatList, events: ServerMessage[]): ChatList {
    return events.reduce((l, m) => applyEvent(l, m, this.myId), list);
  }

  private post(channelId: number, clientId: string, body: string): void {
    const previous = this.attempts.get(clientId);
    if (previous) this.timers.clearTimeout(previous.timer);
    const attempt: Attempt = { channelId, timer: null };
    attempt.timer = this.timers.setTimeout(() => {
      attempt.timer = null;
      if (this.attempts.get(clientId) === attempt) this.fail(channelId, clientId);
    }, this.sendTimeoutMs);
    this.attempts.set(clientId, attempt);

    this.transport.post<Message>(`/api/channels/${channelId}/messages`, { client_id: clientId, body }).then(
      // Confirms even after the timeout marked it failed, or after a retry: the message is on the server.
      (message) => {
        const list = this.shownList(channelId);
        if (!list) {
          this.confirmKept(message);
          return;
        }
        const away = this.confirmsAwayFromEnd(list, message);
        this.update({ list: confirm(list, message) });
        if (away) this.reloadEnd();
      },
      (e: unknown) => {
        if (this.attempts.get(clientId) !== attempt) return;
        this.timers.clearTimeout(attempt.timer);
        const error = asAppError(e);
        this.fail(channelId, clientId, retryable(error) ? undefined : messageFor(error));
      },
    );
  }

  /** The shown list when it is `channelId`'s; otherwise that chat's sends live in `kept`. */
  private shownList(channelId: number): ChatList | null {
    const list = this.store.get().list;
    return list?.channelId === channelId ? list : null;
  }

  private fail(channelId: number, clientId: string, error?: string): void {
    const list = this.shownList(channelId);
    if (list) {
      this.update({ list: failPending(list, clientId, error) });
      return;
    }
    const kept = this.kept.get(channelId);
    if (kept) this.setKept(channelId, failPending({ ...emptyList(channelId), pending: kept }, clientId, error).pending);
  }

  /** My message reached the server: its kept send, if any, is done. */
  private confirmKept(message: Message): void {
    const kept = this.kept.get(message.channel_id);
    if (kept?.some((p) => p.clientId === message.client_id)) {
      this.setKept(message.channel_id, kept.filter((p) => p.clientId !== message.client_id));
    }
  }

  /** Stores a closed chat's sends; the attempts of that chat's sends no longer in them are forgotten. */
  private setKept(channelId: number, pending: Pending[]): void {
    if (pending.length === 0) this.kept.delete(channelId);
    else this.kept.set(channelId, pending);
    this.forgetAttempts(channelId, pending);
  }

  /** Cancels and drops the attempts of `channelId`'s sends that are not in `pending`. */
  private forgetAttempts(channelId: number, pending: Pending[]): void {
    for (const [clientId, attempt] of this.attempts) {
      if (attempt.channelId !== channelId || pending.some((p) => p.clientId === clientId)) continue;
      this.timers.clearTimeout(attempt.timer);
      this.attempts.delete(clientId);
    }
  }

  /** Sets snapshot fields; a new list also forgets the attempts of its sends no longer pending in it. */
  private update(patch: Partial<ChatSnapshot>): void {
    const list = patch.list;
    if (list) this.forgetAttempts(list.channelId, list.pending);
    const snap = this.store.get();
    const keys = Object.keys(patch) as (keyof ChatSnapshot)[];
    if (keys.every((k) => Object.is(snap[k], patch[k]))) return;
    this.store.set({ ...snap, ...patch });
  }

  /** Moves the shown list's sends to `kept` (their POSTs go on) and drops every load in flight. */
  private reset(): void {
    this.epoch++;
    this.opened = null;
    const list = this.store.get().list;
    if (list && list.pending.length > 0) this.kept.set(list.channelId, list.pending);
  }
}
