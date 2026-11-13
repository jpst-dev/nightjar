import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings, type CallSoundKind, type Settings } from "../settings/settings";
import type { CallSound } from "./call-sounds";
import { createCallSoundPlayer, IDLE_CLOSE_MS, REPEAT_MS, type SoundOut } from "./call-sound-player";

const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

/** How long the fake schedule says a sound takes to die out, in s. */
const SOUND_S = 1;

function setup(over: Partial<Settings> = {}, dryRun: Promise<boolean> = Promise.resolve(false)) {
  let settings: Settings = { ...defaultSettings, callSounds: true, callSoundsVolume: 50, ...over };
  const log: string[] = [];
  const played: { sound: CallSound; t0: number; volume: number; kind: CallSoundKind }[] = [];
  let opened = 0;
  const open = (): SoundOut => {
    opened++;
    const n = opened;
    return {
      // The fake context's clock follows the faked Date.
      ctx: {
        get currentTime() {
          return Date.now() / 1000;
        },
      } as BaseAudioContext,
      input: {} as AudioNode,
      setOutput(id) {
        log.push(`route ${n} ${id}`);
        return Promise.resolve();
      },
      close() {
        log.push(`close ${n}`);
      },
    };
  };
  const schedule = vi.fn(
    (_ctx: BaseAudioContext, _dest: AudioNode, sound: CallSound, t0: number, volume: number, kind: CallSoundKind) => {
      played.push({ sound, t0, volume, kind });
      return t0 + SOUND_S;
    },
  );
  const player = createCallSoundPlayer({
    settings: () => settings,
    dryRun,
    open,
    schedule,
    now: () => Date.now(),
  });
  return {
    player,
    played,
    log,
    opened: () => opened,
    set(s: Partial<Settings>) {
      settings = { ...settings, ...s };
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createCallSoundPlayer", () => {
  it("switched off plays nothing and opens nothing", async () => {
    const t = setup({ callSounds: false });
    t.player.play("otherJoin");
    await flush();
    expect(t.played).toEqual([]);
    expect(t.opened()).toBe(0);
  });

  it("volume 0 plays nothing", async () => {
    const t = setup({ callSoundsVolume: 0 });
    t.player.play("otherJoin");
    t.player.preview();
    await flush();
    expect(t.played).toEqual([]);
    expect(t.opened()).toBe(0);
  });

  it("same sound within 250 ms plays once, after 250 ms twice", async () => {
    const t = setup();
    t.player.play("otherJoin");
    await flush();
    vi.advanceTimersByTime(REPEAT_MS - 1);
    t.player.play("otherJoin");
    await flush();
    expect(t.played.map((p) => p.sound)).toEqual(["otherJoin"]);
    vi.advanceTimersByTime(1);
    t.player.play("otherJoin");
    await flush();
    expect(t.played.map((p) => p.sound)).toEqual(["otherJoin", "otherJoin"]);
  });

  it("different sounds within 250 ms both play", async () => {
    const t = setup();
    t.player.play("otherJoin");
    t.player.play("shareStart");
    await flush();
    expect(t.played.map((p) => p.sound)).toEqual(["otherJoin", "shareStart"]);
    expect(t.opened()).toBe(1);
  });

  it("schedules 20 ms ahead at the saved volume", async () => {
    const t = setup({ callSoundsVolume: 73 });
    vi.setSystemTime(2000);
    t.player.play("mute");
    await flush();
    expect(t.played).toHaveLength(1);
    expect(t.played[0].t0).toBeCloseTo(2.02, 10);
    expect(t.played[0].volume).toBe(73);
  });

  it("plays the saved sound kind, madeira by default", async () => {
    const t = setup();
    t.player.play("mute");
    await flush();
    t.set({ callSoundsKind: "poleiro" });
    t.player.play("unmute");
    await flush();
    expect(t.played.map((p) => [p.sound, p.kind])).toEqual([
      ["mute", "madeira"],
      ["unmute", "poleiro"],
    ]);
  });

  it("preview plays the kind chosen just before", async () => {
    const t = setup();
    t.set({ callSoundsKind: "poleiro" });
    t.player.preview();
    await flush();
    expect(t.played.map((p) => [p.sound, p.kind])).toEqual([["otherJoin", "poleiro"]]);
  });

  it("dry run logs and never opens", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const t = setup({}, Promise.resolve(true));
    t.player.play("selfJoin");
    t.player.preview();
    await flush();
    expect(info.mock.calls).toEqual([["call sound (dry run): selfJoin"], ["call sound (dry run): otherJoin"]]);
    expect(t.played).toEqual([]);
    expect(t.opened()).toBe(0);
  });

  it("routes to the saved output once, again when it changes", async () => {
    const t = setup({ outputDeviceId: "spk-1" });
    t.player.play("otherJoin");
    t.player.play("otherLeave");
    await flush();
    expect(t.log).toEqual(["route 1 spk-1"]);
    t.set({ outputDeviceId: "spk-2" });
    t.player.play("mute");
    await flush();
    expect(t.log).toEqual(["route 1 spk-1", "route 1 spk-2"]);
    expect(t.played.map((p) => p.sound)).toEqual(["otherJoin", "otherLeave", "mute"]);
  });

  it("closes 5 s after the last sound ends; a sound before that keeps it open", async () => {
    const t = setup();
    t.player.play("otherJoin");
    await flush();
    // Scheduled at 0.02 s, dies out at 1.02 s: closes at 6.02 s.
    const closeAt = 20 + SOUND_S * 1000 + IDLE_CLOSE_MS;
    vi.advanceTimersByTime(closeAt - 1000);
    t.player.play("otherLeave");
    await flush();
    vi.advanceTimersByTime(1001);
    expect(t.log.filter((l) => l.startsWith("close"))).toEqual([]);
    // The second sound was scheduled at 5.04 s, dies out at 6.04 s: closes at 11.04 s.
    vi.advanceTimersByTime(11040 - Date.now() - 1);
    expect(t.log.filter((l) => l.startsWith("close"))).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(t.log.filter((l) => l.startsWith("close"))).toEqual(["close 1"]);
    // The next sound opens a new output and routes it again.
    t.player.play("mute");
    await flush();
    expect(t.opened()).toBe(2);
    expect(t.log).toEqual(["route 1 null", "close 1", "route 2 null"]);
  });

  it("preview plays otherJoin while off", async () => {
    const t = setup({ callSounds: false, callSoundsVolume: 40 });
    t.player.preview();
    t.player.preview();
    await flush();
    expect(t.played.map((p) => [p.sound, p.volume])).toEqual([
      ["otherJoin", 40],
      ["otherJoin", 40],
    ]);
  });

  it("dispose closes at once and plays nothing after", async () => {
    const t = setup();
    t.player.play("otherJoin");
    await flush();
    t.player.dispose();
    expect(t.log).toEqual(["route 1 null", "close 1"]);
    t.player.play("otherLeave");
    t.player.preview();
    await flush();
    vi.advanceTimersByTime(IDLE_CLOSE_MS * 3);
    expect(t.played.map((p) => p.sound)).toEqual(["otherJoin"]);
    expect(t.opened()).toBe(1);
    expect(t.log).toEqual(["route 1 null", "close 1"]);
  });
});
