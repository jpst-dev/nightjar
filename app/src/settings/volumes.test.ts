import { describe, expect, it, vi } from "vitest";
import type { StorageLike } from "./settings";
import { getVolume, setVolume } from "./volumes";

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
