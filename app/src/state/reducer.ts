import { shownName } from "./people";
import type { Channel, PresenceState, ServerIdentity, ServerMessage, ShareSettings, User, UserStatus } from "@api/index";

export type PresenceInfo = { screenSharing: boolean };

type PresenceMap = Map<number, Map<number, PresenceInfo>>;

export type ServerState = {
  me: User;
  users: Map<number, User>;
  channels: Map<number, Channel>;
  /** channel id -> user id -> info; only known, enabled users */
  presence: PresenceMap;
  /**
   * Same shape, for users that are unknown or disabled: never shown, but kept so a
   * later user_joined (new account, re-enabled account still in the room) shows them
   * without waiting for a resync.
   */
  held: PresenceMap;
  share: ShareSettings;
  /** channel id -> my last read message id (forward only); known channels only */
  reads: Map<number, number>;
  /** channel id -> newest message id; absent = no messages; known channels only */
  latest: Map<number, number>;
  /** channel id -> my mention count, from the server only; only counts above 0, known channels only */
  mentions: Map<number, number>;
  /** ids of the channels I muted, from the server only; known channels only */
  muted: Set<number>;
  /** user id -> shown presence; absent = offline; kept for unknown users, filtered at display */
  online: Map<number, PresenceState>;
  /** my chosen status; null = the server sent none (a server from before online presence) */
  myStatus: UserStatus | null;
  /** The server's name and icon; both null from a server that has none (or is older). */
  server: ServerIdentity;
  /** Ids of the people watching my share; empty when I do not share (or the server is older). */
  shareViewers: number[];
};

function isVisibleUser(s: { users: Map<number, User> }, userId: number): boolean {
  const u = s.users.get(userId);
  return u !== undefined && !u.disabled;
}

/** Copy-on-write edit of one channel's map; unknown channels are ignored. */
function editChannel(
  s: ServerState,
  which: "presence" | "held",
  channelId: number,
  edit: (m: Map<number, PresenceInfo>) => void,
): ServerState {
  if (!s.channels.has(channelId)) return s;
  const outer = new Map(s[which]);
  const inner = new Map(s[which].get(channelId) ?? []);
  edit(inner);
  outer.set(channelId, inner);
  return { ...s, [which]: outer };
}

/** Copy-on-write raise of one channel's entry (never lowers it); unknown channels are ignored. */
function raise(s: ServerState, which: "reads" | "latest", channelId: number, id: number): ServerState {
  if (!s.channels.has(channelId) || id <= (s[which].get(channelId) ?? 0)) return s;
  const m = new Map(s[which]);
  m.set(channelId, id);
  return { ...s, [which]: m };
}

/** Moves every entry of `userId` from `from` to `to` (channels unchanged). */
function moveUser(s: ServerState, userId: number, from: "presence" | "held"): ServerState {
  const to = from === "presence" ? "held" : "presence";
  const src: PresenceMap = new Map();
  const dst: PresenceMap = new Map(s[to]);
  let moved = false;
  for (const [ch, m] of s[from]) {
    const info = m.get(userId);
    if (info === undefined) {
      src.set(ch, m);
      continue;
    }
    moved = true;
    const rest = new Map(m);
    rest.delete(userId);
    src.set(ch, rest);
    const target = new Map(dst.get(ch) ?? []);
    target.set(userId, info);
    dst.set(ch, target);
  }
  if (!moved) return s;
  return { ...s, [from]: src, [to]: dst };
}

