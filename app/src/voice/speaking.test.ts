import { describe, expect, it } from "vitest";
import { SpeakingDetector } from "./speaking";

const RATE = 48000;
const BLOCK = 480; // 10 ms at 48 kHz

/** A constant signal at `db` dBFS RMS, `ms` long, fed in `chunk`-sample pieces; returns every result. */
function feed(det: SpeakingDetector, db: number, ms: number, chunk = BLOCK): (boolean | null)[] {
  const amp = Math.pow(10, db / 20);
  const n = Math.round((RATE * ms) / 1000);
  const out: (boolean | null)[] = [];
  for (let i = 0; i < n; i += chunk) out.push(det.process(new Float32Array(Math.min(chunk, n - i)).fill(amp)));
  return out;
}

const changes = (r: (boolean | null)[]) => r.filter((x) => x !== null);

describe("SpeakingDetector", () => {
  it("turns_on_at_the_first_block_at_or_above_minus_45_dbfs", () => {
    const det = new SpeakingDetector(RATE);
    expect(changes(feed(det, -60, 1000))).toEqual([]);
    expect(changes(feed(det, -45.1, 200))).toEqual([]);
    // The first loud block reports it, at its end.
    expect(feed(det, -44.9, 10)).toEqual([true]);
    expect(det.speaking).toBe(true);
  });

  it("reports_on_in_the_worklet_quantum_that_completes_the_block", () => {
    const det = new SpeakingDetector(RATE);
    feed(det, -60, 100);
    // 128-sample quanta: the 4th (samples 384..511) completes the first 480-sample block.
    expect(feed(det, -20, 20, 128).slice(0, 5)).toEqual([null, null, null, true, null]);
  });

  it("stays_on_through_pauses_shorter_than_500_ms", () => {
    const det = new SpeakingDetector(RATE);
    feed(det, -20, 300);
    expect(changes(feed(det, -70, 490))).toEqual([]);
    expect(changes(feed(det, -20, 100))).toEqual([]);
    expect(changes(feed(det, -70, 490))).toEqual([]);
    expect(det.speaking).toBe(true);
  });

  it("turns_off_500_ms_after_the_last_block_above_the_threshold", () => {
    const det = new SpeakingDetector(RATE);
    feed(det, -20, 300);
    const quiet = feed(det, -70, 600);
    // Block 50 of silence (ending 500 ms after the last loud block) turns it off.
    expect(quiet.indexOf(false)).toBe(49);
    expect(changes(quiet)).toEqual([false]);
    expect(det.speaking).toBe(false);
  });

  it("reports_nothing_while_nothing_changes", () => {
    const det = new SpeakingDetector(RATE);
    expect(changes(feed(det, -100, 2000, 128))).toEqual([]);
    expect(changes(feed(det, -20, 2000, 128))).toEqual([true]);
    expect(changes(feed(det, -20, 2000, 128))).toEqual([]);
  });

  it("reset_turns_it_off_without_a_report_so_the_next_speech_reports_on", () => {
    const det = new SpeakingDetector(RATE);
    feed(det, -20, 100);
    det.reset();
    expect(det.speaking).toBe(false);
    expect(feed(det, -20, 10)).toEqual([true]);
  });

  it("digital_silence_and_nan_count_as_quiet", () => {
    const det = new SpeakingDetector(RATE);
    feed(det, -20, 100);
    const zeros = det.process(new Float32Array(BLOCK * 25));
    const nans = det.process(new Float32Array(BLOCK * 25).fill(NaN));
    expect([zeros, nans]).toEqual([null, false]);
  });
});
