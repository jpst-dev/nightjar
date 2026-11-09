import { describe, expect, it } from "vitest";
import { JoinSequencer, toggleDeafen, toggleMute, type Audio } from "./call-state";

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
});
