import { describe, expect, it } from "vitest";
import type { Message, MessagePage, ServerMessage, Upload } from "@api/index";
import { copy } from "../copy";
import { messageFor, type AppError } from "../lib/errors";
import type { TimerLike } from "../lib/ws";
import { readPosition } from "./read-state";
import { MAX_IMAGE_BYTES } from "./image-file";
import { ChatSession, type ChatSessionDeps, type ChatTransport } from "./session";

const ME = 1;
const OTHER = 2;
const ROOM = 10;
const OTHER_ROOM = 11;
const T0 = 1_800_000_000;

type Method = "get" | "post" | "patch" | "del";
type Call = { method: Method; path: string; body?: unknown; resolve(v: unknown): void; reject(e: unknown): void };

/** Every request stays open until the test resolves or rejects it. */
function fakeTransport() {
  const calls: Call[] = [];
  const make =
    (method: Method) =>
    (path: string, body?: unknown): Promise<unknown> =>
      new Promise((resolve, reject) => {
        calls.push({ method, path, body, resolve, reject });
      });
  const transport = { get: make("get"), post: make("post"), patch: make("patch"), del: make("del") };
  return { calls, transport: transport as unknown as ChatTransport };
}

function fakeTimers() {
  let nextId = 1;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const timers: TimerLike = {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      pending.delete(id as number);
    },
  };
  return {
    timers,
    delays: () => [...pending.values()].map((p) => p.ms),
    fireAll() {
      const due = [...pending.entries()];
      pending.clear();
      for (const [, t] of due) t.fn();
    },
  };
}

function msg(id: number, over: Partial<Message> = {}): Message {
  return { id, channel_id: ROOM, author_id: OTHER, client_id: `c-${id}`, body: `m${id}`, created_at: T0 + id, mentions: [], mentions_everyone: false, ...over };
}

function page(ids: number[], has_more = false, over: Partial<Message> = {}): MessagePage {
  return { messages: ids.map((id) => msg(id, over)), has_more };
}

const hello = { type: "hello_ok" } as ServerMessage;

/** Lets resolved requests run their continuations (the session's timers are fake, these are not). */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const NOW_MS = (T0 + 500) * 1000 + 999;

type UploadCall = {
  file: Blob;
  width: number;
  height: number;
  progress: (f: number) => void;
  resolve(u: Upload): void;
  reject(e: unknown): void;
  aborted: boolean;
};

/** Every upload stays open until the test resolves or rejects it; an abort rejects it as `unreachable`. */
function fakeUploads() {
  const uploads: UploadCall[] = [];
  const upload: ChatSessionDeps["upload"] = (file, width, height, progress) => {
    let resolve!: (u: Upload) => void;
    let reject!: (e: unknown) => void;
    const done = new Promise<Upload>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const call: UploadCall = { file, width, height, progress, resolve, reject, aborted: false };
    uploads.push(call);
    return {
      done,
      abort: () => {
        call.aborted = true;
        reject({ kind: "unreachable" } satisfies AppError);
      },
    };
  };
  return { uploads, upload };
}

function fakeObjectUrls() {
  let n = 0;
  const created: string[] = [];
  const revoked: string[] = [];
  const objectUrls: ChatSessionDeps["objectUrls"] = {
    create: () => {
      const url = `blob:${++n}`;
      created.push(url);
      return url;
    },
    revoke: (url) => {
      revoked.push(url);
    },
  };
  return { objectUrls, created, revoked };
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, ...be16(n)];
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];

/**
 * The first bytes of each image type (the backend's signatures) with a header that says `w` x `h`: PNG IHDR, JPEG
 * SOF0, GIF screen and first frame, WebP VP8X.
 */
const HEADERS: Record<string, (w: number, h: number, screen?: [number, number]) => number[]> = {
  "image/png": (w, h) => [
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13],
    ...ascii("IHDR"),
    ...be32(w),
    ...be32(h),
  ],
  "image/jpeg": (w, h) => [0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, ...be16(h), ...be16(w), 1, 1, 0x11, 0],
  // A logical screen (the image's size unless given), and a first frame of the image's size at 0, 0.
  "image/gif": (w, h, [sw, sh] = [w, h]) => [
    ...ascii("GIF89a"),
    ...[...le16(sw), ...le16(sh), 0, 0, 0],
    ...[0x2c, 0, 0, 0, 0, ...le16(w), ...le16(h), 0],
  ],
  "image/webp": (w, h) => [...ascii("RIFFxxxxWEBPVP8X"), 10, 0, 0, 0, 0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)],
};

/**
 * A file whose first bytes match `type` and say `width` x `height` (none for any other type); `gifScreen` is a GIF's
 * logical screen, when not the image's size.
 */
function imageFile(name: string, type = "image/png", width = 1, height = 1, gifScreen?: [number, number]): File {
  const head = new Uint8Array(30);
  head.set(HEADERS[type]?.(width, height, gifScreen) ?? []);
  return new File([head, "x"], name, { type });
}

function setup() {
  const t = fakeTransport();
  const timers = fakeTimers();
  const up = fakeUploads();
  const urls = fakeObjectUrls();
  /** The size `measure` reports for each image file; a file not here cannot be decoded. */
  const sizes = new Map<Blob, { width: number; height: number }>();
  /** A file here is measured only once its promise resolves. */
  const gates = new Map<Blob, Promise<void>>();
  /** Every file `measure` was asked about, in order. */
  const measured: Blob[] = [];
  let n = 0;
  const session = new ChatSession({
    transport: t.transport,
    myId: ME,
    timers: timers.timers,
    newClientId: () => `c${++n}`,
    now: () => NOW_MS,
    upload: up.upload,
    objectUrls: urls.objectUrls,
    measure: async (f) => {
      measured.push(f);
      await gates.get(f);
      const size = sizes.get(f);
      if (!size) throw new Error("undecodable");
      return size;
    },
  });
  const snap = () => session.store.get();
  const list = () => snap().list!;
  const ids = () => list().messages.map((m) => m.id);
  const image = (
    name: string,
    width: number,
    height: number,
    type = "image/png",
    gifScreen?: [number, number],
  ): File => {
    const f = imageFile(name, type, width, height, gifScreen);
    sizes.set(f, { width, height });
    return f;
  };
  return { ...t, ...up, ...urls, timers, session, snap, list, ids, image, gates, measured, clientIds: () => n };
}

/** Opens `ROOM` with nothing unread and answers with `ids`. */
async function openReady(s: ReturnType<typeof setup>, ids: number[] = [1, 2, 3]) {
  const done = s.session.open(ROOM, 3, 3);
  s.calls.at(-1)!.resolve(page(ids));
  await done;
}

const unreachable: AppError = { kind: "unreachable" };

