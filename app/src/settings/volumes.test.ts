import { describe, expect, it, vi } from "vitest";
import type { StorageLike } from "./settings";
import { getShareVolume, getVolume, isLocallyMuted, setLocallyMuted, setShareVolume, setVolume } from "./volumes";

function fakeStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("volumes", () => {
  it("volume_default_100_and_clamped", () => {
    const s = fakeStorage();
    expect(getVolume(s, 1)).toBe(100);
    setVolume(s, 1, 250);
    expect(getVolume(s, 1)).toBe(200);
    setVolume(s, 1, -10);
    expect(getVolume(s, 1)).toBe(0);
    setVolume(s, 1, 73.6);
    expect(getVolume(s, 1)).toBe(74);
  });

  it("volume_is_per_user_id", () => {
    const s = fakeStorage();
    setVolume(s, 1, 50);
    setVolume(s, 2, 150);
    expect(getVolume(s, 1)).toBe(50);
    expect(getVolume(s, 2)).toBe(150);
    expect(getVolume(s, 3)).toBe(100);
  });

  it("corrupt_storage_gives_default", () => {
    const s = fakeStorage();
    s.setItem("volumes.v1", "{bad");
    expect(getVolume(s, 1)).toBe(100);
    setVolume(s, 1, 40);
    expect(getVolume(s, 1)).toBe(40);
    s.setItem("volumes.v1", JSON.stringify({ "1": "loud" }));
    expect(getVolume(s, 1)).toBe(100);
  });

  it("share_volume_is_separate_from_voice", () => {
    const s = fakeStorage();
    expect(getShareVolume(s, 1)).toBe(100);
    setShareVolume(s, 1, 30);
    setVolume(s, 1, 180);
    expect(getShareVolume(s, 1)).toBe(30);
    expect(getVolume(s, 1)).toBe(180);
    setShareVolume(s, 1, 500);
    expect(getShareVolume(s, 1)).toBe(200);
    expect(getVolume(s, 1)).toBe(180);
    expect(s.getItem("share-volumes.v1")).toBe(JSON.stringify({ "1": 200 }));
  });
});

describe("volumes storage write failures", () => {
  it("set_volume_does_not_throw_when_storage_write_fails", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("quota", "QuotaExceededError");
      },
      removeItem: () => {},
    };
    expect(() => setVolume(s, 1, 50)).not.toThrow();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("local mutes", () => {
  it("round_trips_per_user", () => {
    const s = fakeStorage();
    expect(isLocallyMuted(s, 1)).toBe(false);
    setLocallyMuted(s, 1, true);
    setLocallyMuted(s, 2, true);
    expect(isLocallyMuted(s, 1)).toBe(true);
    setLocallyMuted(s, 1, false);
    expect(isLocallyMuted(s, 1)).toBe(false);
    expect(isLocallyMuted(s, 2)).toBe(true);
    expect(JSON.parse(s.getItem("voice-mutes.v1")!)).toEqual([2]);
  });

  it("bad_data_reads_as_empty", () => {
    const s = fakeStorage();
    s.setItem("voice-mutes.v1", "{nope");
    expect(isLocallyMuted(s, 1)).toBe(false);
    s.setItem("voice-mutes.v1", '{"a":1}');
    expect(isLocallyMuted(s, 1)).toBe(false);
    setLocallyMuted(s, 3, true);
    expect(isLocallyMuted(s, 3)).toBe(true);
  });
});
