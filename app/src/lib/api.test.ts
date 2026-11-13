import { afterEach, describe, expect, it, vi } from "vitest";
import { Api } from "./api";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("Api", () => {
  it("fetch_type_error_is_unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const api = new Api("https://x.ts.net", "t", () => {});
    await expect(api.get("/api/channels")).rejects.toEqual({ kind: "unreachable" });
  });

  it("unauthorized_maps_to_session_message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(401, { code: "unauthorized" })));
    const onUnauthorized = vi.fn();
    const api = new Api("https://x.ts.net", "t", onUnauthorized);
    await expect(api.get("/api/channels")).rejects.toEqual({ kind: "unauthorized" });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("unauthenticated 401 is an api error and does not log out", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(401, { code: "invalid_credentials" })));
    const onUnauthorized = vi.fn();
    const api = new Api("https://x.ts.net", null, onUnauthorized);
    await expect(api.post("/api/auth/login", { a: 1 })).rejects.toEqual({
      kind: "api",
      status: 401,
      code: "invalid_credentials",
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("authenticated 401 invalid_credentials (wrong current password) does not log out", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(401, { code: "invalid_credentials" })));
    const onUnauthorized = vi.fn();
    const api = new Api("https://x.ts.net", "t", onUnauthorized);
    await expect(api.post("/api/me/password", { a: 1 })).rejects.toEqual({
      kind: "api",
      status: 401,
      code: "invalid_credentials",
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("authenticated 401 with a non-JSON body is still a lost session", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 401 })));
    const onUnauthorized = vi.fn();
    const api = new Api("https://x.ts.net", "t", onUnauthorized);
    await expect(api.get("/api/channels")).rejects.toEqual({ kind: "unauthorized" });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("api_error_code_is_kept", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(409, { code: "username_taken" })));
    const api = new Api("https://x.ts.net", "t", () => {});
    await expect(api.post("/api/users", {})).rejects.toEqual({
      kind: "api",
      status: 409,
      code: "username_taken",
    });
  });

  it("sends auth and json headers, parses body, handles 204", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(200, { ok: 1 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", f);
    const api = new Api("https://x.ts.net", "tok", () => {});
    await expect(api.post("/p", { a: 1 })).resolves.toEqual({ ok: 1 });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://x.ts.net/p");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"a":1}');
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(init.headers["Content-Type"]).toBe("application/json");
    await expect(api.del("/p/1")).resolves.toBeUndefined();
    expect(f.mock.calls[1][1].headers["Content-Type"]).toBeUndefined();
  });

  it("set_mute_posts_the_flag", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", f);
    const api = new Api("https://x.ts.net", "tok", () => {});
    await expect(api.setMute(12, true)).resolves.toBeUndefined();
    await expect(api.setMute(12, false)).resolves.toBeUndefined();
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://x.ts.net/api/channels/12/mute");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"muted":true}');
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(f.mock.calls[1][1].body).toBe('{"muted":false}');
  });

  it("set_mute_failure_rejects_with_the_api_error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(404, { code: "not_found" })));
    const api = new Api("https://x.ts.net", "tok", () => {});
    await expect(api.setMute(99, true)).rejects.toEqual({ kind: "api", status: 404, code: "not_found" });
  });

  it("set_status_posts_the_status", async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", f);
    const api = new Api("https://x.ts.net", "tok", () => {});
    await expect(api.setStatus("dnd")).resolves.toBeUndefined();
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://x.ts.net/api/me/status");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"status":"dnd"}');
  });

  it("non-JSON error body falls back to an unknown code", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("oops", { status: 502 })));
    const api = new Api("https://x.ts.net", "t", () => {});
    await expect(api.get("/x")).rejects.toEqual({ kind: "api", status: 502, code: "unknown" });
  });
  it("non-TypeError fetch failures (AbortError, DOMException) are unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("The operation was aborted.", "AbortError")),
    );
    const api = new Api("https://x.ts.net", "t", () => {});
    await expect(api.get("/api/channels")).rejects.toEqual({ kind: "unreachable" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("weird")));
    await expect(api.get("/api/channels")).rejects.toEqual({ kind: "unreachable" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue("not even an error"));
    await expect(api.get("/api/channels")).rejects.toEqual({ kind: "unreachable" });
  });

  it("a non-JSON 2xx body is an api error with invalid_response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>proxy</html>", { status: 200 })));
    const api = new Api("https://x.ts.net", "t", () => {});
    await expect(api.get("/api/channels")).rejects.toEqual({
      kind: "api",
      status: 200,
      code: "invalid_response",
    });
  });

  it("a body that fails while being read is unreachable", async () => {
    const res = new Response("{}", { status: 200 });
    vi.spyOn(res, "text").mockRejectedValue(new DOMException("aborted", "AbortError"));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
    const api = new Api("https://x.ts.net", "t", () => {});
    await expect(api.get("/api/channels")).rejects.toEqual({ kind: "unreachable" });
  });
});