describe("ChatSession: opening", () => {
  it("opens_at_the_end_when_nothing_is_unread", async () => {
    const s = setup();
    const done = s.session.open(ROOM, 8, 8);
    expect(s.snap()).toEqual({ channelId: ROOM, status: "loading", list: null, loadingOlder: false, loadingNewer: false });
    expect(s.calls.map((c) => [c.method, c.path])).toEqual([["get", `/api/channels/${ROOM}/messages?limit=50`]]);
    s.calls[0]!.resolve(page([6, 7, 8], true));
    await done;
    expect(s.snap().status).toBe("ready");
    expect(s.ids()).toEqual([6, 7, 8]);
    expect(s.list()).toMatchObject({ channelId: ROOM, hasOlder: true, hasNewer: false, unreadFrom: null, pending: [] });
  });

  it("no_saved_position_opens_at_the_end_without_the_line", async () => {
    const s = setup();
    const latest = new Map([[ROOM, 8]]);
    const rp = readPosition({ reads: new Map(), latest }, ROOM);
    const done = s.session.open(ROOM, rp, latest.get(ROOM)!);
    expect(s.calls.map((c) => c.path)).toEqual([`/api/channels/${ROOM}/messages?limit=50`]);
    s.calls[0]!.resolve(page([7, 8]));
    await done;
    expect(s.list().unreadFrom).toBeNull();

    // A chat with no message at all: position 0, latest 0.
    const empty = s.session.open(OTHER_ROOM, readPosition({ reads: new Map(), latest: new Map() }, OTHER_ROOM), 0);
    expect(s.calls[1]!.path).toBe(`/api/channels/${OTHER_ROOM}/messages?limit=50`);
    s.calls[1]!.resolve(page([]));
    await empty;
    expect(s.snap().status).toBe("ready");
    expect(s.list()).toMatchObject({ channelId: OTHER_ROOM, messages: [], unreadFrom: null });
  });

  it("opens_at_the_first_unread_with_25_before_and_50_after", async () => {
    const s = setup();
    const done = s.session.open(ROOM, 5, 9);
    expect(s.calls.map((c) => c.path)).toEqual([
      `/api/channels/${ROOM}/messages?before=6&limit=25`,
      `/api/channels/${ROOM}/messages?after=5&limit=50`,
    ]);
    // The after page answers first: the order of the answers does not matter.
    s.calls[1]!.resolve(page([6, 7, 8, 9], true));
    await flush();
    expect(s.snap().status).toBe("loading");
    s.calls[0]!.resolve(page([3, 4, 5], true));
    await done;
    expect(s.snap().status).toBe("ready");
    expect(s.ids()).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(s.list()).toMatchObject({ hasOlder: true, hasNewer: true, unreadFrom: 6 });
  });

  it("open_failure_shows_the_error_state", async () => {
    const s = setup();
    const done = s.session.open(ROOM, 5, 9);
    s.calls[0]!.resolve(page([5]));
    s.calls[1]!.reject(unreachable);
    await done;
    expect(s.snap()).toMatchObject({ channelId: ROOM, status: "error", list: null });
    // "Tentar de novo" opens again.
    const again = s.session.open(ROOM, 5, 9);
    expect(s.snap().status).toBe("loading");
    s.calls[2]!.resolve(page([5]));
    s.calls[3]!.resolve(page([6]));
    await again;
    expect(s.snap().status).toBe("ready");
  });

  it("retry_open_runs_a_failed_open_again", async () => {
    const s = setup();
    // No chat: nothing to retry.
    await s.session.retryOpen();
    expect(s.calls).toHaveLength(0);
    const done = s.session.open(ROOM, 5, 9);
    // Still loading: not an error, nothing to retry.
    void s.session.retryOpen();
    expect(s.calls).toHaveLength(2);
    s.calls[0]!.resolve(page([5]));
    s.calls[1]!.reject(unreachable);
    await done;
    expect(s.snap().status).toBe("error");

    const again = s.session.retryOpen();
    expect(s.snap()).toMatchObject({ channelId: ROOM, status: "loading", list: null });
    expect(s.calls.slice(2).map((c) => c.path)).toEqual([
      `/api/channels/${ROOM}/messages?before=6&limit=25`,
      `/api/channels/${ROOM}/messages?after=5&limit=50`,
    ]);
    s.calls[2]!.resolve(page([4, 5]));
    s.calls[3]!.resolve(page([6, 7]));
    await again;
    expect(s.snap().status).toBe("ready");
    expect(s.ids()).toEqual([4, 5, 6, 7]);
    expect(s.list().unreadFrom).toBe(6);

    // Ready: nothing to retry.
    void s.session.retryOpen();
    expect(s.calls).toHaveLength(4);
  });

  it("late_response_for_a_closed_chat_is_dropped", async () => {
    const s = setup();
    const first = s.session.open(ROOM, 8, 8);
    const second = s.session.open(OTHER_ROOM, 3, 3);
    s.calls[0]!.resolve(page([8]));
    await first;
    expect(s.snap()).toMatchObject({ channelId: OTHER_ROOM, status: "loading", list: null });
    s.calls[1]!.resolve(page([1, 2, 3], false, { channel_id: OTHER_ROOM }));
    await second;
    expect(s.snap()).toMatchObject({ channelId: OTHER_ROOM, status: "ready" });
    expect(s.ids()).toEqual([1, 2, 3]);

    const third = s.session.open(ROOM, 8, 8);
    s.session.close();
    s.calls[2]!.reject(unreachable);
    await third;
    expect(s.snap()).toEqual({ channelId: null, status: "idle", list: null, loadingOlder: false, loadingNewer: false });
  });
});

describe("ChatSession: paging", () => {
  it("loads_older_and_newer_pages_from_the_confirmed_ends", async () => {
    const s = setup();
    const opened = s.session.open(ROOM, 5, 9);
    s.calls[0]!.resolve(page([4, 5], true));
    s.calls[1]!.resolve(page([6, 7], true));
    await opened;

    const older = s.session.loadOlder();
    expect(s.snap().loadingOlder).toBe(true);
    expect(s.calls[2]!.path).toBe(`/api/channels/${ROOM}/messages?before=4&limit=50`);
    s.calls[2]!.resolve(page([2, 3], false));
    await older;
    expect(s.snap().loadingOlder).toBe(false);
    expect(s.ids()).toEqual([2, 3, 4, 5, 6, 7]);
    expect(s.list().hasOlder).toBe(false);

    const newer = s.session.loadNewer();
    expect(s.snap().loadingNewer).toBe(true);
    expect(s.calls[3]!.path).toBe(`/api/channels/${ROOM}/messages?after=7&limit=50`);
    s.calls[3]!.resolve(page([8, 9], false));
    await newer;
    expect(s.snap().loadingNewer).toBe(false);
    expect(s.ids()).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(s.list()).toMatchObject({ hasNewer: false, unreadFrom: 6 });
  });

  it("paging_is_a_no_op_while_loading_without_more_or_without_a_chat", async () => {
    const s = setup();
    await s.session.loadOlder();
    await s.session.loadNewer();
    expect(s.calls).toHaveLength(0);

    const opened = s.session.open(ROOM, 8, 8);
    s.calls[0]!.resolve(page([7, 8], true));
    await opened;
    await s.session.loadNewer(); // hasNewer is false
    expect(s.calls).toHaveLength(1);

    const older = s.session.loadOlder();
    void s.session.loadOlder(); // already loading
    expect(s.calls).toHaveLength(2);
    s.calls[1]!.reject(unreachable);
    await older;
    expect(s.snap().loadingOlder).toBe(false);
    expect(s.ids()).toEqual([7, 8]);

    // A page for a chat that has since switched is dropped.
    const late = s.session.loadOlder();
    const other = s.session.open(OTHER_ROOM, 1, 1);
    s.calls[2]!.resolve(page([5, 6]));
    await late;
    expect(s.snap()).toMatchObject({ channelId: OTHER_ROOM, status: "loading", list: null, loadingOlder: false });
    s.calls[3]!.resolve(page([1], false, { channel_id: OTHER_ROOM }));
    await other;
  });
});

