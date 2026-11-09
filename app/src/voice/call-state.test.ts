import { describe, expect, it } from "vitest";
import { effectiveVolume, JoinSequencer, toggleDeafen, toggleMute, type Audio } from "./call-state";

const base: Audio = { micMuted: false, deafened: false, mutedBeforeDeafen: false };

describe("call-state", () => {
  it("deafen_mutes_and_restores_previous", () => {
    const fromMuted = toggleDeafen({ ...base, micMuted: true });
    expect(fromMuted).toMatchObject({ micMuted: true, deafened: true });
    expect(toggleDeafen(fromMuted)).toMatchObject({ micMuted: true, deafened: false });

    const fromUnmuted = toggleDeafen(base);
    expect(fromUnmuted).toMatchObject({ micMuted: true, deafened: true });
    expect(toggleDeafen(fromUnmuted)).toMatchObject({ micMuted: false, deafened: false });
  });

  it("unmute_while_deafened_undeafens", () => {
    const deafened = toggleDeafen(base);
    expect(toggleMute(deafened)).toMatchObject({ micMuted: false, deafened: false });
  });

  it("join_latest_request_wins", () => {
    const seq = new JoinSequencer();
    const t1 = seq.begin(1);
    const t2 = seq.begin(2);
    expect(seq.isCurrent(t1)).toBe(false);
    expect(seq.isCurrent(t2)).toBe(true);
  });

  it("effective_volume_caps_at_100_without_web_audio_mix", () => {
    expect(effectiveVolume(200, false, true)).toBe(2);
    expect(effectiveVolume(200, false, false)).toBe(1);
    expect(effectiveVolume(50, false, false)).toBe(0.5);
    expect(effectiveVolume(150, true, true)).toBe(0);
    expect(effectiveVolume(150, true, false)).toBe(0);
  });
});
