import { describe, expect, it, vi } from "vitest";
import type { Upload } from "@api/index";
import type { TimerLike } from "../lib/ws";
import { UPLOAD_STALL_MS, uploadImage } from "./upload";

class FakeXhr {
  method = "";
  url = "";
  headers: Record<string, string> = {};
  body: unknown;
  status = 0;
  responseText = "";
  upload: {
    onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
    onload: (() => void) | null;
  } = { onprogress: null, onload: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  aborted = false;
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send(body: unknown) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  reply(status: number, body: unknown) {
    this.status = status;
    this.responseText = typeof body === "string" ? body : JSON.stringify(body);
    this.onload?.();
  }
}

const record: Upload = {
  name: "a".repeat(32),
  url: `/files/${"a".repeat(32)}`,
  content_type: "image/png",
  size: 3,
  width: 10,
  height: 20,
};

/** Timers on a clock the test moves: `advance(ms)` fires every timer due by then, in order. */
function fakeClock() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { fn: () => void; at: number }>();
  const timers: TimerLike = {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeout: (id) => {
      pending.delete(id as number);
    },
  };
  return {
    timers,
    pending,
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
  };
}

function start(token: string | null = "tok", timers?: TimerLike) {
  const x = new FakeXhr();
  const progress = vi.fn();
  const file = new Blob(["abc"], { type: "image/png" });
  const up = uploadImage({
    base: "https://srv",
    token,
    file,
    width: 10,
    height: 20,
    onProgress: progress,
    xhr: () => x as unknown as XMLHttpRequest,
    timers,
  });
  return { x, progress, file, up };
}

describe("uploadImage", () => {
  it("upload_reports_progress_and_resolves_the_record", async () => {
    const { x, progress, file, up } = start();
    expect(x.method).toBe("POST");
    expect(x.url).toBe("https://srv/api/uploads?width=10&height=20");
    expect(x.headers.Authorization).toBe("Bearer tok");
    expect(x.body).toBe(file);
    x.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    x.upload.onprogress?.({ lengthComputable: false, loaded: 2, total: 0 });
    x.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 4 });
    expect(progress.mock.calls).toEqual([[0.25], [1]]);
    x.reply(201, record);
    await expect(up.done).resolves.toEqual(record);
  });

  it("sends_no_authorization_without_a_token", () => {
    const { x } = start(null);
    expect(x.headers.Authorization).toBeUndefined();
  });

  it("upload_maps_413_415_and_network_errors", async () => {
    const a = start();
    a.x.reply(413, { code: "upload_too_large" });
    await expect(a.up.done).rejects.toEqual({ kind: "api", status: 413, code: "upload_too_large" });

    const b = start();
    b.x.reply(415, { code: "unsupported_media_type" });
    await expect(b.up.done).rejects.toEqual({ kind: "api", status: 415, code: "unsupported_media_type" });

    const c = start();
    c.x.reply(502, "<html>");
    await expect(c.up.done).rejects.toEqual({ kind: "api", status: 502, code: "unknown" });

    const d = start();
    d.x.reply(401, { code: "unauthorized" });
    await expect(d.up.done).rejects.toEqual({ kind: "unauthorized" });

    const e = start(null);
    e.x.reply(401, { code: "unauthorized" });
    await expect(e.up.done).rejects.toEqual({ kind: "api", status: 401, code: "unauthorized" });

    const f = start();
    f.x.onerror?.();
    await expect(f.up.done).rejects.toEqual({ kind: "unreachable" });

    const g = start();
    g.x.reply(201, "<html>");
    await expect(g.up.done).rejects.toEqual({ kind: "api", status: 201, code: "invalid_response" });
  });

  it("abort_rejects_as_unreachable", async () => {
    const { x, up } = start();
    up.abort();
    expect(x.aborted).toBe(true);
    await expect(up.done).rejects.toEqual({ kind: "unreachable" });
  });

  it("stall_is_30_s", () => {
    expect(UPLOAD_STALL_MS).toBe(30000);
  });

  it("no_progress_for_30_s_aborts_and_fails_unreachable", async () => {
    const clock = fakeClock();
    const { x, up } = start("tok", clock.timers);
    clock.advance(29_999);
    expect(x.aborted).toBe(false);
    clock.advance(1);
    expect(x.aborted).toBe(true);
    await expect(up.done).rejects.toEqual({ kind: "unreachable" });
    expect(clock.pending.size).toBe(0);
  });

  it("progress_rearms_the_stall_timer", async () => {
    const clock = fakeClock();
    const { x, up } = start("tok", clock.timers);
    clock.advance(29_000);
    x.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    clock.advance(1_000);
    // 30 s since the upload started, 1 s since the last progress.
    expect(x.aborted).toBe(false);
    clock.advance(28_999);
    expect(x.aborted).toBe(false);
    clock.advance(1);
    // 59 s: 30 s without progress.
    expect(x.aborted).toBe(true);
    await expect(up.done).rejects.toEqual({ kind: "unreachable" });
  });

  it("a_progress_event_without_a_length_still_rearms", () => {
    const clock = fakeClock();
    const { x } = start("tok", clock.timers);
    clock.advance(20_000);
    x.upload.onprogress?.({ lengthComputable: false, loaded: 2, total: 0 });
    clock.advance(20_000);
    expect(x.aborted).toBe(false);
  });

  it("body_sent_waits_30_s_for_the_answer", async () => {
    const clock = fakeClock();
    const { x, up } = start("tok", clock.timers);
    clock.advance(10_000);
    x.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 4 });
    clock.advance(10_000);
    x.upload.onload?.();
    clock.advance(29_999);
    expect(x.aborted).toBe(false);
    clock.advance(1);
    expect(x.aborted).toBe(true);
    await expect(up.done).rejects.toEqual({ kind: "unreachable" });
  });

  it("a_settled_upload_clears_the_stall_timer", async () => {
    for (const settle of [
      (x: FakeXhr) => x.reply(201, record),
      (x: FakeXhr) => x.reply(413, { code: "upload_too_large" }),
      (x: FakeXhr) => x.onerror?.(),
    ]) {
      const clock = fakeClock();
      const { x, up } = start("tok", clock.timers);
      clock.advance(5_000);
      settle(x);
      await up.done.catch(() => {});
      expect(clock.pending.size).toBe(0);
      clock.advance(60_000);
      expect(x.aborted).toBe(false);
    }
  });

  it("a_user_abort_clears_the_stall_timer", async () => {
    const clock = fakeClock();
    const { x, up } = start("tok", clock.timers);
    clock.advance(5_000);
    up.abort();
    await expect(up.done).rejects.toEqual({ kind: "unreachable" });
    expect(clock.pending.size).toBe(0);
    x.aborted = false;
    clock.advance(60_000);
    expect(x.aborted).toBe(false);
  });
});