describe("ChatSession: sending", () => {
  it("send_shows_sending_then_the_confirmed_message", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    expect(s.list().pending).toEqual([{ clientId: "c1", body: "oi", state: "sending", createdAt: T0 + 500 }]);
    const post = s.calls.at(-1)!;
    expect([post.method, post.path, post.body]).toEqual([
      "post",
      `/api/channels/${ROOM}/messages`,
      { client_id: "c1", body: "oi" },
    ]);
    post.resolve(msg(4, { author_id: ME, client_id: "c1", body: "oi" }));
    await flush();
    expect(s.list().pending).toEqual([]);
    expect(s.ids()).toEqual([1, 2, 3, 4]);

    // The event first, then the answer (an idempotent 200): one copy.
    s.session.send("de novo");
    const second = s.calls.at(-1)!;
    const sent = msg(5, { author_id: ME, client_id: "c2", body: "de novo" });
    s.session.onServerMessage({ type: "message_created", message: sent });
    expect(s.list().pending).toEqual([]);
    second.resolve(sent);
    await flush();
    expect(s.ids()).toEqual([1, 2, 3, 4, 5]);
    expect(s.list().pending).toEqual([]);
  });

  it("timeout_marks_failed_and_retry_reuses_the_client_id", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    expect(s.timers.delays()).toEqual([15000]);
    s.timers.fireAll();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed" }]);
    expect(s.list().pending[0]!.error).toBeUndefined();

    s.session.retry("c1");
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "sending" }]);
    const resend = s.calls.at(-1)!;
    expect([resend.method, resend.body]).toEqual(["post", { client_id: "c1", body: "oi" }]);
    expect(s.clientIds()).toBe(1);

    // The first attempt's late rejection does not fail the retry.
    s.calls[1]!.reject(unreachable);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "sending" }]);

    // Unreachable and 5xx are retryable failures too.
    resend.reject(unreachable);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed" }]);
    expect(s.list().pending[0]!.error).toBeUndefined();
    s.session.retry("c1");
    s.calls.at(-1)!.reject({ kind: "api", status: 503, code: "unknown" } satisfies AppError);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed" }]);
    expect(s.list().pending[0]!.error).toBeUndefined();
  });

  it("late_success_after_timeout_still_confirms", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    const post = s.calls.at(-1)!;
    s.timers.fireAll();
    expect(s.list().pending[0]!.state).toBe("failed");
    post.resolve(msg(4, { author_id: ME, client_id: "c1", body: "oi" }));
    await flush();
    expect(s.list().pending).toEqual([]);
    expect(s.ids()).toEqual([1, 2, 3, 4]);
  });

  it("a_4xx_fails_with_its_reason_and_no_retry", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("x".repeat(4001));
    const error: AppError = { kind: "api", status: 400, code: "message_too_long" };
    s.calls.at(-1)!.reject(error);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed", error: messageFor(error) }]);
    const before = s.calls.length;
    s.session.retry("c1");
    expect(s.calls).toHaveLength(before);
    expect(s.list().pending).toMatchObject([{ state: "failed", error: messageFor(error) }]);
    s.session.discard("c1");
    expect(s.list().pending).toEqual([]);
  });

  it("a_late_4xx_after_the_timeout_makes_the_send_discard_only", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    const post = s.calls.at(-1)!;
    s.timers.fireAll();
    expect(s.list().pending[0]!.error).toBeUndefined();
    const error: AppError = { kind: "api", status: 400, code: "empty_message" };
    post.reject(error);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed", error: messageFor(error) }]);
    const before = s.calls.length;
    s.session.retry("c1");
    expect(s.calls).toHaveLength(before);
  });

  it("retry_restarts_the_send_timer", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    s.timers.fireAll();
    expect(s.timers.delays()).toEqual([]);
    s.session.retry("c1");
    expect(s.timers.delays()).toEqual([15000]);
    s.timers.fireAll();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed" }]);
    expect(s.list().pending[0]!.error).toBeUndefined();
    // A retry answered in time leaves no timer behind.
    s.session.retry("c1");
    s.calls.at(-1)!.resolve(msg(4, { author_id: ME, client_id: "c1", body: "oi" }));
    await flush();
    expect(s.timers.delays()).toEqual([]);
    expect(s.list().pending).toEqual([]);
  });

  it("unauthorized_fails_with_its_reason_and_no_retry", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    const error: AppError = { kind: "unauthorized" };
    s.calls.at(-1)!.reject(error);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed", error: messageFor(error) }]);
    const before = s.calls.length;
    s.session.retry("c1");
    expect(s.calls).toHaveLength(before);
  });

  it("close_during_a_send_keeps_it_running_and_the_snapshot_idle", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    s.session.send("de novo");
    const [first, second] = s.calls.slice(-2);
    s.session.close();
    // The sends go on while the chat is closed.
    expect(s.timers.delays()).toEqual([15000, 15000]);
    first!.resolve(msg(4, { author_id: ME, client_id: "c1", body: "oi" }));
    second!.reject(unreachable);
    await flush();
    expect(s.timers.delays()).toEqual([]);
    expect(s.snap()).toEqual({ channelId: null, status: "idle", list: null, loadingOlder: false, loadingNewer: false });
  });

  it("dispose_drops_the_kept_sends", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    const post = s.calls.at(-1)!;
    s.session.close();
    s.session.dispose();
    expect(s.timers.delays()).toEqual([]);
    expect(s.snap()).toEqual({ channelId: null, status: "idle", list: null, loadingOlder: false, loadingNewer: false });
    post.reject(unreachable);
    await flush();
    const reopened = s.session.open(ROOM, 3, 3);
    s.calls.at(-1)!.resolve(page([1, 2, 3]));
    await reopened;
    expect(s.list().pending).toEqual([]);
  });

  it("a_send_failing_after_close_shows_failed_with_retry_on_reopen", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    const post = s.calls.at(-1)!;
    s.session.close();
    post.reject(unreachable);
    await flush();

    const reopened = s.session.open(ROOM, 3, 3);
    s.calls.at(-1)!.resolve(page([1, 2, 3]));
    await reopened;
    expect(s.ids()).toEqual([1, 2, 3]);
    expect(s.list().pending).toEqual([{ clientId: "c1", body: "oi", state: "failed", createdAt: T0 + 500 }]);

    s.session.retry("c1");
    const resend = s.calls.at(-1)!;
    expect([resend.method, resend.path, resend.body]).toEqual([
      "post",
      `/api/channels/${ROOM}/messages`,
      { client_id: "c1", body: "oi" },
    ]);
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "sending" }]);
    resend.resolve(msg(4, { author_id: ME, client_id: "c1", body: "oi" }));
    await flush();
    expect(s.ids()).toEqual([1, 2, 3, 4]);
    expect(s.list().pending).toEqual([]);
  });

  it("a_send_confirmed_after_close_shows_once_on_reopen", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    const sent = msg(4, { author_id: ME, client_id: "c1", body: "oi" });
    s.session.close();
    s.calls.at(-1)!.resolve(sent);
    await flush();
    expect(s.timers.delays()).toEqual([]);

    const reopened = s.session.open(ROOM, 3, 3);
    s.calls.at(-1)!.resolve({ messages: [msg(1), msg(2), msg(3), sent], has_more: false });
    await reopened;
    expect(s.ids()).toEqual([1, 2, 3, 4]);
    expect(s.list().pending).toEqual([]);

    // The answer arrives while the chat opens again; the page already holds the message.
    s.session.send("de novo");
    const second = s.calls.at(-1)!;
    const sent2 = msg(5, { author_id: ME, client_id: "c2", body: "de novo" });
    s.session.close();
    const again = s.session.open(ROOM, 3, 3);
    second.resolve(sent2);
    await flush();
    s.calls.at(-1)!.resolve({ messages: [msg(1), msg(2), msg(3), sent, sent2], has_more: false });
    await again;
    expect(s.ids()).toEqual([1, 2, 3, 4, 5]);
    expect(s.list().pending).toEqual([]);
    expect(s.timers.delays()).toEqual([]);
  });

  it("a_send_timing_out_after_close_shows_failed_on_reopen", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    const post = s.calls.at(-1)!;
    s.session.close();
    s.timers.fireAll();

    const reopened = s.session.open(ROOM, 3, 3);
    s.calls.at(-1)!.resolve(page([1, 2, 3]));
    await reopened;
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed" }]);
    expect(s.list().pending[0]!.error).toBeUndefined();

    // A late success still confirms it.
    post.resolve(msg(4, { author_id: ME, client_id: "c1", body: "oi" }));
    await flush();
    expect(s.ids()).toEqual([1, 2, 3, 4]);
    expect(s.list().pending).toEqual([]);
  });

  it("a_kept_send_the_page_confirms_is_dropped_on_reopen", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    const post = s.calls.at(-1)!;
    s.session.close();
    // My message reached the server; its answer is lost on the way.
    const reopened = s.session.open(ROOM, 3, 3);
    s.calls.at(-1)!.resolve({
      messages: [msg(1), msg(2), msg(3), msg(4, { author_id: ME, client_id: "c1", body: "oi" })],
      has_more: false,
    });
    await reopened;
    expect(s.ids()).toEqual([1, 2, 3, 4]);
    expect(s.list().pending).toEqual([]);
    expect(s.timers.delays()).toEqual([]);
    post.reject(unreachable);
    await flush();
    expect(s.list().pending).toEqual([]);
  });

  it("a_send_answered_after_switching_chats_leaves_the_new_list_alone", async () => {
    const s = setup();
    await openReady(s);
    s.session.send("oi");
    s.session.send("de novo");
    const [first, second] = s.calls.slice(-2);
    const other = s.session.open(OTHER_ROOM, 1, 1);
    s.calls.at(-1)!.resolve(page([1], false, { channel_id: OTHER_ROOM }));
    await other;
    const otherList = s.list();
    first!.resolve(msg(4, { author_id: ME, client_id: "c1", body: "oi" }));
    second!.reject(unreachable);
    await flush();
    expect(s.list()).toBe(otherList);
    expect(s.timers.delays()).toEqual([]);

    // Back to the first chat: the confirmed send is a message, the failed one waits for a retry.
    const back = s.session.open(ROOM, 3, 3);
    s.calls.at(-1)!.resolve({
      messages: [msg(1), msg(2), msg(3), msg(4, { author_id: ME, client_id: "c1", body: "oi" })],
      has_more: false,
    });
    await back;
    expect(s.ids()).toEqual([1, 2, 3, 4]);
    expect(s.list().pending).toMatchObject([{ clientId: "c2", body: "de novo", state: "failed" }]);
  });

  it("send_while_newer_pages_are_missing_leaves_no_gap", async () => {
    const s = setup();
    const opened = s.session.open(ROOM, 8, 300);
    s.calls[0]!.resolve(page([6, 7, 8], true));
    s.calls[1]!.resolve(page([9, 10], true));
    await opened;
    expect(s.list().hasNewer).toBe(true);

    s.session.send("oi");
    const sent = msg(301, { author_id: ME, client_id: "c1", body: "oi" });
    s.calls.at(-1)!.resolve(sent);
    await flush();
    // Confirmed but not appended past the unloaded messages; the latest page is asked for.
    expect(s.list().pending).toEqual([]);
    expect(s.ids()).toEqual([6, 7, 8, 9, 10]);
    const latest = s.calls.at(-1)!;
    expect([latest.method, latest.path]).toEqual(["get", `/api/channels/${ROOM}/messages?limit=50`]);
    // The event arrives while that page is in flight.
    s.session.onServerMessage({ type: "message_created", message: sent });
    latest.resolve({ messages: [msg(299), msg(300), sent], has_more: true });
    await flush();
    expect(s.ids()).toEqual([299, 300, 301]);
    expect(s.list()).toMatchObject({ hasOlder: true, hasNewer: false, unreadFrom: 9, pending: [] });

    // Older paging continues from the new start: no gap.
    void s.session.loadOlder();
    expect(s.calls.at(-1)!.path).toBe(`/api/channels/${ROOM}/messages?before=299&limit=50`);
  });

  it("send_confirmed_by_the_event_while_newer_pages_are_missing_jumps_to_the_end", async () => {
    const s = setup();
    const opened = s.session.open(ROOM, 8, 300);
    s.calls[0]!.resolve(page([6, 7, 8], true));
    s.calls[1]!.resolve(page([9, 10], true));
    await opened;

    s.session.send("oi");
    const post = s.calls.at(-1)!;
    const sent = msg(301, { author_id: ME, client_id: "c1", body: "oi" });
    s.session.onServerMessage({ type: "message_created", message: sent });
    const latest = s.calls.at(-1)!;
    expect(latest.path).toBe(`/api/channels/${ROOM}/messages?limit=50`);
    post.resolve(sent); // the 200 after the event: no second reload
    await flush();
    expect(s.calls.at(-1)).toBe(latest);
    expect(s.ids()).toEqual([6, 7, 8, 9, 10]);
    latest.resolve({ messages: [msg(300), sent], has_more: true });
    await flush();
    expect(s.ids()).toEqual([300, 301]);
    expect(s.list()).toMatchObject({ hasNewer: false, unreadFrom: 9, pending: [] });
  });
});

