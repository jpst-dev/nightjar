import { describe, expect, it, vi } from "vitest";
import type { ServerMessage } from "@api/index";
import { connectEvents, type TimerLike, type WebSocketLike } from "./ws";

class FakeSocket implements WebSocketLike {
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {}
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  say(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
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
    pending,
    delays: () => [...pending.values()].map((p) => p.ms),
    fire() {
      const [id, t] = [...pending.entries()][0]!;
      pending.delete(id);
      t.fn();
    },
  };
}

const helloOk = { type: "hello_ok", api_version: 1 } as unknown as ServerMessage;

function setup() {
  const sockets: FakeSocket[] = [];
  const t = fakeTimers();
  const cb = {
    onMessage: vi.fn(),
    onUnauthorized: vi.fn(),
    onVersionMismatch: vi.fn(),
    onStatus: vi.fn(),
  };
  const conn = connectEvents({
    wsBase: "wss://h.example",
    token: "tok",
    ...cb,
    timers: t.timers,
    socketFactory: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
  });
  return { sockets, t, cb, conn };
}

describe("connectEvents", () => {
  it("sends_hello_first", () => {
    const { sockets, cb } = setup();
    expect(sockets[0]!.url).toBe("wss://h.example/ws");
    expect(cb.onStatus).toHaveBeenLastCalledWith("connecting");
    sockets[0]!.open();
    expect(sockets[0]!.sent.map((s) => JSON.parse(s))).toEqual([
      { type: "hello", api_version: 1, token: "tok" },
    ]);
    sockets[0]!.say(helloOk);
    expect(cb.onStatus).toHaveBeenLastCalledWith("online");
    expect(cb.onMessage).toHaveBeenCalledWith(helloOk);
  });

  it("reconnects_with_backoff_and_resets_after_hello_ok", () => {
    const { sockets, t, cb } = setup();
    const seen: number[] = [];
    for (let i = 0; i < 3; i++) {
      sockets[i]!.drop();
      expect(cb.onStatus).toHaveBeenLastCalledWith("offline");
      seen.push(...t.delays());
      t.fire();
    }
    expect(seen).toEqual([1000, 2000, 4000]);
    sockets[3]!.open();
    sockets[3]!.say(helloOk);
    sockets[3]!.drop();
    expect(t.delays()).toEqual([1000]);
  });

  it("caps_backoff_at_30s", () => {
    const { sockets, t } = setup();
    const seen: number[] = [];
    for (let i = 0; i < 8; i++) {
      sockets[i]!.drop();
      seen.push(...t.delays());
      t.fire();
    }
    expect(seen).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });

  it("close_4003_reconnects_immediately", () => {
    const { sockets, t } = setup();
    sockets[0]!.drop(4003);
    expect(t.delays()).toEqual([0]);
    t.fire();
    expect(sockets).toHaveLength(2);
  });

  it("close_4002_logs_and_reconnects", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { sockets, t } = setup();
    sockets[0]!.drop(4002);
    expect(err).toHaveBeenCalled();
    expect(t.delays()).toEqual([1000]);
    err.mockRestore();
  });

  it("close_4001_calls_on_unauthorized_without_reconnect", () => {
    const { sockets, t, cb } = setup();
    sockets[0]!.drop(4001);
    expect(cb.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(t.pending.size).toBe(0);
  });

  it("unauthorized_message_then_close_calls_once", () => {
    const { sockets, t, cb } = setup();
    sockets[0]!.say({ type: "unauthorized" });
    sockets[0]!.drop(4001);
    expect(cb.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(t.pending.size).toBe(0);
  });

  it("close_4000_calls_version_mismatch", () => {
    const { sockets, t, cb } = setup();
    sockets[0]!.say({ type: "version_mismatch", server_min: 2, server_max: 3 });
    sockets[0]!.drop(4000);
    expect(cb.onVersionMismatch).toHaveBeenCalledTimes(1);
    expect(cb.onVersionMismatch).toHaveBeenCalledWith(2, 3);
    expect(t.pending.size).toBe(0);
  });

  it("close_4000_without_message_still_calls_version_mismatch", () => {
    const { sockets, cb } = setup();
    sockets[0]!.drop(4000);
    expect(cb.onVersionMismatch).toHaveBeenCalledTimes(1);
  });

  it("close_stops_reconnecting", () => {
    const { sockets, t, conn, cb } = setup();
    sockets[0]!.drop();
    expect(t.pending.size).toBe(1);
    conn.close();
    expect(t.pending.size).toBe(0);
    const before = cb.onStatus.mock.calls.length;
    sockets[0]!.drop();
    expect(t.pending.size).toBe(0);
    expect(sockets).toHaveLength(1);
    expect(cb.onStatus.mock.calls.length).toBe(before);
  });

  it("close_closes_live_socket_and_ignores_late_events", () => {
    const { sockets, t, conn, cb } = setup();
    conn.close();
    expect(sockets[0]!.closed).toBe(true);
    sockets[0]!.say(helloOk);
    sockets[0]!.drop();
    expect(cb.onMessage).not.toHaveBeenCalled();
    expect(t.pending.size).toBe(0);
  });

  it("stale_socket_events_do_not_reconnect_again", () => {
    const { sockets, t, cb } = setup();
    sockets[0]!.drop();
    t.fire();
    sockets[0]!.drop();
    sockets[0]!.say(helloOk);
    expect(t.pending.size).toBe(0);
    expect(cb.onMessage).not.toHaveBeenCalled();
  });

  it("handlers_already_dispatched_for_a_replaced_socket_are_ignored_by_the_live_guard", () => {
    const { sockets, t, cb } = setup();
    // Handlers a browser may have already queued before the socket was detached.
    const stale = sockets[0]!;
    const { onopen, onmessage, onerror, onclose } = stale;
    stale.drop();
    t.fire();
    expect(sockets).toHaveLength(2);
    const statusCalls = cb.onStatus.mock.calls.length;

    onopen?.();
    onmessage?.({ data: JSON.stringify(helloOk) });
    onerror?.();
    onclose?.({ code: 1006 });

    expect(stale.sent).toEqual([]);
    expect(cb.onMessage).not.toHaveBeenCalled();
    expect(cb.onStatus.mock.calls.length).toBe(statusCalls);
    expect(t.pending.size).toBe(0);
    expect(sockets).toHaveLength(2);
    // The replacement is still the live socket.
    sockets[1]!.open();
    expect(sockets[1]!.sent).toHaveLength(1);
  });

  it("error_then_close_schedules_one_reconnect", () => {
    const { sockets, t } = setup();
    sockets[0]!.onerror?.();
    sockets[0]!.drop();
    expect(t.pending.size).toBe(1);
  });

  it("ignores_invalid_json", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { sockets, cb } = setup();
    sockets[0]!.onmessage?.({ data: "{nope" });
    expect(cb.onMessage).not.toHaveBeenCalled();
    err.mockRestore();
  });
  it("ignores_frames_that_are_not_plain_objects", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { sockets, cb } = setup();
    for (const data of ["null", "[]", "[1,2]", "42", '"hi"', "true"]) {
      expect(() => sockets[0]!.onmessage?.({ data })).not.toThrow();
    }
    expect(cb.onMessage).not.toHaveBeenCalled();
    sockets[0]!.say(helloOk);
    expect(cb.onMessage).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  it("a_throwing_on_message_handler_is_contained", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { sockets, cb, t } = setup();
    cb.onMessage.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    sockets[0]!.open();
    expect(() => sockets[0]!.say(helloOk)).not.toThrow();
    expect(err).toHaveBeenCalled();
    sockets[0]!.say({ type: "user_joined" });
    expect(cb.onMessage).toHaveBeenCalledTimes(2);
    expect(sockets[0]!.closed).toBe(false);
    expect(t.pending.size).toBe(0);
    err.mockRestore();
  });

  describe("idle frames", () => {
    const idleFrames = (s: FakeSocket) => s.sent.map((x) => JSON.parse(x)).filter((m) => m.type === "idle");

    it("sends idle only after hello_ok and only on change", () => {
      const { sockets, conn } = setup();
      sockets[0]!.open();
      conn.setIdle(true);
      expect(idleFrames(sockets[0]!)).toEqual([]);
      sockets[0]!.say(helloOk);
      expect(idleFrames(sockets[0]!)).toEqual([{ type: "idle", idle: true }]);
      conn.setIdle(true);
      expect(idleFrames(sockets[0]!)).toHaveLength(1);
      conn.setIdle(false);
      expect(idleFrames(sockets[0]!)).toEqual([
        { type: "idle", idle: true },
        { type: "idle", idle: false },
      ]);
    });

    it("resends_idle_after_reconnect", () => {
      const { sockets, t, conn } = setup();
      sockets[0]!.open();
      sockets[0]!.say(helloOk);
      conn.setIdle(true);
      sockets[0]!.drop(1006);
      t.fire();
      sockets[1]!.open();
      expect(idleFrames(sockets[1]!)).toEqual([]);
      sockets[1]!.say(helloOk);
      expect(sockets[1]!.sent.map((x) => JSON.parse(x)).slice(1)).toEqual([{ type: "idle", idle: true }]);
    });

    it("no idle frame on hello_ok when active", () => {
      const { sockets, t, conn } = setup();
      sockets[0]!.open();
      sockets[0]!.say(helloOk);
      conn.setIdle(true);
      conn.setIdle(false);
      sockets[0]!.drop(1006);
      t.fire();
      sockets[1]!.open();
      sockets[1]!.say(helloOk);
      expect(idleFrames(sockets[1]!)).toEqual([]);
    });
  });
  describe("watching frames", () => {
    const watchFrames = (s: FakeSocket) => s.sent.map((x) => JSON.parse(x)).filter((m) => m.type === "watching");

    it("setWatching sends only the differences", () => {
      const { sockets, conn } = setup();
      sockets[0]!.open();
      sockets[0]!.say(helloOk);
      conn.setWatching([1, 2]);
      conn.setWatching([2, 3]);
      conn.setWatching([2, 3]);
      expect(watchFrames(sockets[0]!)).toEqual([
        { type: "watching", user_id: 1, watching: true },
        { type: "watching", user_id: 2, watching: true },
        { type: "watching", user_id: 3, watching: true },
        { type: "watching", user_id: 1, watching: false },
      ]);
    });

    it("setWatching before hello is sent after hello", () => {
      const { sockets, conn } = setup();
      sockets[0]!.open();
      conn.setWatching([4]);
      expect(watchFrames(sockets[0]!)).toEqual([]);
      sockets[0]!.say(helloOk);
      expect(watchFrames(sockets[0]!)).toEqual([{ type: "watching", user_id: 4, watching: true }]);
    });

    it("reconnect re-sends the whole set", () => {
      const { sockets, t, conn } = setup();
      sockets[0]!.open();
      sockets[0]!.say(helloOk);
      conn.setWatching([1, 2]);
      sockets[0]!.drop(1006);
      t.fire();
      sockets[1]!.open();
      sockets[1]!.say(helloOk);
      expect(watchFrames(sockets[1]!)).toEqual([
        { type: "watching", user_id: 1, watching: true },
        { type: "watching", user_id: 2, watching: true },
      ]);
    });
  });
});
