import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tauri = true;
const invoke = vi.fn();
const events = new Map<string, (e: { payload: unknown }) => void>();

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => tauri, invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (e: { payload: unknown }) => void) => {
    events.set(name, handler);
    return () => events.delete(name);
  },
}));

import { notifyMention, onNotificationOpen } from "./notify";

const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

describe("notifyMention", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    tauri = true;
    invoke.mockReset().mockResolvedValue(undefined);
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it("notify_mention_invokes_the_command", () => {
    notifyMention(42, { title: "ana em #geral", body: "oi @jp" });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("notify_mention", { channelId: 42, title: "ana em #geral", body: "oi @jp" });
  });

  it("a_failure_is_logged_not_thrown", async () => {
    invoke.mockRejectedValue(new Error("nope"));
    expect(() => notifyMention(1, { title: "t", body: "b" })).not.toThrow();
    await flush();
    expect(warn).toHaveBeenCalledWith("notify: show failed", expect.any(Error));
  });

  it("outside_tauri_nothing_is_invoked", () => {
    tauri = false;
    notifyMention(1, { title: "t", body: "b" });
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("onNotificationOpen", () => {
  beforeEach(() => {
    tauri = true;
    events.clear();
  });

  it("passes_the_channel_id_and_unlistens", async () => {
    const cb = vi.fn();
    const stop = onNotificationOpen(cb);
    await flush();
    events.get("notification-open")?.({ payload: 7 });
    expect(cb).toHaveBeenCalledWith(7);
    stop();
    await flush();
    expect(events.has("notification-open")).toBe(false);
  });

  it("ignores_a_payload_that_is_not_an_id", async () => {
    const cb = vi.fn();
    onNotificationOpen(cb);
    await flush();
    events.get("notification-open")?.({ payload: "7" });
    events.get("notification-open")?.({ payload: 1.5 });
    expect(cb).not.toHaveBeenCalled();
  });

  it("outside_tauri_never_calls_back", async () => {
    tauri = false;
    const cb = vi.fn();
    const stop = onNotificationOpen(cb);
    await flush();
    expect(events.has("notification-open")).toBe(false);
    stop();
  });
});