describe("ChatSession: images", () => {
  const NAME = "a".repeat(32);
  const NAME2 = "b".repeat(32);
  const uploaded = (name: string, width = 40, height = 30): Upload => ({
    name,
    url: `/files/${name}`,
    content_type: "image/png",
    size: 1,
    width,
    height,
  });
  const imageMsg = (id: number, clientId: string, name: string, body = ""): Message =>
    msg(id, {
      author_id: ME,
      client_id: clientId,
      body,
      image: { url: `/files/${name}`, width: 40, height: 30, content_type: "image/png" },
    });
  const posts = (s: ReturnType<typeof setup>) => s.calls.filter((c) => c.method === "post");
  const tooLarge: AppError = { kind: "api", status: 413, code: "upload_too_large" };
  const none = { refusal: null, sent: 0 };

  it("send_images_makes_one_pending_per_file_in_order_with_text_on_the_first", async () => {
    const s = setup();
    // No chat shown: nothing happens.
    expect(await s.session.sendImages([s.image("x.png", 1, 1)], "oi")).toEqual(none);
    expect(s.uploads).toEqual([]);
    expect(s.created).toEqual([]);

    await openReady(s);
    const a = s.image("a.png", 40, 30);
    const b = s.image("b.webp", 10, 20, "image/webp");
    expect(await s.session.sendImages([a, b], "olha")).toEqual({ refusal: null, sent: 2 });
    expect(s.list().pending).toEqual([
      {
        clientId: "c1",
        body: "olha",
        state: "uploading",
        createdAt: T0 + 500,
        image: { localUrl: "blob:1", width: 40, height: 30, progress: 0 },
      },
      {
        clientId: "c2",
        body: "",
        state: "uploading",
        createdAt: T0 + 500,
        image: { localUrl: "blob:2", width: 10, height: 20, progress: 0 },
      },
    ]);
    // One upload at a time: the second waits for the first.
    expect(s.uploads.map((u) => [u.file, u.width, u.height])).toEqual([[a, 40, 30]]);
    // Nothing is posted before its upload.
    expect(posts(s)).toEqual([]);
  });

  it("uploads_run_one_at_a_time_and_post_in_order", async () => {
    const s = setup();
    await openReady(s);
    const a = s.image("a.png", 40, 30);
    const b = s.image("b.png", 40, 30);
    await s.session.sendImages([a, b], "olha");
    // The second (small) one cannot finish first: it has not started.
    expect(s.uploads).toHaveLength(1);
    s.uploads[0]!.progress(0.5);
    expect(s.list().pending.map((p) => [p.state, p.image?.progress])).toEqual([
      ["uploading", 0.5],
      ["uploading", 0],
    ]);
    s.uploads[0]!.resolve(uploaded(NAME));
    await flush();
    expect(s.uploads.map((u) => u.file)).toEqual([a, b]);
    s.uploads[1]!.resolve(uploaded(NAME2));
    await flush();
    expect(posts(s).map((c) => c.body)).toEqual([
      { client_id: "c1", body: "olha", image: NAME },
      { client_id: "c2", body: "", image: NAME2 },
    ]);
  });

  it("sends_keep_call_order_when_measures_finish_in_reverse", async () => {
    const s = setup();
    await openReady(s);
    const a = s.image("a.png", 40, 30);
    const b = s.image("b.png", 40, 30);
    let release!: () => void;
    s.gates.set(a, new Promise<void>((r) => (release = r)));
    const first = s.session.sendImages([a], "um");
    const second = s.session.sendImages([b], "dois");
    await flush();
    // b is measured, but a's call came first: nothing is added yet.
    expect(s.list().pending).toEqual([]);
    expect(s.uploads).toEqual([]);
    release();
    expect(await first).toEqual({ refusal: null, sent: 1 });
    expect(await second).toEqual({ refusal: null, sent: 1 });
    expect(s.list().pending.map((p) => [p.clientId, p.body])).toEqual([
      ["c1", "um"],
      ["c2", "dois"],
    ]);
    expect(s.uploads.map((u) => u.file)).toEqual([a]);
  });

  it("progress_updates_the_pending", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30), s.image("b.png", 40, 30)], "");
    s.uploads[0]!.progress(0.25);
    expect(s.list().pending.map((p) => p.image?.progress)).toEqual([0.25, 0]);
    s.uploads[0]!.progress(0.75);
    expect(s.list().pending.map((p) => p.image?.progress)).toEqual([0.75, 0]);
    expect(s.list().pending.map((p) => p.state)).toEqual(["uploading", "uploading"]);
  });

  it("progress_ticks_within_the_same_percent_change_nothing", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30)], "");
    let changes = 0;
    const off = s.session.store.subscribe(() => changes++);
    s.uploads[0]!.progress(0.421);
    s.uploads[0]!.progress(0.4249);
    expect(changes).toBe(1);
    expect(s.list().pending[0]!.image!.progress).toBe(0.42);
    s.uploads[0]!.progress(0.43);
    expect(changes).toBe(2);
    off();
  });

  it("upload_then_post_with_the_name", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30)], "olha");
    s.uploads[0]!.resolve(uploaded(NAME));
    await flush();
    expect(s.list().pending).toEqual([
      {
        clientId: "c1",
        body: "olha",
        state: "sending",
        createdAt: T0 + 500,
        image: { localUrl: "blob:1", width: 40, height: 30, progress: 1, name: NAME },
      },
    ]);
    const post = posts(s).at(-1)!;
    expect([post.path, post.body]).toEqual([
      `/api/channels/${ROOM}/messages`,
      { client_id: "c1", body: "olha", image: NAME },
    ]);
    const sent = imageMsg(4, "c1", NAME, "olha");
    post.resolve(sent);
    await flush();
    expect(s.list().pending).toEqual([]);
    expect(s.list().messages.at(-1)).toEqual(sent);
  });

  it("upload_network_error_fails_retryably", async () => {
    const s = setup();
    await openReady(s);
    const a = s.image("a.png", 40, 30);
    const b = s.image("b.png", 40, 30);
    await s.session.sendImages([a, b], "olha");
    s.uploads[0]!.progress(0.6);
    // The connection drops in the middle of the upload: the next one starts.
    s.uploads[0]!.reject(unreachable);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed", image: { localUrl: "blob:1" } }, {}]);
    expect(s.list().pending[0]!.error).toBeUndefined();
    expect(s.list().pending[0]!.image!.name).toBeUndefined();
    expect(posts(s)).toEqual([]);
    expect(s.revoked).toEqual([]);
    expect(s.uploads.map((u) => u.file)).toEqual([a, b]);

    // "Tentar de novo" queues the same file again, after the one in flight.
    s.session.retry("c1");
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "uploading", image: { progress: 0 } }, {}]);
    expect(s.uploads).toHaveLength(2);
    s.uploads[1]!.resolve(uploaded(NAME2));
    await flush();
    expect(s.uploads).toHaveLength(3);
    expect(s.uploads[2]!.file).toBe(a);
    expect(s.clientIds()).toBe(2);
    // The first upload's late answer does nothing.
    s.uploads[0]!.resolve(uploaded("f".repeat(32)));
    s.uploads[2]!.resolve(uploaded(NAME));
    await flush();
    expect(posts(s).map((c) => c.body)).toEqual([
      { client_id: "c2", body: "", image: NAME2 },
      { client_id: "c1", body: "olha", image: NAME },
    ]);
  });

  it("upload_413_fails_with_its_reason_discard_only", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30), s.image("b.png", 40, 30)], "");
    s.uploads[0]!.reject(tooLarge);
    await flush();
    // A 401 on an upload: also a reason, no retry (the Shell's binding logs out).
    s.uploads[1]!.reject({ kind: "unauthorized" } satisfies AppError);
    await flush();
    expect(s.list().pending).toMatchObject([
      { clientId: "c1", state: "failed", error: messageFor(tooLarge) },
      { clientId: "c2", state: "failed", error: messageFor({ kind: "unauthorized" }) },
    ]);
    expect(messageFor(tooLarge)).toBe(copy.errors.byCode.upload_too_large);
    s.session.retry("c1");
    s.session.retry("c2");
    expect(s.uploads).toHaveLength(2);
    expect(posts(s)).toEqual([]);
    expect(s.list().pending.map((p) => p.state)).toEqual(["failed", "failed"]);
    s.session.discard("c1");
    expect(s.list().pending.map((p) => p.clientId)).toEqual(["c2"]);
    expect(s.revoked).toEqual(["blob:1"]);
  });

  it("retry_after_upload_posts_without_reuploading", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30)], "olha");
    s.uploads[0]!.resolve(uploaded(NAME));
    await flush();
    posts(s).at(-1)!.reject(unreachable);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed", image: { name: NAME, progress: 1 } }]);
    expect(s.list().pending[0]!.error).toBeUndefined();

    s.session.retry("c1");
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "sending", image: { name: NAME } }]);
    expect(s.uploads).toHaveLength(1);
    expect(posts(s).at(-1)!.body).toEqual({ client_id: "c1", body: "olha", image: NAME });

    // The send times out: the retry still posts the same name.
    s.timers.fireAll();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed", image: { name: NAME } }]);
    s.session.retry("c1");
    expect(s.uploads).toHaveLength(1);
    expect(posts(s)).toHaveLength(3);
    expect(posts(s).at(-1)!.body).toEqual({ client_id: "c1", body: "olha", image: NAME });

    // More than 1 h later the name was swept: the reason, and only "Descartar".
    const swept: AppError = { kind: "api", status: 400, code: "invalid_image" };
    posts(s).at(-1)!.reject(swept);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed", error: messageFor(swept) }]);
  });

  it("cancel_aborts_and_discards_and_revokes", async () => {
    const s = setup();
    await openReady(s);
    const [a, b, c] = [s.image("a.png", 40, 30), s.image("b.png", 40, 30), s.image("c.png", 40, 30)];
    await s.session.sendImages([a, b, c], "olha");
    s.uploads[0]!.progress(0.4);
    // Cancelling the one in flight starts the next.
    s.session.cancel("c1");
    expect(s.uploads[0]!.aborted).toBe(true);
    expect(s.uploads.map((u) => u.file)).toEqual([a, b]);
    expect(s.uploads[1]!.aborted).toBe(false);
    expect(s.list().pending.map((p) => p.clientId)).toEqual(["c2", "c3"]);
    expect(s.revoked).toEqual(["blob:1"]);
    // The aborted upload's rejection fails nothing and posts nothing.
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c2", state: "uploading" }, { clientId: "c3" }]);
    expect(posts(s)).toEqual([]);
    // Cancelling again, or an unknown id: no second revoke.
    s.session.cancel("c1");
    s.session.cancel("nope");
    expect(s.revoked).toEqual(["blob:1"]);
    // A queued one is only removed: it never uploads.
    s.session.cancel("c3");
    expect(s.revoked).toEqual(["blob:1", "blob:3"]);
    expect(s.uploads).toHaveLength(2);

    // Cancelled while its POST is in flight: dropped and revoked; a late success still shows the message.
    s.uploads[1]!.resolve(uploaded(NAME2));
    await flush();
    expect(s.uploads).toHaveLength(2);
    const post = posts(s).at(-1)!;
    s.session.cancel("c2");
    expect(s.list().pending).toEqual([]);
    expect(s.revoked).toEqual(["blob:1", "blob:3", "blob:2"]);
    expect(s.timers.delays()).toEqual([]);
    post.resolve(imageMsg(4, "c2", NAME2));
    await flush();
    expect(s.ids()).toEqual([1, 2, 3, 4]);
    expect(s.revoked).toEqual(["blob:1", "blob:3", "blob:2"]);
  });

  it("confirmed_or_discarded_image_revokes_its_local_url", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages(
      [s.image("a.png", 40, 30), s.image("b.png", 40, 30), s.image("c.png", 40, 30), s.image("d.png", 40, 30)],
      "",
    );
    for (let i = 0; i < 4; i++) {
      s.uploads[i]!.resolve(uploaded(String(i).repeat(32)));
      await flush();
    }
    const [p1, p2, p3, p4] = posts(s);

    // Confirmed by the POST's answer.
    p1!.resolve(imageMsg(4, "c1", "0".repeat(32)));
    await flush();
    expect(s.revoked).toEqual(["blob:1"]);
    // The event after the answer: no second revoke.
    s.session.onServerMessage({ type: "message_created", message: imageMsg(4, "c1", "0".repeat(32)) });
    expect(s.revoked).toEqual(["blob:1"]);

    // Confirmed by the event first; the answer later changes nothing.
    s.session.onServerMessage({ type: "message_created", message: imageMsg(5, "c2", "1".repeat(32)) });
    expect(s.revoked).toEqual(["blob:1", "blob:2"]);
    p2!.resolve(imageMsg(5, "c2", "1".repeat(32)));
    await flush();
    expect(s.revoked).toEqual(["blob:1", "blob:2"]);

    // Discarded after a failure with a reason.
    p3!.reject({ kind: "api", status: 400, code: "invalid_image" } satisfies AppError);
    await flush();
    s.session.discard("c3");
    expect(s.revoked).toEqual(["blob:1", "blob:2", "blob:3"]);

    // Confirmed by a reload's page (the answer was lost on the way).
    s.session.onServerMessage(hello);
    s.calls.at(-1)!.resolve({
      messages: [
        msg(1),
        msg(2),
        msg(3),
        imageMsg(4, "c1", "0".repeat(32)),
        imageMsg(5, "c2", "1".repeat(32)),
        imageMsg(6, "c4", "3".repeat(32)),
      ],
      has_more: false,
    });
    await flush();
    expect(s.list().pending).toEqual([]);
    expect(s.revoked).toEqual(["blob:1", "blob:2", "blob:3", "blob:4"]);
    p4!.reject(unreachable);
    await flush();
    expect(s.revoked).toEqual(["blob:1", "blob:2", "blob:3", "blob:4"]);
  });

  it("kept_image_sends_survive_close_and_keep_uploading", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30), s.image("b.png", 40, 30)], "olha");
    s.session.close();
    expect(s.uploads.map((u) => u.aborted)).toEqual([false]);
    expect(s.revoked).toEqual([]);

    // While the chat is closed: the first finishes and its POST fails, the second starts and moves on.
    s.uploads[0]!.resolve(uploaded(NAME));
    await flush();
    expect(posts(s).map((c) => c.body)).toEqual([{ client_id: "c1", body: "olha", image: NAME }]);
    posts(s)[0]!.reject(unreachable);
    s.uploads[1]!.progress(0.5);
    await flush();

    const reopened = s.session.open(ROOM, 3, 3);
    s.calls.at(-1)!.resolve(page([1, 2, 3]));
    await reopened;
    expect(s.list().pending).toMatchObject([
      { clientId: "c1", body: "olha", state: "failed", image: { localUrl: "blob:1", name: NAME } },
      { clientId: "c2", state: "uploading", image: { localUrl: "blob:2", progress: 0.5 } },
    ]);
    s.session.retry("c1");
    expect(s.uploads).toHaveLength(2);
    expect(posts(s).at(-1)!.body).toEqual({ client_id: "c1", body: "olha", image: NAME });

    // The login ends: the upload is aborted and every local URL revoked, once.
    s.session.close();
    s.session.dispose();
    expect(s.uploads[1]!.aborted).toBe(true);
    expect([...s.revoked].sort()).toEqual(["blob:1", "blob:2"]);
    await flush();
    expect(s.timers.delays()).toEqual([]);
    expect([...s.revoked].sort()).toEqual(["blob:1", "blob:2"]);
  });

  it("dispose_with_a_queue_starts_nothing", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30), s.image("b.png", 40, 30)], "");
    s.session.dispose();
    expect(s.uploads).toHaveLength(1);
    expect(s.uploads[0]!.aborted).toBe(true);
    expect([...s.revoked].sort()).toEqual(["blob:1", "blob:2"]);
    await flush();
    expect(s.uploads).toHaveLength(1);
    // The session stays usable: a new send uploads at once.
    await openReady(s);
    await s.session.sendImages([s.image("c.png", 40, 30)], "");
    expect(s.uploads).toHaveLength(2);
  });

  it("a_deleted_channel_aborts_its_kept_image_sends", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30), s.image("b.png", 40, 30)], "");
    s.session.close();
    s.session.onServerMessage({ type: "channel_deleted", channel_id: ROOM });
    expect(s.uploads).toHaveLength(1);
    expect(s.uploads[0]!.aborted).toBe(true);
    expect(s.revoked).toEqual(["blob:1", "blob:2"]);
  });

  it("refused_file_is_skipped_with_its_reason", async () => {
    const s = setup();
    await openReady(s);
    const svg = new File(["<svg/>"], "x.svg", { type: "image/svg+xml" });
    const big = { name: "big.png", type: "image/png", size: MAX_IMAGE_BYTES + 1 } as unknown as File;
    const broken = imageFile("broken.png"); // a PNG's first bytes, but not in `sizes`: undecodable
    const ok = s.image("ok.png", 40, 30);
    // The first refused file's reason; the text goes with the first image sent.
    expect(await s.session.sendImages([svg, big, broken, ok], "olha")).toEqual({
      refusal: copy.errors.byCode.unsupported_media_type,
      sent: 1,
    });
    expect(s.list().pending).toMatchObject([{ clientId: "c1", body: "olha", image: { localUrl: "blob:1" } }]);
    expect(s.uploads.map((u) => u.file)).toEqual([ok]);
    expect(s.created).toEqual(["blob:1"]);

    expect(await s.session.sendImages([broken, s.image("ok2.png", 1, 1)], "")).toEqual({
      refusal: copy.chat.image.unreadable,
      sent: 1,
    });
    // Every file refused: nothing sent, so the view keeps the draft.
    expect(await s.session.sendImages([big], "texto")).toEqual({
      refusal: copy.errors.byCode.upload_too_large,
      sent: 0,
    });
    expect(s.list().pending.map((p) => p.clientId)).toEqual(["c1", "c2"]);
    expect(s.created).toEqual(["blob:1", "blob:2"]);
  });

  it("file_whose_bytes_are_not_an_image_is_refused_before_measuring", async () => {
    const s = setup();
    await openReady(s);
    // A BMP renamed .png, an AVIF renamed .jpg: the type says image, the first bytes do not.
    const bmp = new File([new Uint8Array([0x42, 0x4d, ...new Array(30).fill(0)])], "print.png", { type: "image/png" });
    const avif = new File([new Uint8Array([0, 0, 0, 0x1c]), "ftypavif", new Uint8Array(4)], "foto.jpg", {
      type: "image/jpeg",
    });
    const short = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "curto.png", { type: "image/png" });
    expect(await s.session.sendImages([bmp, avif, short], "olha")).toEqual({
      refusal: copy.errors.byCode.unsupported_media_type,
      sent: 0,
    });
    expect(s.measured).toEqual([]);
    expect(s.uploads).toEqual([]);
    expect(s.list().pending).toEqual([]);

    // Next to a real image: that one still goes, with the text.
    const ok = s.image("ok.png", 40, 30);
    expect(await s.session.sendImages([bmp, ok], "olha")).toEqual({
      refusal: copy.errors.byCode.unsupported_media_type,
      sent: 1,
    });
    expect(s.measured).toEqual([ok]);
    expect(s.list().pending).toMatchObject([{ clientId: "c1", body: "olha" }]);
  });

  it("image_over_50_megapixels_is_refused_before_decoding", async () => {
    const s = setup();
    await openReady(s);
    // In `sizes`, so a decode would succeed: the header refuses it first.
    const huge = s.image("huge.png", 7072, 7072);
    // A 10 x 10 logical screen hiding an 8000 x 8000 first frame.
    const hugeGif = s.image("tiny-screen.gif", 8000, 8000, "image/gif", [10, 10]);
    expect(await s.session.sendImages([huge, hugeGif], "olha")).toEqual({
      refusal: copy.errors.byCode.image_too_large,
      sent: 0,
    });
    expect(copy.errors.byCode.image_too_large).toBe(
      messageFor({ kind: "api", status: 413, code: "image_too_large" }),
    );
    expect(s.measured).toEqual([]);
    expect(s.uploads).toEqual([]);
    expect(s.list().pending).toEqual([]);

    // Just under the limit, in each type: measured and sent.
    const ok = ["image/png", "image/jpeg", "image/gif", "image/webp"].map((t) => s.image(`ok-${t}`, 7071, 7071, t));
    expect(await s.session.sendImages(ok, "")).toEqual({ refusal: null, sent: 4 });
    expect(s.measured).toEqual(ok);
  });

  it("image_whose_header_has_no_size_is_unreadable_before_decoding", async () => {
    const s = setup();
    await openReady(s);
    const head = new Uint8Array(30);
    head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...ascii("IDAT")]);
    const noIhdr = new File([head], "sem-ihdr.png", { type: "image/png" });
    const zero = imageFile("zero.jpg", "image/jpeg", 0, 10);
    expect(await s.session.sendImages([noIhdr, zero], "olha")).toEqual({
      refusal: copy.chat.image.unreadable,
      sent: 0,
    });
    expect(s.measured).toEqual([]);
    expect(s.uploads).toEqual([]);
  });

  it("upload_413_image_too_large_fails_with_its_reason", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30)], "");
    s.uploads[0]!.reject({ kind: "api", status: 413, code: "image_too_large" } satisfies AppError);
    await flush();
    expect(s.list().pending).toMatchObject([
      { clientId: "c1", state: "failed", error: copy.errors.byCode.image_too_large },
    ]);
    // Not retryable: a retry uploads nothing.
    s.session.retry("c1");
    expect(s.uploads).toHaveLength(1);
    expect(posts(s)).toEqual([]);
  });

  it("images_measured_after_the_chat_closed_are_dropped", async () => {
    const s = setup();
    await openReady(s);
    const sending = s.session.sendImages([s.image("a.png", 40, 30)], "olha");
    s.session.close();
    expect(await sending).toEqual(none);
    expect(s.uploads).toEqual([]);
    expect(s.created).toEqual([]);
  });

  it("send_timeout_starts_only_after_the_upload", async () => {
    const s = setup();
    await openReady(s);
    await s.session.sendImages([s.image("a.png", 40, 30)], "");
    expect(s.timers.delays()).toEqual([]);
    s.uploads[0]!.progress(0.1);
    s.timers.fireAll();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "uploading" }]);
    s.uploads[0]!.resolve(uploaded(NAME));
    await flush();
    expect(s.timers.delays()).toEqual([15000]);
    s.timers.fireAll();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed", image: { name: NAME } }]);
    expect(s.list().pending[0]!.error).toBeUndefined();
  });
});

