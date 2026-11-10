import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSettingsStore, defaultSettings, type PttBinding, type Settings } from "../settings/settings";
import { createPtt, talkState, type PttDeps } from "./ptt";

const V: PttBinding = { kind: "key", vk: 0x56 };
const B: PttBinding = { kind: "key", vk: 0x42 };

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

/** A controller with fake native calls; `press`/`lose` play the native events. */
function rig(initial: Partial<Settings> = {}, opts: { inCall?: boolean } = {}) {
  const settings = createSettingsStore(memoryStorage());
  settings.save({ ...defaultSettings, ...initial });
  const talk: (boolean | null)[] = [];
  const sent: (PttBinding | null)[] = [];
  let failNext: string | null = null;
  let pressed: ((p: boolean) => void) | null = null;
  let lost: (() => void) | null = null;
  const deps: PttDeps = {
    settings,
    setBinding: async (b) => {
      sent.push(b);
      if (failNext) {
        const code = failNext;
        failNext = null;
        throw code;
      }
    },
    captureNext: async () => V,
    keyName: async (b) => (b.kind === "key" ? String.fromCharCode(b.vk) : b.button),
    onPressed: (fn) => {
      pressed = fn;
      return () => {
        pressed = null;
      };
    },
    onLost: (fn) => {
      lost = fn;
      return () => {
        lost = null;
      };
    },
    setTalk: (open) => talk.push(open),
  };
  const ptt = createPtt(deps);
  if (opts.inCall ?? true) ptt.setInCall(true);
  return {
    ptt,
    settings,
    talk,
    sent,
    failNextSend: (code: string) => {
      failNext = code;
    },
    press: (p: boolean) => pressed?.(p),
    lose: () => lost?.(),
    last: () => talk.at(-1),
  };
}

const on = { pttEnabled: true, pttBinding: V, pttReleaseMs: 200 };

describe("talkState", () => {
  const base = { enabled: true, pressed: false, muted: false, releasePending: false };

  it("disabled → null", () => {
    expect(talkState({ ...base, enabled: false })).toBe(null);
    expect(talkState({ ...base, enabled: false, pressed: true, muted: true })).toBe(null);
  });

  it("enabled, not pressed → false", () => {
    expect(talkState(base)).toBe(false);
  });

  it("pressed → true", () => {
    expect(talkState({ ...base, pressed: true })).toBe(true);
    expect(talkState({ ...base, releasePending: true })).toBe(true);
  });

  it("muted always false even when pressed", () => {
    expect(talkState({ ...base, muted: true, pressed: true })).toBe(false);
    expect(talkState({ ...base, muted: true, releasePending: true })).toBe(false);
  });
});

