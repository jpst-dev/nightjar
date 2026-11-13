import type { ClientMessage, ServerMessage } from "@api/index";

export interface WebSocketLike {
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(): void;
}

export interface TimerLike {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export type ConnectionStatus = "connecting" | "online" | "offline";

export interface ConnectEventsOptions {
  wsBase: string;
  token: string;
  onMessage(m: ServerMessage): void;
  onUnauthorized(): void;
  onVersionMismatch(serverMin: number, serverMax: number): void;
  onStatus(s: ConnectionStatus): void;
  socketFactory?: (url: string) => WebSocketLike;
  timers?: TimerLike;
}

const API_VERSION = 1;
const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];

const CLOSE_VERSION_MISMATCH = 4000;
const CLOSE_UNAUTHORIZED = 4001;
const CLOSE_BAD_HELLO = 4002;
const CLOSE_RESYNC = 4003;

const defaultTimers: TimerLike = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** Connects to `${wsBase}/ws`, says hello, and reconnects until closed or rejected. */
export function connectEvents(opts: ConnectEventsOptions): {
  close(): void;
  setIdle(idle: boolean): void;
  setWatching(ids: readonly number[]): void;
} {
  const factory = opts.socketFactory ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
  const timers = opts.timers ?? defaultTimers;
  let stopped = false;
  let current: WebSocketLike | null = null;
  let timer: unknown = null;
  let backoffIndex = 0;
  // The last idle value the app reported; a fresh connection starts active.
  let idle = false;
  // The shares I watch (user ids).
  let watching = new Set<number>();
  // The socket that has received hello_ok (frames other than hello wait for it).
  let ready: WebSocketLike | null = null;

  function detach(sock: WebSocketLike) {
    sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
  }

  function stop() {
    stopped = true;
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    if (current) {
      const sock = current;
      current = null;
      ready = null;
      detach(sock);
      try {
        sock.close();
      } catch {
        // already closed
      }
    }
  }

  function scheduleReconnect(delay: number) {
    if (stopped || timer !== null) return;
    timer = timers.setTimeout(() => {
      timer = null;
      connect();
    }, delay);
  }

  function nextBackoff(): number {
    const delay = BACKOFF_MS[Math.min(backoffIndex, BACKOFF_MS.length - 1)]!;
    backoffIndex += 1;
    return delay;
  }

  function sendIdle(sock: WebSocketLike) {
    const m: ClientMessage = { type: "idle", idle };
    try {
      sock.send(JSON.stringify(m));
    } catch (e) {
      console.error("ws: could not send idle", e);
    }
  }

  function setIdle(value: boolean) {
    if (idle === value) return;
    idle = value;
    if (ready && ready === current) sendIdle(ready);
  }

  function sendWatching(sock: WebSocketLike, id: number, on: boolean) {
    const m: ClientMessage = { type: "watching", user_id: id, watching: on };
    try {
      sock.send(JSON.stringify(m));
    } catch (e) {
      console.error("ws: could not send watching", e);
    }
  }

  function setWatching(ids: readonly number[]) {
    const next = new Set(ids);
    if (ready && ready === current) {
      for (const id of next) if (!watching.has(id)) sendWatching(ready, id, true);
      for (const id of watching) if (!next.has(id)) sendWatching(ready, id, false);
    }
    watching = next;
  }

  function connect() {
    if (stopped) return;
    opts.onStatus("connecting");
    const sock = factory(`${opts.wsBase}/ws`);
    current = sock;
    const live = () => !stopped && current === sock;

    sock.onopen = () => {
      if (!live()) return;
      const hello: ClientMessage = { type: "hello", api_version: API_VERSION, token: opts.token };
      sock.send(JSON.stringify(hello));
    };

    sock.onmessage = (ev) => {
      if (!live()) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(ev.data));
      } catch (e) {
        console.error("ws: ignoring invalid JSON frame", e);
        return;
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        console.error("ws: ignoring a frame that is not an object");
        return;
      }
      const msg = parsed as ServerMessage;
      if (msg.type === "unauthorized") {
        stop();
        opts.onStatus("offline");
        opts.onUnauthorized();
        return;
      }
      if (msg.type === "version_mismatch") {
        stop();
        opts.onStatus("offline");
        opts.onVersionMismatch(msg.server_min, msg.server_max);
        return;
      }
      if (msg.type === "hello_ok") {
        backoffIndex = 0;
        ready = sock;
        opts.onStatus("online");
        if (idle) sendIdle(sock);
        // A new connection knows nothing: tell it the whole set.
        for (const id of watching) sendWatching(sock, id, true);
      }
      try {
        opts.onMessage(msg);
      } catch (e) {
        // A bug in one handler must not take the socket down with it.
        console.error("ws: onMessage handler threw", e);
      }
    };

    sock.onerror = () => {
      if (!live()) return;
      opts.onStatus("offline");
    };

    sock.onclose = (ev) => {
      if (!live()) return;
      detach(sock);
      current = null;
      ready = null;
      opts.onStatus("offline");
      switch (ev.code) {
        case CLOSE_UNAUTHORIZED:
          stopped = true;
          opts.onUnauthorized();
          return;
        case CLOSE_VERSION_MISMATCH:
          stopped = true;
          // The preceding version_mismatch message normally carries the range.
          opts.onVersionMismatch(0, 0);
          return;
        case CLOSE_RESYNC:
          scheduleReconnect(0);
          return;
        case CLOSE_BAD_HELLO:
          console.error("ws: server rejected hello (4002)");
          scheduleReconnect(nextBackoff());
          return;
        default:
          scheduleReconnect(nextBackoff());
      }
    };
  }

  connect();
  return { close: stop, setIdle, setWatching };
}