describe("ChatSession: reconnect", () => {
  it("reload_after_reconnect_keeps_one_copy_of_a_pending_send", async () => {
    const s = setup();
    s.session.onServerMessage(hello);
    await openReady(s);
    expect(s.calls).toHaveLength(1); // no chat was open at that hello_ok: nothing to reload

    s.session.send("oi");
    const post = s.calls.at(-1)!;
    // The POST reached the server; the connection dropped before the answer and came back.
    s.session.onServerMessage(hello);
    const reload = s.calls.at(-1)!;
    expect([reload.method, reload.path]).toEqual(["get", `/api/channels/${ROOM}/messages?limit=50`]);
    expect(s.snap().status).toBe("ready");
    reload.resolve({ messages: [msg(1), msg(2), msg(3), msg(4, { author_id: ME, client_id: "c1", body: "oi" })], has_more: false });
    await flush();
    expect(s.ids()).toEqual([1, 2, 3, 4]);
    expect(s.list().pending).toEqual([]);

    post.reject(unreachable);
    await flush();
    s.timers.fireAll();
    expect(s.ids()).toEqual([1, 2, 3, 4]);
    expect(s.list().pending).toEqual([]);
  });

  it("reload_keeps_failed_pending", async () => {
    const s = setup();
    s.session.onServerMessage(hello);
    const opened = s.session.open(ROOM, 5, 9);
    s.calls[0]!.resolve(page([4, 5]));
    // Not at its end: the reload asks again around the read position.
    s.calls[1]!.resolve(page([6, 7, 8, 9], true));
    await opened;
    expect(s.list()).toMatchObject({ unreadFrom: 6, hasNewer: true });

    s.session.send("oi");
    s.calls.at(-1)!.reject(unreachable);
    await flush();
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed" }]);

    s.session.onServerMessage(hello);
    const [before, after] = s.calls.slice(-2);
    expect([before!.path, after!.path]).toEqual([
      `/api/channels/${ROOM}/messages?before=6&limit=25`,
      `/api/channels/${ROOM}/messages?after=5&limit=50`,
    ]);
    // 6 was deleted meanwhile and 10 arrived: the line stays where it was drawn.
    before!.resolve(page([4, 5], true));
    after!.resolve(page([7, 8, 9, 10]));
    await flush();
    expect(s.ids()).toEqual([4, 5, 7, 8, 9, 10]);
    expect(s.list()).toMatchObject({ unreadFrom: 6, hasOlder: true, hasNewer: false });
    expect(s.list().pending).toMatchObject([{ clientId: "c1", state: "failed" }]);
  });

  it("reconnect_at_the_end_reloads_the_latest_page_and_keeps_the_line", async () => {
    const s = setup();
    const opened = s.session.open(ROOM, 5, 9);
    s.calls[0]!.resolve(page([4, 5]));
    s.calls[1]!.resolve(page([6, 7, 8, 9]));
    await opened;
    expect(s.list()).toMatchObject({ unreadFrom: 6, hasNewer: false });
    // More than a page arrives while the chat stays open at its end.
    for (let id = 10; id <= 70; id++) s.session.onServerMessage({ type: "message_created", message: msg(id) });

    s.session.onServerMessage(hello);
    expect(s.calls).toHaveLength(3);
    const reload = s.calls.at(-1)!;
    expect(reload.path).toBe(`/api/channels/${ROOM}/messages?limit=50`);
    const latest = Array.from({ length: 50 }, (_, i) => 22 + i);
    reload.resolve(page(latest, true));
    await flush();
    expect(s.ids()).toEqual(latest);
    expect(s.list()).toMatchObject({ unreadFrom: 6, hasOlder: true, hasNewer: false });
  });

  it("events_during_a_reload_are_kept", async () => {
    const s = setup();
    s.session.onServerMessage(hello);
    await openReady(s);
    s.session.onServerMessage(hello);
    const reload = s.calls.at(-1)!;
    // Arrives after the server read the page but before the page reaches the app.
    s.session.onServerMessage({ type: "message_created", message: msg(5) });
    s.session.onServerMessage({ type: "message_deleted", channel_id: ROOM, message_id: 2, latest_message_id: 5 });
    reload.resolve(page([1, 2, 3, 4]));
    await flush();
    expect(s.ids()).toEqual([1, 3, 4, 5]);
  });

  it("reconnect_opens_again_a_chat_that_failed_to_load", async () => {
    const s = setup();
    s.session.onServerMessage(hello);
    const opened = s.session.open(ROOM, 3, 3);
    s.calls[0]!.reject(unreachable);
    await opened;
    expect(s.snap().status).toBe("error");
    s.session.onServerMessage(hello);
    expect(s.snap().status).toBe("loading");
    expect(s.calls[1]!.path).toBe(`/api/channels/${ROOM}/messages?limit=50`);
    s.calls[1]!.resolve(page([1, 2, 3]));
    await flush();
    expect(s.snap().status).toBe("ready");
    expect(s.ids()).toEqual([1, 2, 3]);
  });

  it("every_hello_ok_reloads_an_open_chat", async () => {
    const s = setup();
    await openReady(s);
    s.session.onServerMessage(hello);
    expect(s.calls.map((c) => c.path)).toEqual([
      `/api/channels/${ROOM}/messages?limit=50`,
      `/api/channels/${ROOM}/messages?limit=50`,
    ]);
    s.calls[1]!.resolve(page([2, 3, 4]));
    await flush();
    expect(s.ids()).toEqual([2, 3, 4]);

    // While the open is still loading, a hello_ok opens it again and the first answer is dropped.
    const loading = s.session.open(OTHER_ROOM, 1, 1);
    s.session.onServerMessage(hello);
    expect(s.calls).toHaveLength(4);
    s.calls[2]!.resolve(page([9], false, { channel_id: OTHER_ROOM }));
    await loading;
    expect(s.snap().status).toBe("loading");
    s.calls[3]!.resolve(page([1], false, { channel_id: OTHER_ROOM }));
    await flush();
    expect(s.snap().status).toBe("ready");
    expect(s.ids()).toEqual([1]);
  });

  it("a_page_asked_for_around_a_reload_is_dropped", async () => {
    const s = setup();
    const opened = s.session.open(ROOM, 3, 3);
    s.calls[0]!.resolve(page([4, 5, 6], true));
    await opened;

    // Asked for before the reload started.
    void s.session.loadOlder();
    const before = s.calls.at(-1)!;
    s.session.onServerMessage(hello);
    const reload = s.calls.at(-1)!;
    expect(s.snap().loadingOlder).toBe(false);
    // Asked for while the reload was in flight (cut from the old list).
    void s.session.loadOlder();
    const during = s.calls.at(-1)!;
    expect(during.path).toBe(`/api/channels/${ROOM}/messages?before=4&limit=50`);
    reload.resolve(page([7, 8, 9], true));
    await flush();
    expect(s.ids()).toEqual([7, 8, 9]);
    before.resolve(page([1, 2, 3], true));
    during.resolve(page([1, 2, 3], true));
    await flush();
    expect(s.ids()).toEqual([7, 8, 9]);
    expect(s.snap().loadingOlder).toBe(false);
  });

  it("replay_keeps_one_copy_when_the_page_already_holds_the_event", async () => {
    const s = setup();
    await openReady(s);
    s.session.onServerMessage(hello);
    const reload = s.calls.at(-1)!;
    s.session.onServerMessage({ type: "message_created", message: msg(4) });
    reload.resolve(page([1, 2, 3, 4]));
    await flush();
    expect(s.ids()).toEqual([1, 2, 3, 4]);
  });

  it("deleted_channel_closes_the_chat", async () => {
    const s = setup();
    await openReady(s);
    s.session.setDraft(ROOM, "rascunho");
    s.session.send("oi");
    s.session.onServerMessage({ type: "channel_deleted", channel_id: OTHER_ROOM });
    expect(s.snap().channelId).toBe(ROOM);
    s.session.onServerMessage({ type: "channel_deleted", channel_id: ROOM });
    expect(s.snap()).toEqual({ channelId: null, status: "idle", list: null, loadingOlder: false, loadingNewer: false });
    expect(s.session.draft(ROOM)).toBe("rascunho");
    // A send kept for a deleted channel goes with it.
    expect(s.timers.delays()).toEqual([]);
  });
});

