import { describe, expect, it } from "vitest";
import { desiredSubscriptions, detach, focus, NO_WATCH, prune, unwatch, watch, type Watch } from "./watching";

const watching = (...ids: number[]): Watch => ids.reduce(watch, NO_WATCH);

describe("watching", () => {
  it("watch_follows_person_across_republish", () => {
    const w = watching(1);
    // A republish (codec switch) or stop + share again unpublishes and publishes: the state
    // is keyed by user id and pruned by presence in the call, so nothing changes.
    const after = prune(w, new Set([1]));
    expect(after.watched).toEqual([1]);
    expect(after.focused).toBe(1);
    expect(desiredSubscriptions(after, false).get(1)).toEqual({ video: true, audio: true });
  });

  it("watch_adds_in_click_order_and_focuses", () => {
    const w = watching(1, 2);
    expect(w.watched).toEqual([1, 2]);
    expect(w.focused).toBe(2);
    expect(watch(w, 1).watched).toEqual([1, 2]);
    expect(watch(w, 1).focused).toBe(1);
  });

  it("unwatch_focused_moves_focus", () => {
    const w = focus(watching(1, 2, 3), 2);
    const after = unwatch(w, 2);
    expect(after.watched).toEqual([1, 3]);
    expect(after.focused).toBe(1);
    expect(unwatch(unwatch(after, 1), 3)).toEqual(NO_WATCH);
  });

  it("unwatch_clears_detached", () => {
    const w = detach(watching(1, 2), 1);
    expect(w.detached).toBe(1);
    expect(unwatch(w, 1).detached).toBeNull();
    expect(unwatch(w, 2).detached).toBe(1);
  });

  it("focus_and_detach_need_a_watched_id", () => {
    const w = watching(1);
    expect(focus(w, 5)).toBe(w);
    expect(detach(w, 5)).toBe(w);
    expect(detach(detach(w, 1), null).detached).toBeNull();
  });

  it("prune_drops_who_left_the_call", () => {
    const w = detach(focus(watching(1, 2, 3), 2), 2);
    const after = prune(w, new Set([1, 3]));
    expect(after.watched).toEqual([1, 3]);
    expect(after.focused).toBe(1);
    expect(after.detached).toBeNull();
    expect(prune(after, new Set([1, 3]))).toBe(after);
  });

  it("hidden_keeps_detached_and_audio", () => {
    const w = detach(watching(1, 2), 2);
    const subs = desiredSubscriptions(w, true);
    expect(subs.get(1)).toEqual({ video: false, audio: true });
    expect(subs.get(2)).toEqual({ video: true, audio: true });
  });

  it("restore_resubscribes_watched_only", () => {
    const w = watching(1, 2);
    expect(desiredSubscriptions(w, true).get(1)).toEqual({ video: false, audio: true });
    const subs = desiredSubscriptions(w, false);
    expect([...subs.keys()]).toEqual([1, 2]);
    expect(subs.get(1)).toEqual({ video: true, audio: true });
    expect(subs.get(2)).toEqual({ video: true, audio: true });
    expect(subs.has(3)).toBe(false);
  });

  it("nothing_subscribed_without_watch", () => {
    expect(desiredSubscriptions(NO_WATCH, false).size).toBe(0);
    expect(desiredSubscriptions(NO_WATCH, true).size).toBe(0);
  });
});
