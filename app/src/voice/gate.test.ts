import { describe, expect, it } from "vitest";
import { NoiseGate, rmsDb } from "./gate";

const WINDOW_MS = 10;

/** Drives the gate with 10 ms windows at a constant level; returns the gains. */
function run(gate: NoiseGate, levelDb: number, ms: number): number[] {
  const gains: number[] = [];
  for (let t = 0; t < ms; t += WINDOW_MS) gains.push(gate.step(levelDb, WINDOW_MS));
  return gains;
}

describe("NoiseGate", () => {
  it("opens_on_speech_and_holds_250ms", () => {
    const gate = new NoiseGate({ kind: "auto" });
    run(gate, -60, 1000);
    // Opening needs 3 consecutive windows (30 ms): the 3rd is the first with gain 1.
    expect(gate.step(-20, WINDOW_MS)).toBe(0);
    expect(gate.step(-20, WINDOW_MS)).toBe(0);
    expect(gate.step(-20, WINDOW_MS)).toBe(1);
    const gains = run(gate, -70, 600);
    // 250 ms of hold: 25 windows at gain 1.
    for (let i = 0; i < 25; i++) expect(gains[i]).toBe(1);
    // Release takes 80 ms: window 26 starts it, the gain is still above 0 at gains[31]
    // (70 ms in) and reaches 0 at gains[32] (80 ms in).
    expect(gains[25]).toBeLessThan(1);
    expect(gains[31]).toBeGreaterThan(0);
    expect(gains[32]).toBe(0);
    expect(gains[33]).toBe(0);
    expect(gate.isOpen).toBe(false);
  });

  it("hysteresis_keeps_open_between_thresholds", () => {
    const gate = new NoiseGate({ kind: "manual", thresholdDb: -40 });
    expect(run(gate, -41, 100).every((g) => g === 0)).toBe(true);
    expect(run(gate, -39, 30)).toEqual([0, 0, 1]);
    // Between close (-44) and open (-40) thresholds: stays open forever.
    expect(run(gate, -42, 2000).every((g) => g === 1)).toBe(true);
    expect(gate.isOpen).toBe(true);
    // Below the close threshold: closes after hold + release.
    const gains = run(gate, -46, 600);
    expect(gains[gains.length - 1]).toBe(0);
    expect(gate.isOpen).toBe(false);
  });

  it("auto_floor_adapts_to_steady_noise", () => {
    const gate = new NoiseGate({ kind: "auto" });
    const gains = run(gate, -45, 5000);
    // gain 0 from 1 s on through 5 s
    for (let i = 100; i < gains.length; i++) expect(gains[i]).toBe(0);
    expect(gate.thresholdDb).toBeGreaterThanOrEqual(-34);
    expect(run(gate, -20, 30)).toEqual([0, 0, 1]);
  });

  it("speech_with_pauses_keeps_floor_low", () => {
    const gate = new NoiseGate({ kind: "auto" });
    run(gate, -60, 1000);
    const gains: number[] = [];
    for (let t = 0; t < 30000; t += 450) {
      gains.push(...run(gate, -20, 300));
      gains.push(...run(gate, -58, 150));
    }
    expect(gate.floorDb).toBeLessThanOrEqual(-56);
    // gain 1 from the 3rd speech window to the end
    expect(gains[0]).toBe(0);
    expect(gains[1]).toBe(0);
    for (let i = 2; i < gains.length; i++) expect(gains[i]).toBe(1);
  });

  it("loud_steady_noise_eventually_closes", () => {
    const gate = new NoiseGate({ kind: "auto" });
    run(gate, -60, 2000);
    const gains = run(gate, -32, 15000 - 2000);
    // Opens on the 3rd window: floor is still -60 (threshold -48).
    expect(gains[0]).toBe(0);
    expect(gains[1]).toBe(0);
    expect(gains[2]).toBe(1);
    const noiseMs = (i: number) => (i + 1) * WINDOW_MS;
    const firstZero = gains.findIndex((g, i) => i > 2 && g === 0);
    expect(firstZero).toBeGreaterThan(0);
    expect(noiseMs(firstZero)).toBeLessThanOrEqual(9000);
    for (let i = firstZero; i < gains.length; i++) expect(gains[i]).toBe(0);
    expect(run(gate, -15, 30)).toEqual([0, 0, 1]);
  });

  it("manual_threshold_respected_and_clamped", () => {
    const gate = new NoiseGate({ kind: "manual", thresholdDb: -40 });
    expect(gate.thresholdDb).toBe(-40);
    expect(gate.step(-41, WINDOW_MS)).toBe(0);
    // 30 ms persistence also holds in manual mode
    expect(gate.step(-39, WINDOW_MS)).toBe(0);
    expect(gate.step(-39, WINDOW_MS)).toBe(0);
    expect(gate.step(-39, WINDOW_MS)).toBe(1);
    gate.setMode({ kind: "manual", thresholdDb: -100 });
    expect(gate.thresholdDb).toBe(-80);
    gate.setMode({ kind: "manual", thresholdDb: 0 });
    expect(gate.thresholdDb).toBe(-10);
    // floor is still tracked in manual mode
    const g2 = new NoiseGate({ kind: "manual", thresholdDb: -40 });
    run(g2, -55, 200);
    expect(g2.floorDb).toBeCloseTo(-55, 5);
  });

  it("keyboard_click_does_not_open", () => {
    const gate = new NoiseGate({ kind: "auto" });
    run(gate, -97, 10000); // clean silence drives the floor down; threshold sits at the -55 bound
    expect(gate.thresholdDb).toBe(-55);
    const gains = [...run(gate, -46, 20), ...run(gate, -97, 1000)];
    expect(gains.every((g) => g === 0)).toBe(true);
    // a window below the threshold resets the count
    const split = [...run(gate, -46, 20), ...run(gate, -97, 10), ...run(gate, -46, 20)];
    expect(split.every((g) => g === 0)).toBe(true);
  });

  it("sustained_30ms_opens", () => {
    const gate = new NoiseGate({ kind: "manual", thresholdDb: -55 });
    run(gate, -97, 1000);
    expect(run(gate, -46, 30)).toEqual([0, 0, 1]);
  });

  it("lower_bound_minus_55", () => {
    const gate = new NoiseGate({ kind: "auto" });
    run(gate, -97, 10000);
    expect(gate.thresholdDb).toBe(-55);
  });

  it("release_needs_3_windows_to_reopen", () => {
    const gate = new NoiseGate({ kind: "manual", thresholdDb: -40 });
    run(gate, -39, 30);
    const gains = run(gate, -50, 260); // 250 ms hold, then release begins
    expect(gains[24]).toBe(1);
    const mid = gains[25];
    expect(mid).toBeLessThan(1);
    const a = gate.step(-39, WINDOW_MS);
    const b = gate.step(-39, WINDOW_MS);
    expect(a).toBeLessThan(mid);
    expect(b).toBeLessThan(a);
    expect(gate.step(-39, WINDOW_MS)).toBe(1);
  });

  it("set_mode_resets_persistence", () => {
    const gate = new NoiseGate({ kind: "manual", thresholdDb: -40 });
    expect(run(gate, -39, 20)).toEqual([0, 0]);
    gate.setMode({ kind: "manual", thresholdDb: -40 });
    expect(gate.step(-39, WINDOW_MS)).toBe(0);
  });

  it("set_mode_keeps_floor_history", () => {
    const gate = new NoiseGate({ kind: "auto" });
    run(gate, -45, 5000);
    expect(gate.floorDb).toBeCloseTo(-45, 5);
    gate.setMode({ kind: "manual", thresholdDb: -40 });
    expect(gate.floorDb).toBeCloseTo(-45, 5);
    // Back to auto: the threshold comes from the history that was kept (-45 + 12), not the initial floor.
    gate.setMode({ kind: "auto" });
    expect(gate.floorDb).toBeCloseTo(-45, 5);
    expect(gate.thresholdDb).toBeCloseTo(-33, 5);
  });

  it("rms_db_values", () => {
    expect(rmsDb(new Float32Array(128))).toBe(-100);
    expect(rmsDb(new Float32Array(0))).toBe(-100);
    const sine = new Float32Array(4800);
    for (let i = 0; i < sine.length; i++) sine[i] = Math.sin((2 * Math.PI * 480 * i) / 48000);
    expect(rmsDb(sine)).toBeCloseTo(-3.01, 1);
  });

  // --- push-to-talk ---------------------------------------------------------------------

  it("talk false outputs silence even above threshold", () => {
    const gate = new NoiseGate({ kind: "auto" });
    run(gate, -60, 1000);
    gate.setTalk(false);
    expect(run(gate, -20, 2000).every((g) => g === 0)).toBe(true);
    expect(gate.isOpen).toBe(false);
    // The floor is still tracked while closed.
    expect(gate.floorDb).toBeCloseTo(-60, 5);
  });

  it("talk false while open closes with the release ramp", () => {
    const gate = new NoiseGate({ kind: "manual", thresholdDb: -40 });
    expect(run(gate, -20, 30)).toEqual([0, 0, 1]);
    gate.setTalk(false);
    // No hold: the 80 ms release starts at once, even with speech going on.
    const gains = run(gate, -20, 100);
    expect(gains[0]).toBeLessThan(1);
    expect(gains[0]).toBeGreaterThan(0);
    expect(gains[6]).toBeGreaterThan(0);
    expect(gains[7]).toBe(0);
    expect(gains.slice(7).every((g) => g === 0)).toBe(true);
    expect(gate.isOpen).toBe(false);
  });

  it("talk true behaves like null", () => {
    const plain = new NoiseGate({ kind: "auto" });
    const talking = new NoiseGate({ kind: "auto" });
    talking.setTalk(true);
    const drive = (g: NoiseGate) => [
      ...run(g, -60, 1000),
      ...run(g, -20, 300),
      ...run(g, -60, 600),
      ...run(g, -20, 20),
      ...run(g, -60, 100),
    ];
    expect(drive(talking)).toEqual(drive(plain));
    // Back to null from true changes nothing either.
    talking.setTalk(null);
    plain.setTalk(null);
    expect(run(talking, -20, 50)).toEqual(run(plain, -20, 50));
  });

  it("talk false → true opens without the 30 ms open delay", () => {
    const gate = new NoiseGate({ kind: "auto" });
    run(gate, -60, 1000);
    gate.setTalk(false);
    expect(run(gate, -20, 100).every((g) => g === 0)).toBe(true);
    gate.setTalk(true);
    // The press opens at once: no 3-window persistence.
    expect(gate.step(-20, WINDOW_MS)).toBe(1);
    expect(gate.isOpen).toBe(true);
    // Then the normal gate decides: silence closes after hold + release.
    const gains = run(gate, -70, 600);
    expect(gains[0]).toBe(1);
    expect(gains.at(-1)).toBe(0);
    expect(gate.isOpen).toBe(false);
  });

  it("nan_level_counts_as_silence", () => {
    const gate = new NoiseGate({ kind: "auto" });
    const gains = run(gate, Number.NaN, 2000);
    expect(gains.every((g) => g === 0)).toBe(true);
    expect(Number.isNaN(gate.floorDb)).toBe(false);
    expect(gate.floorDb).toBe(-100);
    expect(Number.isNaN(gate.thresholdDb)).toBe(false);
    expect(gate.isOpen).toBe(false);
    // and speech afterwards still opens it
    expect(run(gate, -20, 40).at(-1)).toBe(1);
  });
});
