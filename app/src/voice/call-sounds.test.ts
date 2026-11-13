import { describe, expect, it } from "vitest";
import { type Audio, toggleDeafen, toggleMute } from "./call-state";
import { audioSound, CallSoundTracker, snapshotOf, type SoundSnapshot } from "./call-sounds";
import type { CallView } from "./room";

function snap(p: Partial<{ channelId: number | null; status: SoundSnapshot["status"]; others: number[]; sharing: number[]; dropped: boolean }> = {}): SoundSnapshot {
  return {
    channelId: p.channelId ?? 1,
    status: p.status ?? "connected",
    others: new Set(p.others ?? []),
    sharing: new Set(p.sharing ?? []),
    dropped: p.dropped ?? false,
  };
}

const audio = (a: Partial<Audio> = {}): Audio => ({ micMuted: false, deafened: false, mutedBeforeDeafen: false, ...a });

describe("snapshotOf", () => {
  it("my own share never plays", () => {
    const view = {
      channelId: 1,
      status: "connected",
      lastDrop: null,
      participants: new Map([
        [7, { speaking: false, micMuted: false, sharing: true, shareAudio: false }],
        [8, { speaking: false, micMuted: false, sharing: true, shareAudio: false }],
      ]),
    } as unknown as CallView;
    const s = snapshotOf(view, 7);
    expect([...s.others]).toEqual([8]);
    expect([...s.sharing]).toEqual([8]);
    expect(s.dropped).toBe(false);
  });
});

describe("CallSoundTracker", () => {
  it("first connected snapshot plays selfJoin and nothing for people already there", () => {
    const t = new CallSoundTracker();
    expect(t.update(snap({ others: [1, 2], sharing: [2] }))).toEqual(["selfJoin"]);
    expect(t.update(snap({ others: [1, 2], sharing: [2] }))).toEqual([]);
  });

  it("someone connecting plays otherJoin; leaving plays otherLeave", () => {
    const t = new CallSoundTracker();
    t.update(snap({ others: [1] }));
    expect(t.update(snap({ others: [1, 2] }))).toEqual(["otherJoin"]);
    expect(t.update(snap({ others: [1] }))).toEqual(["otherLeave"]);
  });

  it("two people arriving in one update play one otherJoin", () => {
    const t = new CallSoundTracker();
    t.update(snap());
    expect(t.update(snap({ others: [1, 2] }))).toEqual(["otherJoin"]);
  });

  it("share published plays shareStart; unpublished plays shareStop", () => {
    const t = new CallSoundTracker();
    t.update(snap({ others: [1] }));
    expect(t.update(snap({ others: [1], sharing: [1] }))).toEqual(["shareStart"]);
    expect(t.update(snap({ others: [1] }))).toEqual(["shareStop"]);
  });

  it("someone leaving while sharing plays only otherLeave; arriving sharing plays only otherJoin", () => {
    const t = new CallSoundTracker();
    t.update(snap({ others: [1], sharing: [1] }));
    expect(t.update(snap({}))).toEqual(["otherLeave"]);
    expect(t.update(snap({ others: [2], sharing: [2] }))).toEqual(["otherJoin"]);
  });

  it("arriving sharing over two snapshots plays only otherJoin", () => {
    let t0 = 0;
    const t = new CallSoundTracker(() => t0);
    t.update(snap());
    expect(t.update(snap({ others: [1] }))).toEqual(["otherJoin"]);
    t0 = 500;
    expect(t.update(snap({ others: [1], sharing: [1] }))).toEqual([]);
  });

  it("a share 2 s after joining plays shareStart", () => {
    let t0 = 0;
    const t = new CallSoundTracker(() => t0);
    t.update(snap());
    expect(t.update(snap({ others: [1] }))).toEqual(["otherJoin"]);
    t0 = 2000;
    expect(t.update(snap({ others: [1], sharing: [1] }))).toEqual(["shareStart"]);
  });

  it("reconnect that restores everyone plays nothing", () => {
    const t = new CallSoundTracker();
    t.update(snap({ others: [1, 2] }));
    expect(t.update(snap({ status: "reconnecting" }))).toEqual([]);
    expect(t.update(snap({ others: [1, 2] }))).toEqual([]);
  });

  it("reconnect that lost someone plays otherLeave once", () => {
    const t = new CallSoundTracker();
    t.update(snap({ others: [1, 2] }));
    expect(t.update(snap({ status: "reconnecting" }))).toEqual([]);
    expect(t.update(snap({ others: [1] }))).toEqual(["otherLeave"]);
    expect(t.update(snap({ others: [1] }))).toEqual([]);
  });

  it("switch to another room plays only selfJoin", () => {
    const t = new CallSoundTracker();
    t.update(snap({ channelId: 1, others: [1] }));
    expect(t.update(snap({ channelId: 2, status: "connecting" }))).toEqual([]);
    expect(t.update(snap({ channelId: 2, others: [3] }))).toEqual(["selfJoin"]);
  });

  it("failed switch plays nothing", () => {
    const t = new CallSoundTracker();
    t.update(snap({ channelId: 1 }));
    expect(t.update(snap({ channelId: 2, status: "connecting" }))).toEqual([]);
    expect(t.update(snap({ channelId: null, status: "idle", dropped: false }))).toEqual([]);
  });

  it("drop plays selfLeave", () => {
    const t = new CallSoundTracker();
    t.update(snap());
    expect(t.update(snap({ channelId: null, status: "idle", dropped: true }))).toEqual(["selfLeave"]);
  });

  it("drop after reconnecting plays selfLeave", () => {
    const t = new CallSoundTracker();
    t.update(snap());
    t.update(snap({ status: "reconnecting" }));
    expect(t.update(snap({ channelId: null, status: "idle", dropped: true }))).toEqual(["selfLeave"]);
  });

  it("leaveByUser plays selfLeave once; the idle after it plays nothing", () => {
    const t = new CallSoundTracker();
    t.update(snap());
    expect(t.leaveByUser()).toEqual(["selfLeave"]);
    expect(t.update(snap({ channelId: null, status: "idle" }))).toEqual([]);
    expect(t.leaveByUser()).toEqual([]);
  });

  it("leaveByUser outside a call plays nothing", () => {
    expect(new CallSoundTracker().leaveByUser()).toEqual([]);
  });
});

describe("audioSound", () => {
  it("mute and unmute", () => {
    expect(audioSound(audio(), toggleMute(audio()))).toBe("mute");
    expect(audioSound(audio({ micMuted: true }), toggleMute(audio({ micMuted: true })))).toBe("unmute");
  });

  it("deafen (also mutes) and undeafen", () => {
    const deaf = toggleDeafen(audio());
    expect(audioSound(audio(), deaf)).toBe("deafen");
    expect(audioSound(deaf, toggleDeafen(deaf))).toBe("undeafen");
  });

  it("unmute while deafened plays undeafen", () => {
    const deaf = toggleDeafen(audio());
    expect(audioSound(deaf, toggleMute(deaf))).toBe("undeafen");
  });

  it("no change is null", () => {
    expect(audioSound(audio(), audio())).toBeNull();
  });
});
