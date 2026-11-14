import { describe, expect, it } from "vitest";
import { AUDIO_KEY, loadAudio, saveAudio } from "./saved-audio";
import type { StorageLike } from "./settings";

function fakeStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const UNMUTED = { micMuted: false, deafened: false, mutedBeforeDeafen: false };

describe("saved audio", () => {
  it("defaults_to_unmuted", () => {
    const s = fakeStorage();
    expect(loadAudio(s)).toEqual(UNMUTED);
    s.map.set(AUDIO_KEY, "x");
    expect(loadAudio(s)).toEqual(UNMUTED);
    s.map.set(AUDIO_KEY, "[]");
    expect(loadAudio(s)).toEqual(UNMUTED);
  });

  it("round_trips_the_persons_choice", () => {
    const s = fakeStorage();
    const muted = { micMuted: true, deafened: false, mutedBeforeDeafen: false };
    saveAudio(s, muted);
    expect(loadAudio(s)).toEqual(muted);
    expect(JSON.parse(s.getItem("audio.v1")!)).toEqual(muted);
    const deaf = { micMuted: true, deafened: true, mutedBeforeDeafen: false };
    saveAudio(s, { ...deaf, extra: 1 } as typeof deaf);
    expect(loadAudio(s)).toEqual(deaf);
    expect(Object.keys(JSON.parse(s.getItem("audio.v1")!)).sort()).toEqual([
      "deafened",
      "micMuted",
      "mutedBeforeDeafen",
    ]);
  });

  it("normalizes_impossible_states", () => {
    const s = fakeStorage();
    s.map.set(AUDIO_KEY, JSON.stringify({ deafened: true, micMuted: false }));
    expect(loadAudio(s)).toEqual({ micMuted: true, deafened: true, mutedBeforeDeafen: false });
    s.map.set(AUDIO_KEY, JSON.stringify({ micMuted: false, deafened: false, mutedBeforeDeafen: true }));
    expect(loadAudio(s).mutedBeforeDeafen).toBe(false);
    s.map.set(AUDIO_KEY, JSON.stringify({ micMuted: "yes" }));
    expect(loadAudio(s).micMuted).toBe(false);
  });

  it("a_failing_storage_never_throws", () => {
    const s: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {},
    };
    expect(() => saveAudio(s, UNMUTED)).not.toThrow();
    expect(loadAudio(s)).toEqual(UNMUTED);
  });
});
