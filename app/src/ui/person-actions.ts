// The person menu's admin actions (spec "Server mute and server deafen", "Move", "Disconnect"). The menu follows the
// server's `user_updated` and voice presence, not these calls.
import type { VoiceModerationRequest, VoiceMoveRequest } from "@api/index";
import type { Api } from "../lib/api";

export function personActions(api: Pick<Api, "post">) {
  const moderate = (id: number, body: VoiceModerationRequest) =>
    api.post<void>(`/api/users/${id}/voice-moderation`, body);
  return {
    setServerMuted: (id: number, on: boolean): Promise<void> => moderate(id, { server_muted: on }),
    setServerDeafened: (id: number, on: boolean): Promise<void> => moderate(id, { server_deafened: on }),
    move: (id: number, channelId: number): Promise<void> =>
      api.post<void>(`/api/users/${id}/voice-move`, { channel_id: channelId } satisfies VoiceMoveRequest),
    disconnect: (id: number): Promise<void> => api.post<void>(`/api/users/${id}/voice-disconnect`),
  };
}
