import { describe, expect, it } from "vitest";
import { normalizeServerUrl } from "./server-url";

describe("normalizeServerUrl", () => {
  it("normalize_server_url_cases", () => {
    expect(normalizeServerUrl("servidor.tail.ts.net")).toEqual({
      http: "https://servidor.tail.ts.net",
      ws: "wss://servidor.tail.ts.net",
    });
    expect(normalizeServerUrl("  https://x.ts.net:8443/  ")).toEqual({
      http: "https://x.ts.net:8443",
      ws: "wss://x.ts.net:8443",
    });
    expect(normalizeServerUrl("https://x.ts.net/a/b?q=1")).toEqual({
      http: "https://x.ts.net",
      ws: "wss://x.ts.net",
    });
    expect(normalizeServerUrl("http://localhost:3100")).toEqual({
      http: "http://localhost:3100",
      ws: "ws://localhost:3100",
    });
    expect(normalizeServerUrl("http://127.0.0.1:3100/")).toEqual({
      http: "http://127.0.0.1:3100",
      ws: "ws://127.0.0.1:3100",
    });
    expect(normalizeServerUrl("http://x.ts.net")).toBeNull();
    expect(normalizeServerUrl("ftp://x.ts.net")).toBeNull();
    expect(normalizeServerUrl("")).toBeNull();
    expect(normalizeServerUrl("não é url")).toBeNull();
  });
});
