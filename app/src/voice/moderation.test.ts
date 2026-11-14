import { describe, expect, it } from "vitest";
import type { User } from "@api/User";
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

  it("gives strict booleans for a user from an older server (no flags)", () => {
    const old = { id: 1, username: "ana", is_admin: false } as unknown as User;
    const b = serverBlock(old);
    expect(b.mic).toBe(false);
    expect(b.receive).toBe(false);
    const e = effectiveAudio(base, b);
    expect(e).toStrictEqual({
      micMuted: false,
      deafened: false,
      micLocked: false,
      audioLocked: false,
      micMissing: false,
    });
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
    expect(effectiveAudio({ ...base, micMuted: true }, { mic: true, receive: false })).toMatchObject({
      micLocked: true,
      audioLocked: false,
      micMuted: true,
    });
  });

  it("receive block deafens and locks the audio", () => {
    expect(effectiveAudio(base, { mic: true, receive: true })).toMatchObject({ deafened: true, audioLocked: true });
  });
});

describe("effectiveAudio with a missing mic", () => {
  it("a_missing_mic_shows_muted_without_touching_the_choice", () => {
    expect(effectiveAudio(base, none, true)).toStrictEqual({
      micMuted: true,
      deafened: false,
      micLocked: false,
      audioLocked: false,
      micMissing: true,
    });
    // The server lock wins.
    expect(effectiveAudio(base, { mic: true, receive: false }, true).micMissing).toBe(false);
    expect(effectiveAudio(base, none).micMissing).toBe(false);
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
