// The open chat's controller: loads a room's history around my read position, pages older and newer
// messages, sends with "sending"/"failed" states (an image uploads first, then its message is posted),
// reloads after a reconnect and keeps the drafts and the unsent messages of closed chats. No React: the
// view reads `store` and calls the methods. The list itself is shaped only by `timeline.ts`.

import type { CreateMessageRequest, Message, MessagePage, ServerMessage, Upload } from "@api/index";
import { copy } from "../copy";
import type { Api } from "../lib/api";
import { messageFor, type AppError } from "../lib/errors";
import type { TimerLike } from "../lib/ws";
import { createStore, type Store } from "../state/store";
import { MAX_IMAGE_PIXELS, checkImageFile, measureImage, readImageSize, sniffImageType } from "./image-file";
import {
  addPending,
  applyEvent,
  confirm,
  discardPending,
  emptyList,
  failPending,
  replaceWith,
  retryPending,
  setProgress,
  setUploaded,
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

export type SendImagesResult = {
  /** The first refused file's reason, or null. */
  refusal: string | null;
  /** How many sends were made: the view clears the draft only when this is above 0. */
  sent: number;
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
  /** Uploads an image (`uploadImage` bound to the server and the login); fails with the `AppError` shapes. */
  upload: (
    file: Blob,
    width: number,
    height: number,
    onProgress: (f: number) => void,
  ) => { done: Promise<Upload>; abort(): void };
  /** `URL.createObjectURL` / `revokeObjectURL`: the local preview of an image being sent. */
  objectUrls: { create(b: Blob): string; revoke(url: string): void };
  /** The size an image appears at; rejects when it cannot be decoded. Default `measureImage`. */
  measure?: typeof measureImage;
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
/** An image file that passed the checks, with the size it appears at. */
type Measured = { file: File; width: number; height: number };
/**
 * The file of an image send, kept until the send leaves the list (confirmed, discarded, cancelled, or its chat
 * deleted), when its upload is aborted and its local URL revoked. `upload` is the upload in flight, if any:
 * only that one may change the send.
 */
type ImageSend = {
  channelId: number;
  file: Blob;
  width: number;
  height: number;
  localUrl: string;
  upload: { abort(): void } | null;
};

const IDLE: ChatSnapshot = { channelId: null, status: "idle", list: null, loadingOlder: false, loadingNewer: false };

function asAppError(e: unknown): AppError {
  return typeof e === "object" && e !== null && "kind" in e ? (e as AppError) : { kind: "unreachable" };
}

/** A file refused before uploading: the server's early 413/415 can reach the app as a reset on Windows. */
const REFUSED: Record<"type" | "size" | "pixels", AppError> = {
  type: { kind: "api", status: 415, code: "unsupported_media_type" },
  size: { kind: "api", status: 413, code: "upload_too_large" },
  pixels: { kind: "api", status: 413, code: "image_too_large" },
};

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
  private readonly upload: ChatSessionDeps["upload"];
  private readonly objectUrls: ChatSessionDeps["objectUrls"];
  private readonly measure: typeof measureImage;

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
  private readonly images = new Map<string, ImageSend>();
  /**
   * Image sends waiting to upload, by client id: one upload runs at a time, in `sendImages` call order, so
   * their messages are posted in that order (D2). `uploading` is the one in flight.
   */
  private queue: string[] = [];
  private uploading: string | null = null;
  /** Settles when the latest `sendImages` call has added its sends: the next call adds after it. */
  private sendOrder: Promise<void> = Promise.resolve();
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
    this.upload = deps.upload;
    this.objectUrls = deps.objectUrls;
    this.measure = deps.measure ?? measureImage;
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

  /**
   * Closes and drops every kept send with its timer, upload and local URL (the login ends). The session
   * stays usable.
   */
  dispose(): void {
    this.close();
    this.kept.clear();
    for (const attempt of this.attempts.values()) this.timers.clearTimeout(attempt.timer);
    this.attempts.clear();
    this.queue = [];
    this.uploading = null;
    const images = [...this.images.entries()];
    this.images.clear();
    for (const [clientId, image] of images) this.dropImage(clientId, image);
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

  /**
   * Sends images at once, one message per file in order (D2); `text` goes with the first one sent. Each file
   * is checked and measured first: a refused one is skipped, and the first refusal's message is returned. The
   * sends of an earlier call are added (and uploaded) first, even if this call measures faster. Nothing is
   * sent when the chat is no longer open after measuring.
   */
  async sendImages(files: File[], text: string): Promise<SendImagesResult> {
    const list = this.store.get().list;
    if (!list) return { refusal: null, sent: 0 };
    const channelId = list.channelId;
    const earlier = this.sendOrder;
    let added = () => {};
    this.sendOrder = new Promise<void>((resolve) => (added = resolve));
    try {
      let refusal: string | null = null;
      const accepted: Measured[] = [];
      for (const file of files) {
        const r = await this.checkImage(file);
        if ("refusal" in r) refusal ??= r.refusal;
        else accepted.push({ file, ...r });
      }
      await earlier;
      if (accepted.length === 0 || this.opened?.channelId !== channelId) return { refusal, sent: 0 };
      this.addImageSends(channelId, accepted, text);
      return { refusal, sent: accepted.length };
    } finally {
      added();
    }
  }

  private addImageSends(channelId: number, accepted: Measured[], text: string): void {
    const createdAt = Math.floor(this.now() / 1000);
    const pending = accepted.map(({ file, width, height }, i): Pending => {
      const clientId = this.newClientId();
      const localUrl = this.objectUrls.create(file);
      this.images.set(clientId, { channelId, file, width, height, localUrl, upload: null });
      this.queue.push(clientId);
      const body = i === 0 ? text : "";
      return { clientId, body, state: "uploading", createdAt, image: { localUrl, width, height, progress: 0 } };
    });
    const shown = this.shownList(channelId);
    // Still loading (a reconnect): the open picks them up from `kept`. Either way the first upload starts.
    if (shown) this.update({ list: pending.reduce(addPending, shown) });
    else this.setKept(channelId, [...(this.kept.get(channelId) ?? []), ...pending]);
  }

  /**
   * Resends a send that failed without a reason, with the same client id (the server dedupes). An image whose
   * upload failed queues its upload again (after the uploads already waiting); one already uploaded only posts
   * again, with its name (D7).
   */
  retry(clientId: string): void {
    const list = this.store.get().list;
    const p = list?.pending.find((q) => q.clientId === clientId);
    if (!list || !p || p.state !== "failed" || p.error !== undefined) return;
    const upload = p.image !== undefined && p.image.name === undefined;
    if (upload) this.queue.push(clientId);
    this.update({ list: retryPending(list, clientId) });
    if (!upload) this.post(list.channelId, clientId, p.body, p.image?.name);
  }

  discard(clientId: string): void {
    const list = this.store.get().list;
    if (list) this.update({ list: discardPending(list, clientId) });
  }

  /**
   * The X on a sending image (D7): its upload is aborted and the send discarded. A POST already in flight
   * still confirms its message if it reached the server.
   */
  cancel(clientId: string): void {
    this.discard(clientId);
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

  private async checkImage(file: File): Promise<{ width: number; height: number } | { refusal: string }> {
    const refused = checkImageFile(file);
    if (refused) return { refusal: messageFor(REFUSED[refused]) };
    try {
      // The type comes from the extension: the first bytes must say an image too, or the server's early 415
      // (a reset on Windows) would come back as a send that never succeeds.
      const type = await sniffImageType(file);
      if (type === null) return { refusal: messageFor(REFUSED.type) };
      // From the header, before the full decode: a 16384 x 16384 PNG of under 1 MB takes over 1 GB to decode.
      const size = await readImageSize(file, type);
      if (size === null) return { refusal: copy.chat.image.unreadable };
      if (size.width * size.height > MAX_IMAGE_PIXELS) return { refusal: messageFor(REFUSED.pixels) };
      return await this.measure(file);
    } catch {
      return { refusal: copy.chat.image.unreadable };
    }
  }

  /** Starts the next queued upload when none is in flight; sends gone meanwhile are skipped. */
  private pump(): void {
    while (this.uploading === null && this.queue.length > 0) {
      const clientId = this.queue.shift()!;
      const send = this.images.get(clientId);
      if (send) this.startUpload(clientId, send);
    }
  }

  /** Uploads the send's image, then posts its message with the upload's name. No send timeout meanwhile. */
  private startUpload(clientId: string, send: ImageSend): void {
    const { channelId } = send;
    const attempt = { abort: () => {} };
    send.upload = attempt;
    this.uploading = clientId;
    const live = () => this.images.get(clientId) === send && send.upload === attempt;
    const u = this.upload(send.file, send.width, send.height, (f) => {
      if (live()) this.change(channelId, (l) => setProgress(l, clientId, f));
    });
    attempt.abort = u.abort;
    u.done.then(
      (upload) => {
        if (!live()) return;
        send.upload = null;
        this.change(channelId, (l) => setUploaded(l, clientId, upload.name));
        const p = this.findPending(channelId, clientId);
        if (p) this.post(channelId, clientId, p.body, upload.name);
        // Posted first: the next image's message cannot overtake this one.
        this.uploading = null;
        this.pump();
      },
      (e: unknown) => {
        if (!live()) return;
        send.upload = null;
        this.uploading = null;
        const error = asAppError(e);
        this.fail(channelId, clientId, retryable(error) ? undefined : messageFor(error));
        this.pump();
      },
    );
  }

  private findPending(channelId: number, clientId: string): Pending | undefined {
    const pending = this.shownList(channelId)?.pending ?? this.kept.get(channelId) ?? [];
    return pending.find((p) => p.clientId === clientId);
  }

  private post(channelId: number, clientId: string, body: string, image?: string): void {
    const previous = this.attempts.get(clientId);
    if (previous) this.timers.clearTimeout(previous.timer);
    const attempt: Attempt = { channelId, timer: null };
    attempt.timer = this.timers.setTimeout(() => {
      attempt.timer = null;
      if (this.attempts.get(clientId) === attempt) this.fail(channelId, clientId);
    }, this.sendTimeoutMs);
    this.attempts.set(clientId, attempt);

    const request: CreateMessageRequest =
      image === undefined ? { client_id: clientId, body } : { client_id: clientId, body, image };
    this.transport.post<Message>(`/api/channels/${channelId}/messages`, request).then(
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
    this.change(channelId, (l) => failPending(l, clientId, error));
  }

  /** Changes `channelId`'s sends, in the shown list or in `kept`. */
  private change(channelId: number, fn: (list: ChatList) => ChatList): void {
    const list = this.shownList(channelId);
    if (list) {
      this.update({ list: fn(list) });
      return;
    }
    const kept = this.kept.get(channelId);
    if (kept) this.setKept(channelId, fn({ ...emptyList(channelId), pending: kept }).pending);
  }

  /** My message reached the server: its kept send, if any, is done. */
  private confirmKept(message: Message): void {
    const kept = this.kept.get(message.channel_id);
    if (kept?.some((p) => p.clientId === message.client_id)) {
      this.setKept(message.channel_id, kept.filter((p) => p.clientId !== message.client_id));
    }
  }

  /** Stores a closed chat's sends; the sends of that chat no longer in them are forgotten. */
  private setKept(channelId: number, pending: Pending[]): void {
    if (pending.length === 0) this.kept.delete(channelId);
    else this.kept.set(channelId, pending);
    this.forgetSends(channelId, pending);
    this.pump();
  }

  /**
   * Forgets `channelId`'s sends that are not in `pending`: their POST attempts are cancelled, their uploads
   * aborted (or taken out of the queue) and their local URLs revoked (once: the entry goes first).
   */
  private forgetSends(channelId: number, pending: Pending[]): void {
    const gone = (clientId: string, owner: number) =>
      owner === channelId && !pending.some((p) => p.clientId === clientId);
    for (const [clientId, attempt] of this.attempts) {
      if (!gone(clientId, attempt.channelId)) continue;
      this.timers.clearTimeout(attempt.timer);
      this.attempts.delete(clientId);
    }
    for (const [clientId, image] of this.images) {
      if (!gone(clientId, image.channelId)) continue;
      this.images.delete(clientId);
      this.dropImage(clientId, image);
    }
  }

  /**
   * Aborts the image's upload in flight (freeing the queue for the next) or takes it out of the queue, and
   * revokes its local URL; its entry is already gone.
   */
  private dropImage(clientId: string, image: ImageSend): void {
    if (this.uploading === clientId) this.uploading = null;
    this.queue = this.queue.filter((id) => id !== clientId);
    const upload = image.upload;
    image.upload = null;
    upload?.abort();
    this.objectUrls.revoke(image.localUrl);
  }

  /**
   * Sets snapshot fields; a new list also forgets its sends no longer pending in it. Then the next queued
   * upload starts if none is in flight (after the store has the list it updates).
   */
  private update(patch: Partial<ChatSnapshot>): void {
    const list = patch.list;
    if (list) this.forgetSends(list.channelId, list.pending);
    const snap = this.store.get();
    const keys = Object.keys(patch) as (keyof ChatSnapshot)[];
    if (!keys.every((k) => Object.is(snap[k], patch[k]))) this.store.set({ ...snap, ...patch });
    this.pump();
  }

  /** Moves the shown list's sends to `kept` (their POSTs go on) and drops every load in flight. */
  private reset(): void {
    this.epoch++;
    this.opened = null;
    const list = this.store.get().list;
    if (list && list.pending.length > 0) this.kept.set(list.channelId, list.pending);
  }
}
