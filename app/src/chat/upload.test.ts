import { describe, expect, it, vi } from "vitest";
import type { Upload } from "@api/index";
import { uploadImage } from "./upload";

class FakeXhr {
  method = "";
  url = "";
  headers: Record<string, string> = {};
  body: unknown;
  status = 0;
  responseText = "";
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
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

function start(token: string | null = "tok") {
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
});