export function reduce(state: ServerState | null, msg: ServerMessage): ServerState | null {
  if (msg.type === "hello_ok") {
    const channels = new Map(msg.channels.map((c) => [c.id, c] as const));
    const users = new Map(msg.users.map((u) => [u.id, u] as const));
    const presence: PresenceMap = new Map();
    const held: PresenceMap = new Map();
    for (const v of msg.voice) {
      if (!channels.has(v.channel_id)) continue;
      const shown = new Map<number, PresenceInfo>();
      const hidden = new Map<number, PresenceInfo>();
      for (const p of v.participants) {
        (isVisibleUser({ users }, p.user_id) ? shown : hidden).set(p.user_id, {
          screenSharing: p.screen_sharing,
        });
      }
      presence.set(v.channel_id, shown);
      if (hidden.size > 0) held.set(v.channel_id, hidden);
    }
    const latest = new Map<number, number>();
    for (const l of msg.latest) if (channels.has(l.channel_id)) latest.set(l.channel_id, l.message_id);
    const reads = new Map<number, number>();
    for (const r of msg.reads) if (channels.has(r.channel_id)) reads.set(r.channel_id, r.last_read_message_id);
    // No saved position (the server read channels and reads apart): read up to the newest message.
    for (const id of channels.keys()) if (!reads.has(id)) reads.set(id, latest.get(id) ?? 0);
    const mentions = new Map<number, number>();
    // A server rolled back to the pre-4d build omits `mentions` and `muted`.
    for (const m of msg.mentions ?? []) if (channels.has(m.channel_id) && m.count > 0) mentions.set(m.channel_id, m.count);
    const muted = new Set((msg.muted ?? []).filter((id) => channels.has(id)));
    // A server from before online presence omits `presence` and `status`.
    const online = new Map<number, PresenceState>();
    for (const p of msg.presence ?? []) if (p.state !== "offline") online.set(p.user_id, p.state);
    const myStatus = msg.status ?? null;
    // A server from before profiles omits `server` and `share_viewers`.
    const server = msg.server ?? { name: null, icon: null };
    const shareViewers = msg.share_viewers ?? [];
    return {
      me: msg.user,
      users,
      channels,
      presence,
      held,
      share: msg.share,
      reads,
      latest,
      mentions,
      muted,
      online,
      myStatus,
      server,
      shareViewers,
    };
  }
  if (!state) return null;

  switch (msg.type) {
    case "voice_joined": {
      const which = isVisibleUser(state, msg.user_id) ? "presence" : "held";
      return editChannel(state, which, msg.channel_id, (m) => {
        m.set(msg.user_id, m.get(msg.user_id) ?? { screenSharing: false });
      });
    }
    case "voice_left": {
      const s = editChannel(state, "presence", msg.channel_id, (m) => {
        m.delete(msg.user_id);
      });
      if (!state.held.get(msg.channel_id)?.has(msg.user_id)) return s;
      return editChannel(s, "held", msg.channel_id, (m) => {
        m.delete(msg.user_id);
      });
    }
    case "screen_share_started":
    case "screen_share_stopped": {
      const on = msg.type === "screen_share_started";
      const which = state.held.get(msg.channel_id)?.has(msg.user_id) ? "held" : "presence";
      return editChannel(state, which, msg.channel_id, (m) => {
        if (m.has(msg.user_id)) m.set(msg.user_id, { screenSharing: on });
      });
    }
    case "channel_created": {
      const channels = new Map(state.channels);
      channels.set(msg.channel.id, msg.channel);
      if (state.reads.has(msg.channel.id)) return { ...state, channels };
      const reads = new Map(state.reads);
      reads.set(msg.channel.id, 0);
      return { ...state, channels, reads };
    }
    case "channel_updated": {
      if (!state.channels.has(msg.channel.id)) return state;
      const channels = new Map(state.channels);
      channels.set(msg.channel.id, msg.channel);
      return { ...state, channels };
    }
    case "channel_deleted": {
      const channels = new Map(state.channels);
      channels.delete(msg.channel_id);
      const presence = new Map(state.presence);
      presence.delete(msg.channel_id);
      const held = new Map(state.held);
      held.delete(msg.channel_id);
      const reads = new Map(state.reads);
      reads.delete(msg.channel_id);
      const latest = new Map(state.latest);
      latest.delete(msg.channel_id);
      const mentions = new Map(state.mentions);
      mentions.delete(msg.channel_id);
      const muted = new Set(state.muted);
      muted.delete(msg.channel_id);
      return { ...state, channels, presence, held, reads, latest, mentions, muted };
    }
    case "user_joined": {
      const users = new Map(state.users);
      users.set(msg.user.id, msg.user);
      const s = { ...state, users };
      return msg.user.disabled ? moveUser(s, msg.user.id, "presence") : moveUser(s, msg.user.id, "held");
    }
    case "user_updated": {
      // Replaces the user (or adds an unknown one); presence stays where it is.
      const users = new Map(state.users);
      users.set(msg.user.id, msg.user);
      return { ...state, users, me: msg.user.id === state.me.id ? msg.user : state.me };
    }
    case "server_updated":
      return { ...state, server: msg.server };
    case "share_viewers":
      return { ...state, shareViewers: msg.user_ids };
    case "user_disabled": {
      const existing = state.users.get(msg.user_id);
      const users = new Map(state.users);
      if (existing) users.set(existing.id, { ...existing, disabled: true });
      return moveUser({ ...state, users }, msg.user_id, "presence");
    }
    case "message_created": {
      const { channel_id, id, author_id } = msg.message;
      const s = raise(state, "latest", channel_id, id);
      // Sending moves the author's read position: my own message from another PC is read.
      return author_id === state.me.id ? raise(s, "reads", channel_id, id) : s;
    }
    case "mention_count": {
      // The server's count for this user (0: none). The app never computes one.
      if (!state.channels.has(msg.channel_id)) return state;
      if (msg.count <= 0) {
        if (!state.mentions.has(msg.channel_id)) return state;
        const mentions = new Map(state.mentions);
        mentions.delete(msg.channel_id);
        return { ...state, mentions };
      }
      if (state.mentions.get(msg.channel_id) === msg.count) return state;
      const mentions = new Map(state.mentions);
      mentions.set(msg.channel_id, msg.count);
      return { ...state, mentions };
    }
    case "mute_updated": {
      if (!state.channels.has(msg.channel_id) || state.muted.has(msg.channel_id) === msg.muted) return state;
      const muted = new Set(state.muted);
      if (msg.muted) muted.add(msg.channel_id);
      else muted.delete(msg.channel_id);
      return { ...state, muted };
    }
    case "presence_updated": {
      // Also sent for me (a duplicate of what I know): idempotent. Unknown users are kept.
      if (msg.state === "offline") {
        if (!state.online.has(msg.user_id)) return state;
        const online = new Map(state.online);
        online.delete(msg.user_id);
        return { ...state, online };
      }
      if (state.online.get(msg.user_id) === msg.state) return state;
      const online = new Map(state.online);
      online.set(msg.user_id, msg.state);
      return { ...state, online };
    }
    case "status_updated":
      return state.myStatus === msg.status ? state : { ...state, myStatus: msg.status };
    case "read_updated":
      return raise(state, "reads", msg.channel_id, msg.last_read_message_id);
    case "message_deleted": {
      // The server's newest id after the delete (0: none left); reads are untouched.
      const { channel_id, latest_message_id } = msg;
      if (!state.channels.has(channel_id)) return state;
      if ((state.latest.get(channel_id) ?? 0) === latest_message_id) return state;
      const latest = new Map(state.latest);
      if (latest_message_id === 0) latest.delete(channel_id);
      else latest.set(channel_id, latest_message_id);
      return { ...state, latest };
    }
    // The message list lives in the open chat (chat/timeline.ts); read state does not change.
    case "message_updated":
    case "voice_move":
    case "version_mismatch":
    case "unauthorized":
      return state;
    default: {
      const unhandled: never = msg;
      void unhandled;
      return state;
    }
  }
}

export function visibleUsers(s: ServerState): User[] {
  return [...s.users.values()]
    .filter((u) => !u.disabled)
    .sort((a, b) => shownName(a).localeCompare(shownName(b)));
}

export function voiceChannels(s: ServerState): Channel[] {
  return [...s.channels.values()]
    .filter((c) => c.kind === "voice")
    .sort((a, b) => a.position - b.position || a.id - b.id);
}

export function textChannels(s: ServerState): Channel[] {
  return [...s.channels.values()]
    .filter((c) => c.kind === "text")
    .sort((a, b) => a.position - b.position || a.id - b.id);
}

export function channelOf(s: ServerState, userId: number): number | null {
  for (const [ch, m] of s.presence) if (m.has(userId)) return ch;
  return null;
}
