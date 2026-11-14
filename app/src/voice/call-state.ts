import { DisconnectReason } from "livekit-client";

export type Audio = { micMuted: boolean; deafened: boolean; mutedBeforeDeafen: boolean };

/** While deafened, unmuting also undeafens. */
export function toggleMute(a: Audio): Audio {
  if (a.deafened) return { micMuted: false, deafened: false, mutedBeforeDeafen: false };
  return { ...a, micMuted: !a.micMuted };
}

/** A click on a missing mic means "turn my mic on"; while deafened it never undeafens (the mic stays muted). */
export function retryAudio(a: Audio): Audio {
  if (a.deafened) return a;
  return { ...a, micMuted: false };
}

/** Deafen also mutes the mic; undeafen restores the mute state from before deafening. */
export function toggleDeafen(a: Audio): Audio {
  if (a.deafened) return { micMuted: a.mutedBeforeDeafen, deafened: false, mutedBeforeDeafen: false };
  return { micMuted: true, deafened: true, mutedBeforeDeafen: a.micMuted };
}

/**
 * The mic mute/unmute request failed and the published track is really `actualMuted`.
 * A failed mute while deafening cannot leave "deafened with an open mic" (the mute button
 * would then undeafen): the deafen goes back too, to the state before. Any other failure
 * just takes the real mic state.
 */
export function applyMuteFailure(a: Audio, actualMuted: boolean): Audio {
  if (a.deafened && !actualMuted) return { micMuted: false, deafened: false, mutedBeforeDeafen: false };
  return { ...a, micMuted: actualMuted };
}

/**
 * LiveKit volume for a remote mic (pct 0-200). Without webAudioMix LiveKit sets
 * HTMLMediaElement.volume, which throws above 1, so it is capped at 100 %.
 */
export function effectiveVolume(pct: number, deafened: boolean, webAudioMix: boolean): number {
  if (deafened) return 0;
  return (webAudioMix ? pct : Math.min(pct, 100)) / 100;
}

/** The latest `begin` wins; `cancel` invalidates every ticket (leave while joining). */
export class JoinSequencer {
  private seq = 0;

  begin(_channelId: number): number {
    return ++this.seq;
  }

  cancel(): void {
    this.seq++;
  }

  isCurrent(ticket: number): boolean {
    return ticket === this.seq;
  }
}

export type MicReleaseEvent =
  | { kind: "disconnected"; roomIsCurrent: boolean; initiatedByUs: boolean }
  | { kind: "join-failed"; ticketCurrent: boolean };

/**
 * Whether the Mic must stop (OS indicator off; the next join starts a new one).
 * Yes for a definitive drop of the current room not caused by leave/switch, and for a
 * failed join that is still the current one (e.g. the room dropped before it was current).
 */
export function shouldReleaseMic(e: MicReleaseEvent): boolean {
  return e.kind === "disconnected" ? e.roomIsCurrent && !e.initiatedByUs : e.ticketCurrent;
}

export type PublishDecision = "publish" | "abort" | "abort-release";

/**
 * Checked after the Mic is ready, before publishing. Publishing into a dropped room waits
 * for the signal, then stops the shared Mic track, so it must never happen.
 */
export function publishDecision(s: { roomConnected: boolean; ticketCurrent: boolean }): PublishDecision {
  if (!s.ticketCurrent) return "abort";
  return s.roomConnected ? "publish" : "abort-release";
}

/** "elsewhere": the same account joined the call from another place (LiveKit's duplicate identity). */
export type DropReason = "server-restart" | "channel-deleted" | "reconnect-failed" | "removed" | "elsewhere";

/** Why an unrequested disconnect happened, from LiveKit's reason (anything unknown is a failed reconnect). */
export function dropReason(reason: DisconnectReason | undefined): DropReason {
  switch (reason) {
    case DisconnectReason.SERVER_SHUTDOWN:
      return "server-restart";
    case DisconnectReason.ROOM_DELETED:
      return "channel-deleted";
    case DisconnectReason.PARTICIPANT_REMOVED:
      return "removed";
    case DisconnectReason.DUPLICATE_IDENTITY:
      return "elsewhere";
    default:
      return "reconnect-failed";
  }
}
