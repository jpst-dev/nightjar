import { describe, expect, it } from "vitest";
import { toggleDeafen, toggleMute, type Audio } from "./call-state";
import { canModerate, effectiveAudio, guardToggle, serverBlock } from "./moderation";

const base: Audio = { micMuted: false, deafened: false, mutedBeforeDeafen: false };
const none = { mic: false, receive: false };

describe("serverBlock", () => {
  it("is empty for an unknown user", () => {
    expect(serverBlock(undefined)).toEqual({ mic: false, receive: false });
  });

  it("server mute blocks only the mic", () => {
    expect(serverBlock({ server_muted: true, server_deafened: false })).toEqual({ mic: true, receive: false });
  });

  it("server deafen blocks the mic and the audio", () => {
    expect(serverBlock({ server_muted: false, server_deafened: true })).toEqual({ mic: true, receive: true });
  });
});

describe("canModerate", () => {
  it("is the admin flag", () => {
    expect(canModerate({ is_admin: true } as never)).toBe(true);
    expect(canModerate({ is_admin: false } as never)).toBe(false);
  });
});

describe("effectiveAudio", () => {
  it("a block mutes an open mic and locks it", () => {
    expect(effectiveAudio(base, { mic: true, receive: false })).toMatchObject({ micMuted: true, micLocked: true });
  });

  it("own mute without a block stays muted and unlocked", () => {
    expect(effectiveAudio({ ...base, micMuted: true }, none)).toMatchObject({ micMuted: true, micLocked: false });
  });

  it("own mute stays when the block is lifted", () => {
    expect(effectiveAudio({ ...base, micMuted: true }, none).micMuted).toBe(true);
  });

  it("a lifted deafen keeps the mic lock while the mute stays", () => {
    expect(effectiveAudio(base, { mic: true, receive: false })).toMatchObject({ micLocked: true, audioLocked: false });
  });

  it("receive block deafens and locks the audio", () => {
    expect(effectiveAudio(base, { mic: true, receive: true })).toMatchObject({ deafened: true, audioLocked: true });
  });
});

describe("guardToggle", () => {
  it("mute does nothing while the mic is locked", () => {
    const a = { ...base };
    expect(guardToggle(a, { mic: true, receive: false }, "mute")).toBe(a);
  });

  it("deafen does nothing while the audio is locked", () => {
    const a = { ...base };
    expect(guardToggle(a, { mic: true, receive: true }, "deafen")).toBe(a);
  });

  it("toggles normally otherwise", () => {
    expect(guardToggle(base, none, "mute")).toEqual(toggleMute(base));
    expect(guardToggle(base, none, "deafen")).toEqual(toggleDeafen(base));
    expect(guardToggle(base, { mic: true, receive: false }, "deafen")).toEqual(toggleDeafen(base));
  });
});