describe("ChatSession: drafts and edits", () => {
  it("drafts_survive_switching_chats", async () => {
    const s = setup();
    s.session.setDraft(ROOM, "a");
    void s.session.open(ROOM, 1, 1);
    void s.session.open(OTHER_ROOM, 1, 1);
    s.session.setDraft(OTHER_ROOM, "b");
    s.session.close();
    void s.session.open(ROOM, 1, 1);
    expect(s.session.draft(ROOM)).toBe("a");
    expect(s.session.draft(OTHER_ROOM)).toBe("b");
    expect(s.session.draft(99)).toBe("");
    s.session.setDraft(ROOM, "");
    expect(s.session.draft(ROOM)).toBe("");
  });

  it("edit_and_remove_return_api_errors", async () => {
    const s = setup();
    await openReady(s);
    const listBefore = s.list();

    const forbidden: AppError = { kind: "api", status: 403, code: "forbidden" };
    const editFail = s.session.edit(2, "novo");
    const patch = s.calls.at(-1)!;
    expect([patch.method, patch.path, patch.body]).toEqual(["patch", "/api/messages/2", { body: "novo" }]);
    patch.reject(forbidden);
    expect(await editFail).toEqual(forbidden);

    const editOk = s.session.edit(2, "novo");
    s.calls.at(-1)!.resolve(msg(2, { body: "novo", edited_at: T0 + 100 }));
    expect(await editOk).toBeNull();

    const removeFail = s.session.remove(3);
    const del = s.calls.at(-1)!;
    expect([del.method, del.path]).toEqual(["del", "/api/messages/3"]);
    del.reject(unreachable);
    expect(await removeFail).toEqual(unreachable);

    const removeOk = s.session.remove(3);
    s.calls.at(-1)!.resolve(undefined);
    expect(await removeOk).toBeNull();

    // The list changes only through the server's events.
    expect(s.list()).toBe(listBefore);
    s.session.onServerMessage({ type: "message_updated", message: msg(2, { body: "novo", edited_at: T0 + 100 }) });
    s.session.onServerMessage({ type: "message_deleted", channel_id: ROOM, message_id: 3, latest_message_id: 3 });
    expect(s.list().messages.map((m) => [m.id, m.body])).toEqual([
      [1, "m1"],
      [2, "novo"],
    ]);
  });
});
