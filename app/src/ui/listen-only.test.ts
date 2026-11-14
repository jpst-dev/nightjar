import { afterEach, describe, expect, it, vi } from "vitest";
import { copy } from "../copy";
import type { Audio } from "../voice/call-state";
import { AUTO_RETRY_MS } from "../voice/mic-problem";
import {
  applyNotice,
  autoRetryActive,
  autoRetryDone,
  clickRetryDone,
  clickRetryStart,
  createDeviceRetry,
  createRetrySound,
  finishClickRetry,
  micClickAction,
} from "./listen-only";

const open: Audio = { micMuted: false, deafened: false, mutedBeforeDeafen: false };
const muted: Audio = { micMuted: true, deafened: false, mutedBeforeDeafen: false };
const deaf: Audio = { micMuted: true, deafened: true, mutedBeforeDeafen: false };
const none = { mic: false, receive: false };
const serverMuted = { mic: true, receive: false };

afterEach(() => {
  vi.useRealTimers();
});

describe("micClickAction", () => {
  it("a_server_lock_wins_then_the_toggle_then_the_retry", () => {
    expect(micClickAction({ locked: true, problem: "missing", status: "connected" })).toBe("none");
    expect(micClickAction({ locked: false, problem: null, status: "connected" })).toBe("toggle");
    expect(micClickAction({ locked: false, problem: null, status: "idle" })).toBe("toggle");
    expect(micClickAction({ locked: false, problem: "missing", status: "connected" })).toBe("retry");
  });

  it("a_click_outside_a_connected_call_with_a_problem_does_nothing", () => {
    expect(micClickAction({ locked: false, problem: "failed", status: "reconnecting" })).toBe("none");
    expect(micClickAction({ locked: false, problem: "failed", status: "connecting" })).toBe("none");
  });
});

describe("click retry", () => {
  it("starts_with_the_mic_on_but_never_undeafens", () => {
    expect(clickRetryStart(muted, none)).toEqual({ next: open, muted: false });
    const d = clickRetryStart(deaf, none);
    expect(d.next).toBe(deaf);
    expect(d.muted).toBe(true);
  });

  it("a_failure_reverts_my_state_and_says_the_new_cause", () => {
    const { next } = clickRetryStart(muted, none);
    const r = clickRetryDone({ ok: false, prev: muted, next, current: next, problem: "blocked", block: none });
    expect(r.audio).toBe(muted);
    expect(r.notice).toEqual({ kind: "set", text: copy.stage.listenOnly.blocked });
  });

  it("a_failure_after_my_state_moved_on_keeps_it", () => {
    const { next } = clickRetryStart(muted, none);
    const r = clickRetryDone({ ok: false, prev: muted, next, current: deaf, problem: "missing", block: none });
    expect(r.audio).toBeNull();
  });

  it("a_failure_with_no_problem_left_keeps_the_notice", () => {
    // A leave or a switch ended the retry: the new call decides what to say.
    const { next } = clickRetryStart(muted, none);
    const r = clickRetryDone({ ok: false, prev: muted, next, current: next, problem: null, block: none });
    expect(r.notice).toEqual({ kind: "keep" });
  });

  it("a_success_with_an_open_mic_clears_only_the_listen_only_notice", () => {
    const r = clickRetryDone({ ok: true, prev: muted, next: open, current: open, problem: null, block: none });
    expect(r).toEqual({ audio: null, notice: { kind: "clearListenOnly" }, open: true });
    expect(applyNotice(copy.stage.listenOnly.missing, r.notice)).toBeNull();
    expect(applyNotice(copy.stage.listenOnly.lost, r.notice)).toBeNull();
    expect(applyNotice(copy.voiceSettings.deviceGone, r.notice)).toBe(copy.voiceSettings.deviceGone);
  });

  it("a_success_that_ends_muted_says_so", () => {
    const r = clickRetryDone({ ok: true, prev: deaf, next: deaf, current: deaf, problem: null, block: none });
    expect(r.open).toBe(false);
    expect(r.notice).toEqual({ kind: "set", text: copy.stage.listenOnly.backMuted });
    const s = clickRetryDone({ ok: true, prev: open, next: open, current: open, problem: null, block: serverMuted });
    expect(s.open).toBe(false);
  });
});

