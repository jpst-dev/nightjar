// The read poster for one login, across reconnections. A read POST that failed (or was still waiting in its
// 2 s window) when the connection dropped is lost; the `hello_ok` that follows then brings the old position
// back and the in-call dot would stay lit until the next message. So each reconnection starts a new poster
// and posts again every id this app already reported as read that the server does not have.

import type { ServerState } from "../state/reducer";
import { readPosition, type ReadPoster } from "./read-state";

export type ReconnectState = Pick<ServerState, "reads" | "latest"> & { channels: Map<number, unknown> };

export interface ChatReaderOptions {
  makePoster: () => ReadPoster;
}

export interface ChatReader {
  /** The newest id seen in a channel (only when the chat counts as read). */
  seen(channelId: number, id: number): void;
  /** Posts every pending id now (a chat closing). */
  flush(): void;
  /** After a `hello_ok` (already reduced into `s`): a new poster, and the lost reports posted again. */
  reconnected(s: ReconnectState): void;
  /** Cancels the poster's timers without posting; later calls do nothing. */
  dispose(): void;
}

export function createChatReader(opts: ChatReaderOptions): ChatReader {
  let poster = opts.makePoster();
  let disposed = false;
  /** channel id -> the highest id reported as read in this login. */
  const reported = new Map<number, number>();

  return {
    seen(channelId, id) {
      if (disposed) return;
      if (id > (reported.get(channelId) ?? 0)) reported.set(channelId, id);
      poster.seen(channelId, id);
    },
    flush() {
      if (!disposed) poster.flush();
    },
    reconnected(s) {
      if (disposed) return;
      poster.dispose();
      poster = opts.makePoster();
      for (const [channelId, id] of reported) {
        if (!s.channels.has(channelId)) reported.delete(channelId);
        else if (id > readPosition(s, channelId)) poster.seen(channelId, id);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      poster.dispose();
    },
  };
}
