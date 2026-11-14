import { describe, expect, it } from "vitest";
import { MIC_NUDGE_KEY, dismissMicNudge, noteAppStart, shouldShowMicNudge } from "./mic-nudge";

function mem(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    map: m,
  };
}

describe("mic nudge", () => {
  it("a PC with no saved session and no settings is pending", () => {
    const s = mem();
    noteAppStart(s);
    expect(s.map.get(MIC_NUDGE_KEY)).toBe("pending");
    expect(shouldShowMicNudge(s)).toBe(true);
  });

  it("an existing user who updates (settings or session saved) never sees it", () => {
    for (const init of [{ "settings.v1": "{}" }, { "session.v1": "{}" }] as Record<string, string>[]) {
      const s = mem(init);
      noteAppStart(s);
      expect(s.map.has(MIC_NUDGE_KEY)).toBe(false);
      expect(shouldShowMicNudge(s)).toBe(false);
    }
  });

  it("a missing key alone is not enough", () => {
    expect(shouldShowMicNudge(mem())).toBe(false);
  });

  it("stays pending across starts until dismissed, then never again", () => {
    const s = mem();
    noteAppStart(s);
    s.setItem("settings.v1", "{}");
    s.setItem("session.v1", "{}");
    noteAppStart(s);
    expect(shouldShowMicNudge(s)).toBe(true);
    dismissMicNudge(s);
    expect(s.map.get(MIC_NUDGE_KEY)).toBe("done");
    noteAppStart(s);
    expect(shouldShowMicNudge(s)).toBe(false);
    s.removeItem("settings.v1");
    s.removeItem("session.v1");
    noteAppStart(s);
    expect(shouldShowMicNudge(s)).toBe(false);
  });

  it("an unknown stored value does not show it", () => {
    expect(shouldShowMicNudge(mem({ [MIC_NUDGE_KEY]: "x" }))).toBe(false);
  });

  it("storage that throws never breaks the app", () => {
    const bad = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    };
    expect(() => noteAppStart(bad)).not.toThrow();
    expect(shouldShowMicNudge(bad)).toBe(false);
    expect(() => dismissMicNudge(bad)).not.toThrow();
  });
});