describe("automatic retry", () => {
  it("runs_only_in_a_connected_call_and_never_for_blocked", () => {
    expect(autoRetryActive("connected", "missing")).toBe(true);
    expect(autoRetryActive("connected", "failed")).toBe(true);
    expect(autoRetryActive("connected", "blocked")).toBe(false);
    expect(autoRetryActive("connected", null)).toBe(false);
    expect(autoRetryActive("reconnecting", "missing")).toBe(false);
    expect(autoRetryActive("idle", "missing")).toBe(false);
  });

  it("success_keeps_my_choice_and_says_where_the_mic_is", () => {
    expect(autoRetryDone(true, open, none)).toEqual({ notice: { kind: "set", text: copy.stage.listenOnly.back }, open: true });
    expect(autoRetryDone(true, muted, none)).toEqual({
      notice: { kind: "set", text: copy.stage.listenOnly.backMuted },
      open: false,
    });
    // A failed automatic retry stays quiet.
    expect(autoRetryDone(false, open, none)).toEqual({ notice: { kind: "keep" }, open: false });
  });

  it("retries_once_one_second_after_the_last_device_change", () => {
    vi.useFakeTimers();
    const retry = vi.fn();
    const d = createDeviceRetry(retry);
    d.event();
    vi.advanceTimersByTime(AUTO_RETRY_MS - 100);
    d.event();
    vi.advanceTimersByTime(AUTO_RETRY_MS - 1);
    expect(retry).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(retry).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5 * AUTO_RETRY_MS);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("dispose_cancels_a_pending_retry", () => {
    vi.useFakeTimers();
    const retry = vi.fn();
    const d = createDeviceRetry(retry);
    d.event();
    d.dispose();
    vi.advanceTimersByTime(5 * AUTO_RETRY_MS);
    expect(retry).not.toHaveBeenCalled();
  });
});

describe("createRetrySound", () => {
  it("plays_unmute_once_per_retry_and_only_with_an_open_mic", () => {
    const play = vi.fn();
    const sound = createRetrySound(play);
    const a = Promise.resolve(true);
    const b = Promise.resolve(true);
    sound(a, false);
    expect(play).not.toHaveBeenCalled();
    sound(a, true);
    sound(a, true); // a click and a device change sharing one retry
    expect(play).toHaveBeenCalledTimes(1);
    sound(b, true);
    expect(play).toHaveBeenCalledTimes(2);
  });
});

describe("finishClickRetry", () => {
  function io() {
    const log: string[] = [];
    return {
      log,
      setAudio: vi.fn((a: Audio) => void log.push(`set ${a.micMuted}`)),
      pushAudio: vi.fn((a: Audio) => void log.push(`push ${a.micMuted}`)),
      setNotice: vi.fn(),
      sound: vi.fn(),
    };
  }

  it("a_failed_retry_pushes_the_reverted_audio_to_the_call", () => {
    // A switch or move may have adopted the Mic with the retry's open mute: the revert must reach the Call.
    const x = io();
    const run = Promise.resolve(false);
    const { next } = clickRetryStart(muted, none);
    finishClickRetry({ ok: false, run, prev: muted, next, current: next, problem: "missing", block: none }, x);
    expect(x.log).toEqual(["set true", "push true"]);
    expect(x.pushAudio).toHaveBeenCalledWith(muted);
    expect(x.setNotice).toHaveBeenCalledWith({ kind: "set", text: copy.stage.listenOnly.missing });
    expect(x.sound).toHaveBeenCalledWith(run, false);
  });

  it("a_failed_retry_after_my_state_moved_on_pushes_nothing", () => {
    const x = io();
    const { next } = clickRetryStart(muted, none);
    finishClickRetry({ ok: false, run: Promise.resolve(false), prev: muted, next, current: deaf, problem: "missing", block: none }, x);
    expect(x.setAudio).not.toHaveBeenCalled();
    expect(x.pushAudio).not.toHaveBeenCalled();
  });

  it("a_successful_retry_keeps_my_state_and_plays_for_an_open_mic", () => {
    const x = io();
    const run = Promise.resolve(true);
    finishClickRetry({ ok: true, run, prev: muted, next: open, current: open, problem: null, block: none }, x);
    expect(x.setAudio).not.toHaveBeenCalled();
    expect(x.pushAudio).not.toHaveBeenCalled();
    expect(x.sound).toHaveBeenCalledWith(run, true);
    expect(x.setNotice).toHaveBeenCalledWith({ kind: "clearListenOnly" });
  });
});
