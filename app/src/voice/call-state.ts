export type Audio = { micMuted: boolean; deafened: boolean; mutedBeforeDeafen: boolean };

/** While deafened, unmuting also undeafens. */
export function toggleMute(a: Audio): Audio {
  if (a.deafened) return { micMuted: false, deafened: false, mutedBeforeDeafen: false };
  return { ...a, micMuted: !a.micMuted };
}

/** Deafen also mutes the mic; undeafen restores the mute state from before deafening. */
export function toggleDeafen(a: Audio): Audio {
  if (a.deafened) return { micMuted: a.mutedBeforeDeafen, deafened: false, mutedBeforeDeafen: false };
  return { micMuted: true, deafened: true, mutedBeforeDeafen: a.micMuted };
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
