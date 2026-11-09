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

/**
 * After a definitive disconnect the Mic must stop (the OS mic indicator turns off) and be
 * forgotten, so the next join starts a new one. `stopping` is the Mic to stop, if any.
 */
export function releaseMicOnDrop<M extends { stop(): void }>(s: {
  promise: Promise<M> | null;
  value: M | null;
}): { next: { promise: null; value: null }; stopping: Promise<M> | null } {
  return { next: { promise: null, value: null }, stopping: s.promise };
}
