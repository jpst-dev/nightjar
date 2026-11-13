import { describe, expect, it, vi } from "vitest";
import type { StorageLike } from "../settings/settings";
import { loadTried, saveTried } from "./tried";

function fakeStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe("tried", () => {
  it("round-trips an attempt", () => {
    const s = fakeStorage();
    expect(loadTried(s)).toBeNull();
    saveTried(s, { version: "0.3.0", at: 123 });
    expect(loadTried(s)).toEqual({ version: "0.3.0", at: 123 });
    expect(s.data.has("update.v1")).toBe(true);
  });

  it.each(["{", "[]", '{"version":1,"at":"x"}', "null", '{"version":"0.3.0"}'])(
    "corrupt storage reads as never tried (%s)",
    (raw) => {
      expect(loadTried(fakeStorage({ "update.v1": raw }))).toBeNull();
    },
  );

  it("a storage that throws on write does not throw", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {},
    };
    expect(() => saveTried(s, { version: "0.3.0", at: 1 })).not.toThrow();
    err.mockRestore();
  });
});
