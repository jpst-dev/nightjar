import { describe, expect, it } from "vitest";
import { effectiveVolume, JoinSequencer, shouldReleaseMic, toggleDeafen, toggleMute, type Audio } from "./call-state";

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

describe("shouldReleaseMic", () => {
  it("releases_on_a_definitive_drop_of_the_current_room", () => {
    expect(
      shouldReleaseMic({ kind: "disconnected", roomIsCurrent: true, initiatedByUs: false }),
    ).toBe(true);
  });
  it("keeps_the_mic_when_leave_or_a_join_switch_disconnected_the_room", () => {
    expect(
      shouldReleaseMic({ kind: "disconnected", roomIsCurrent: true, initiatedByUs: true }),
    ).toBe(false);
  });
  it("keeps_the_mic_for_events_of_a_room_that_is_not_current", () => {
    expect(
      shouldReleaseMic({ kind: "disconnected", roomIsCurrent: false, initiatedByUs: false }),
    ).toBe(false);
  });
  it("releases_when_a_join_fails_and_its_ticket_is_still_current", () => {
    expect(shouldReleaseMic({ kind: "join-failed", ticketCurrent: true })).toBe(true);
  });
  it("keeps_the_mic_when_a_superseded_join_fails", () => {
    expect(shouldReleaseMic({ kind: "join-failed", ticketCurrent: false })).toBe(false);
  });
});
