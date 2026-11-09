import type { Channel, ServerMessage, ShareSettings, User } from "@api/index";

export type PresenceInfo = { screenSharing: boolean };

export type ServerState = {
  me: User;
  users: Map<number, User>;
  channels: Map<number, Channel>;
  /** channel id -> user id -> info */
  presence: Map<number, Map<number, PresenceInfo>>;
  share: ShareSettings;
};

function withPresence(
  s: ServerState,
  channelId: number,
  edit: (m: Map<number, PresenceInfo>) => void,
): ServerState {
  if (!s.channels.has(channelId)) return s;
  const current = s.presence.get(channelId);
  const presence = new Map(s.presence);
  const inner = new Map(current ?? []);
  edit(inner);
  presence.set(channelId, inner);
  return { ...s, presence };
}

export function reduce(state: ServerState | null, msg: ServerMessage): ServerState | null {
  if (msg.type === "hello_ok") {
    const channels = new Map(msg.channels.map((c) => [c.id, c] as const));
    const presence = new Map<number, Map<number, PresenceInfo>>();
    for (const v of msg.voice) {
      if (!channels.has(v.channel_id)) continue;
      presence.set(
        v.channel_id,
        new Map(v.participants.map((p) => [p.user_id, { screenSharing: p.screen_sharing }] as const)),
      );
    }
    return {
      me: msg.user,
      users: new Map(msg.users.map((u) => [u.id, u] as const)),
      channels,
      presence,
      share: msg.share,
    };
  }
  if (!state) return null;

  switch (msg.type) {
    case "voice_joined":
      return withPresence(state, msg.channel_id, (m) => {
        m.set(msg.user_id, m.get(msg.user_id) ?? { screenSharing: false });
      });
    case "voice_left":
      return withPresence(state, msg.channel_id, (m) => {
        m.delete(msg.user_id);
      });
    case "screen_share_started":
    case "screen_share_stopped": {
      const on = msg.type === "screen_share_started";
      return withPresence(state, msg.channel_id, (m) => {
        if (m.has(msg.user_id)) m.set(msg.user_id, { screenSharing: on });
      });
    }
    case "channel_created": {
      const channels = new Map(state.channels);
      channels.set(msg.channel.id, msg.channel);
      return { ...state, channels };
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
      return { ...state, channels, presence };
    }
    case "user_joined": {
      const users = new Map(state.users);
      users.set(msg.user.id, msg.user);
      return { ...state, users };
    }
    case "user_disabled": {
      const existing = state.users.get(msg.user_id);
      const users = new Map(state.users);
      if (existing) users.set(existing.id, { ...existing, disabled: true });
      const presence = new Map<number, Map<number, PresenceInfo>>();
      for (const [ch, m] of state.presence) {
        const inner = new Map(m);
        inner.delete(msg.user_id);
        presence.set(ch, inner);
      }
      return { ...state, users, presence };
    }
    default:
      return state;
  }
}

export function visibleUsers(s: ServerState): User[] {
  return [...s.users.values()]
    .filter((u) => !u.disabled)
    .sort((a, b) => a.username.localeCompare(b.username));
}

export function voiceChannels(s: ServerState): Channel[] {
  return [...s.channels.values()]
    .filter((c) => c.kind === "voice")
    .sort((a, b) => a.position - b.position || a.id - b.id);
}

export function channelOf(s: ServerState, userId: number): number | null {
  for (const [ch, m] of s.presence) if (m.has(userId)) return ch;
  return null;
}