describe("createPtt", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("disabled → null", async () => {
    const r = rig();
    await flush();
    expect(r.last()).toBe(null);
    expect(r.ptt.view().talk).toBe(null);
    r.press(true);
    expect(r.last()).toBe(null);
    // No binding was ever sent: no hook while push-to-talk is off.
    expect(r.sent).toEqual([]);
  });

  it("enabled, not pressed → false", async () => {
    const r = rig(on);
    await flush();
    expect(r.last()).toBe(false);
    expect(r.sent).toEqual([V]);
  });

  it("pressed → true", async () => {
    const r = rig(on);
    r.press(true);
    expect(r.last()).toBe(true);
    expect(r.ptt.view().talk).toBe(true);
  });

  it("released keeps true for pttReleaseMs then false", async () => {
    const r = rig(on);
    r.press(true);
    r.press(false);
    expect(r.last()).toBe(true);
    vi.advanceTimersByTime(199);
    expect(r.last()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(r.last()).toBe(false);
    expect(r.talk).toEqual([false, true, false]);
  });

  it("release with pttReleaseMs 0 closes at once", () => {
    const r = rig({ ...on, pttReleaseMs: 0 });
    r.press(true);
    r.press(false);
    expect(r.last()).toBe(false);
  });

  it("muted always false even when pressed", () => {
    const r = rig(on);
    r.ptt.setMuted(true);
    r.press(true);
    expect(r.last()).toBe(false);
    // Unmuting while not pressed starts closed.
    r.press(false);
    vi.advanceTimersByTime(1000);
    r.ptt.setMuted(false);
    expect(r.last()).toBe(false);
    // Muting while talking closes at once, without the release time.
    r.press(true);
    expect(r.last()).toBe(true);
    r.ptt.setMuted(true);
    expect(r.last()).toBe(false);
  });

  it("re-press inside the release window cancels the pending close", () => {
    const r = rig(on);
    r.press(true);
    r.press(false);
    vi.advanceTimersByTime(150);
    r.press(true);
    vi.advanceTimersByTime(500);
    expect(r.last()).toBe(true);
    expect(r.talk).toEqual([false, true]);
    r.press(false);
    vi.advanceTimersByTime(200);
    expect(r.talk).toEqual([false, true, false]);
  });

  it("enabled without a binding stays off", async () => {
    const r = rig({ pttEnabled: true, pttBinding: null });
    await flush();
    expect(r.last()).toBe(null);
    expect(r.sent).toEqual([]);
  });

  it("settings changes send the binding once per change", async () => {
    const r = rig();
    await flush();
    r.settings.save({ ...r.settings.get(), pttEnabled: true });
    // Turned on without a key: nothing to bind yet (a capture may be waiting).
    r.settings.save({ ...r.settings.get(), micGainPct: 120 });
    await flush();
    expect(r.sent).toEqual([]);
    r.settings.save({ ...r.settings.get(), pttBinding: V });
    r.settings.save({ ...r.settings.get(), pttBinding: { ...V } });
    await flush();
    expect(r.sent).toEqual([V]);
    expect(r.last()).toBe(false);
    r.settings.save({ ...r.settings.get(), pttBinding: B });
    r.settings.save({ ...r.settings.get(), pttEnabled: false });
    await flush();
    expect(r.sent).toEqual([V, B, null]);
    expect(r.last()).toBe(null);
  });

  it("turning it off while pressed goes back to the normal gate", () => {
    const r = rig(on);
    r.press(true);
    r.settings.save({ ...r.settings.get(), pttEnabled: false });
    expect(r.last()).toBe(null);
  });

  it("a failed binding is reported and kept closed until a retry works", async () => {
    const r = rig();
    r.failNextSend("hook_failed");
    r.settings.save({ ...r.settings.get(), ...on });
    await flush();
    expect(r.ptt.view().failed).toBe(true);
    expect(r.last()).toBe(false);
    r.press(true);
    expect(r.last()).toBe(false);
    r.ptt.resync();
    await flush();
    expect(r.sent).toEqual([V, V]);
    expect(r.ptt.view().failed).toBe(false);
  });

  it("a hook lost for good closes the mic and asks for a retry", async () => {
    const r = rig(on);
    await flush();
    r.press(true);
    r.lose();
    expect(r.last()).toBe(false);
    expect(r.ptt.view().failed).toBe(true);
    // The native side dropped the binding: the same key is sent again on retry.
    r.ptt.resync();
    await flush();
    expect(r.sent).toEqual([V, V]);
    expect(r.ptt.view().failed).toBe(false);
  });

  it("resync re-sends the current binding (cancels a waiting capture)", async () => {
    const r = rig(on);
    await flush();
    r.ptt.resync();
    await flush();
    expect(r.sent).toEqual([V, V]);
  });

  it("key name follows the binding", async () => {
    const r = rig(on);
    await flush();
    expect(r.ptt.view().keyName).toBe("V");
    r.settings.save({ ...r.settings.get(), pttBinding: { kind: "mouse", button: "x2" } });
    expect(r.ptt.view().keyName).toBe(null);
    await flush();
    expect(r.ptt.view().keyName).toBe("x2");
  });

  it("dispose removes the binding and stops listening", async () => {
    const r = rig(on);
    await flush();
    r.ptt.dispose();
    await flush();
    expect(r.sent).toEqual([V, null]);
    r.press(true);
    expect(r.last()).toBe(false);
  });

  it("not in a call → binding null", async () => {
    const r = rig(on, { inCall: false });
    await flush();
    // No hook outside a call, even with push-to-talk on.
    expect(r.sent).toEqual([]);
    expect(r.ptt.view().enabled).toBe(true);
    expect(r.last()).toBe(false);
    // A stale press (no hook should exist) does not open anything.
    r.press(true);
    expect(r.last()).toBe(false);
    // Settings changes outside a call send nothing either.
    r.settings.save({ ...r.settings.get(), pttBinding: B });
    await flush();
    expect(r.sent).toEqual([]);
  });

  it("joining a call sends the binding", async () => {
    const r = rig(on, { inCall: false });
    await flush();
    r.ptt.setInCall(true);
    await flush();
    expect(r.sent).toEqual([V]);
    r.press(true);
    expect(r.last()).toBe(true);
    // Joining again (same call) sends nothing new.
    r.ptt.setInCall(true);
    await flush();
    expect(r.sent).toEqual([V]);
  });

  it("leaving the call sends null", async () => {
    const r = rig(on);
    await flush();
    r.press(true);
    r.ptt.setInCall(false);
    await flush();
    expect(r.sent).toEqual([V, null]);
    // The press ends with the call, without the release time.
    expect(r.last()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(r.talk).toEqual([false, true, false]);
    // Joining again installs it again.
    r.ptt.setInCall(true);
    await flush();
    expect(r.sent).toEqual([V, null, V]);
  });

  it("capture outside a call still works and restores null", async () => {
    const r = rig({}, { inCall: false });
    await flush();
    const binding = await r.ptt.capture();
    expect(binding).toEqual(V);
    r.settings.save({ ...r.settings.get(), pttEnabled: true, pttBinding: binding });
    await flush();
    // The capture's own hooks are the native side's; no binding is installed for it.
    expect(r.sent).toEqual([]);
    // A failed or abandoned capture resyncs: outside a call that is "no binding".
    r.ptt.resync();
    await flush();
    expect(r.sent).toEqual([null]);
    expect(r.ptt.view().failed).toBe(false);
  });

  it("a hook lost in a call is not reported after leaving it", async () => {
    const r = rig(on);
    await flush();
    r.lose();
    expect(r.ptt.view().failed).toBe(true);
    r.ptt.setInCall(false);
    await flush();
    expect(r.ptt.view().failed).toBe(false);
    r.ptt.setInCall(true);
    await flush();
    expect(r.sent).toEqual([V, V]);
    expect(r.ptt.view().failed).toBe(false);
  });
});
