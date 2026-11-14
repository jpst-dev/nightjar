import { describe, expect, it } from "vitest";
import { DisconnectReason } from "livekit-client";
import { applyMuteFailure, dropReason, effectiveVolume, JoinSequencer, publishDecision, retryAudio, shouldReleaseMic, toggleDeafen, toggleMute, type Audio } from "./call-state";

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

  it("failed_mute_while_deafening_goes_back_to_before_deafen", () => {
    const deafening = toggleDeafen(base); // mic was open; the mute request then failed (actual: open)
    expect(applyMuteFailure(deafening, false)).toEqual(base);
    // Never {deafened: true, micMuted: false}, and the mute button must not undeafen.
    expect(toggleMute(applyMuteFailure(deafening, false))).toMatchObject({ micMuted: true, deafened: false });
  });

  it("failed_mute_without_deafen_just_syncs_the_mic", () => {
    expect(applyMuteFailure({ ...base, micMuted: true }, false)).toEqual(base);
  });

  it("failed_unmute_keeps_the_mic_muted_and_not_deafened", () => {
    // Unmute button while deafened: undeafen applied, unmute failed (actual: muted).
    expect(applyMuteFailure(toggleMute(toggleDeafen(base)), true)).toEqual({
      micMuted: true,
      deafened: false,
      mutedBeforeDeafen: false,
    });
    // Undeafen that restores an open mic: the unmute failed.
    expect(applyMuteFailure(toggleDeafen(toggleDeafen(base)), true)).toMatchObject({ micMuted: true, deafened: false });
  });

  it("a_failure_that_changes_nothing_keeps_a_valid_deafened_state", () => {
    const deafened = toggleDeafen({ ...base, micMuted: true });
    expect(applyMuteFailure(deafened, true)).toEqual(deafened);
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

describe("retryAudio", () => {
  it("retryAudio_turns_the_mic_on_but_never_undeafens", () => {
    expect(retryAudio({ micMuted: true, deafened: false, mutedBeforeDeafen: false })).toEqual({
      micMuted: false,
      deafened: false,
      mutedBeforeDeafen: false,
    });
    expect(retryAudio(base)).toEqual(base);
    const deaf: Audio = { micMuted: true, deafened: true, mutedBeforeDeafen: false };
    expect(retryAudio(deaf)).toBe(deaf);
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

describe("publishDecision", () => {
  it("publishes_into_a_connected_room_for_the_current_join", () => {
    expect(publishDecision({ roomConnected: true, ticketCurrent: true })).toBe("publish");
  });
  it("aborts_and_releases_the_mic_when_the_current_join_lost_its_room", () => {
    expect(publishDecision({ roomConnected: false, ticketCurrent: true })).toBe("abort-release");
  });
  it("aborts_without_releasing_when_the_join_was_superseded", () => {
    expect(publishDecision({ roomConnected: true, ticketCurrent: false })).toBe("abort");
    expect(publishDecision({ roomConnected: false, ticketCurrent: false })).toBe("abort");
  });
});

describe("dropReason", () => {
  it("drop_reason_maps_livekit_reasons", () => {
    expect(dropReason(DisconnectReason.SERVER_SHUTDOWN)).toBe("server-restart");
    expect(dropReason(DisconnectReason.ROOM_DELETED)).toBe("channel-deleted");
    expect(dropReason(DisconnectReason.PARTICIPANT_REMOVED)).toBe("removed");
    expect(dropReason(DisconnectReason.DUPLICATE_IDENTITY)).toBe("elsewhere");
    expect(dropReason(DisconnectReason.SIGNAL_CLOSE)).toBe("reconnect-failed");
    expect(dropReason(DisconnectReason.JOIN_FAILURE)).toBe("reconnect-failed");
    expect(dropReason(DisconnectReason.UNKNOWN_REASON)).toBe("reconnect-failed");
    expect(dropReason(undefined)).toBe("reconnect-failed");
  });
});
