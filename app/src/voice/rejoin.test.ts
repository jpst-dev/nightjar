import { describe, expect, it } from "vitest";
import type { DropReason } from "./call-state";
import { dropOf, joinErrorOutcome, joinOutcome, RejoinPolicy } from "./rejoin";

const yes = () => true;

function setup() {
  const clock = { t: 0 };
  const p = new RejoinPolicy(() => clock.t);
  return { clock, p };
}

describe("RejoinPolicy", () => {
  it("only_server_restart_and_failed_reconnect_rejoin", () => {
    for (const r of ["removed", "channel-deleted", "elsewhere"] as DropReason[]) {
      const { p } = setup();
      p.dropped(7, r);
      expect(p.view.phase).toBe("off");
    }
    for (const r of ["server-restart", "reconnect-failed"] as DropReason[]) {
      const { clock, p } = setup();
      clock.t = 5000;
      p.dropped(7, r);
      expect(p.view).toEqual({ phase: "waiting", channelId: 7, reason: r, deadline: 125000, nextAt: 6000 });
    }
  });

  it("attempts_only_online_and_when_due", () => {
    const { clock, p } = setup();
    p.dropped(7, "server-restart");
    p.setOnline(false);
    clock.t = 1000;
    expect(p.tick(yes)).toBeNull();
    expect(p.wakeAt()).toBe(120000);
    p.setOnline(true);
    expect(p.wakeAt()).toBe(1000);
    expect(p.tick(yes)).toBe(7);
    expect(p.view.phase).toBe("joining");
  });

  it("coming_online_makes_the_attempt_due_at_once", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.dropped(7, "reconnect-failed");
    for (let i = 0; i < 4; i++) {
      const v = p.view;
      if (v.phase !== "waiting") throw new Error("not waiting");
      clock.t = v.nextAt;
      p.tick(yes);
      p.attemptEnded("retry");
    }
    const v = p.view;
    if (v.phase !== "waiting") throw new Error("not waiting");
    expect(v.nextAt - clock.t).toBe(15000);
    clock.t += 500;
    p.setOnline(false);
    p.setOnline(true);
    expect(p.wakeAt()).toBe(clock.t);
  });

  it("backoff_schedule", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.dropped(7, "reconnect-failed");
    const gaps: number[] = [];
    for (let i = 0; i < 5; i++) {
      const v = p.view;
      if (v.phase !== "waiting") throw new Error("not waiting");
      clock.t = v.nextAt;
      expect(p.tick(yes)).toBe(7);
      p.attemptEnded("retry");
      const w = p.view;
      if (w.phase !== "waiting") throw new Error("not waiting");
      gaps.push(w.nextAt - clock.t);
    }
    expect(gaps).toEqual([2000, 4000, 8000, 15000, 15000]);
  });

  it("gives_up_at_two_minutes", () => {
    const { clock, p } = setup();
    p.dropped(7, "server-restart");
    clock.t = 119999;
    expect(p.tick(yes)).toBeNull();
    expect(p.view.phase).toBe("waiting");
    clock.t = 120000;
    expect(p.tick(yes)).toBeNull();
    expect(p.view).toEqual({ phase: "gave-up", channelId: 7, reason: "server-restart", why: "timeout" });

    const b = setup();
    b.p.setOnline(true);
    b.p.dropped(7, "reconnect-failed");
    b.clock.t = 119000;
    expect(b.p.tick(yes)).toBe(7);
    b.clock.t = 121000;
    b.p.attemptEnded("retry");
    expect(b.p.view).toEqual({ phase: "gave-up", channelId: 7, reason: "reconnect-failed", why: "timeout" });
  });

  it("an_attempt_in_flight_at_the_deadline_may_still_join", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.dropped(7, "server-restart");
    clock.t = 119000;
    expect(p.tick(yes)).toBe(7);
    clock.t = 125000;
    p.attemptEnded("joined");
    expect(p.view).toEqual({ phase: "off" });
  });

  it("a_room_that_is_gone_ends_it", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.dropped(7, "server-restart");
    clock.t = 1000;
    expect(p.tick(() => false)).toBeNull();
    expect(p.view).toEqual({ phase: "gave-up", channelId: 7, reason: "server-restart", why: "channel-gone" });
  });

  it("refused_and_superseded_end_it", () => {
    for (const o of ["refused", "superseded"] as const) {
      const { clock, p } = setup();
      p.setOnline(true);
      p.dropped(7, "server-restart");
      clock.t = 1000;
      p.tick(yes);
      expect(p.view.phase).toBe("joining");
      p.attemptEnded(o);
      expect(p.view).toEqual({ phase: "off" });
    }
  });

  it("cancel_ends_every_phase", () => {
    const a = setup();
    a.p.dropped(7, "server-restart");
    a.p.cancel();
    expect(a.p.view).toEqual({ phase: "off" });

    const b = setup();
    b.p.setOnline(true);
    b.p.dropped(7, "server-restart");
    b.clock.t = 1000;
    b.p.tick(yes);
    b.p.cancel();
    expect(b.p.view).toEqual({ phase: "off" });

    const c = setup();
    c.p.dropped(7, "server-restart");
    c.clock.t = 120000;
    c.p.tick(yes);
    expect(c.p.view.phase).toBe("gave-up");
    c.p.cancel();
    expect(c.p.view).toEqual({ phase: "off" });
  });

  it("a_late_attempt_result_after_cancel_is_ignored", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.dropped(7, "server-restart");
    clock.t = 1000;
    p.tick(yes);
    p.cancel();
    p.attemptEnded("retry");
    expect(p.view).toEqual({ phase: "off" });
  });

  it("a_drop_soon_after_a_rejoin_keeps_the_first_deadline", () => {
    for (const [second, deadline] of [
      [32999, 120000],
      [33000, 153000],
    ] as const) {
      const { clock, p } = setup();
      p.setOnline(true);
      p.dropped(7, "server-restart");
      clock.t = 1000;
      expect(p.tick(yes)).toBe(7);
      clock.t = 3000;
      p.attemptEnded("joined");
      clock.t = second;
      p.dropped(7, "server-restart");
      const v = p.view;
      if (v.phase !== "waiting") throw new Error("not waiting");
      expect(v.deadline).toBe(deadline);
    }
  });

  it("a_drop_after_a_sleep_gap_does_not_rejoin", () => {
    const a = setup();
    a.p.alive();
    a.clock.t = 90001;
    a.p.dropped(7, "reconnect-failed");
    expect(a.p.view).toEqual({ phase: "off" });

    const b = setup();
    b.p.alive();
    b.clock.t = 90000;
    b.p.dropped(7, "reconnect-failed");
    expect(b.p.view.phase).toBe("waiting");

    const c = setup();
    c.clock.t = 500000;
    c.p.dropped(7, "reconnect-failed");
    expect(c.p.view.phase).toBe("waiting");
  });

  it("a_drop_while_joining_is_a_failed_attempt", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.dropped(7, "server-restart");
    clock.t = 1000;
    p.tick(yes);
    clock.t = 2000;
    p.dropped(7, "reconnect-failed");
    const v = p.view;
    if (v.phase !== "waiting") throw new Error("not waiting");
    expect(v.deadline).toBe(120000);
    expect(v.nextAt).toBe(4000);
  });

  it("notifies_subscribers_on_change", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    let n = 0;
    const off = p.subscribe(() => n++);
    p.dropped(7, "server-restart");
    expect(n).toBe(1);
    clock.t = 500;
    p.tick(yes);
    expect(n).toBe(1);
    clock.t = 1000;
    p.tick(yes);
    expect(n).toBe(2);
    p.cancel();
    expect(n).toBe(3);
    p.cancel();
    expect(n).toBe(3);
    off();
    p.dropped(7, "server-restart");
    expect(n).toBe(3);
  });

  it("a_flip_of_the_connection_while_waiting_gives_a_new_view", () => {
    const { p } = setup();
    p.dropped(7, "server-restart");
    let n = 0;
    p.subscribe(() => n++);
    const before = p.view;
    p.setOnline(true);
    expect(n).toBe(1);
    expect(p.view).not.toBe(before);
    p.setOnline(true);
    expect(n).toBe(1);
  });
});

describe("dropOf", () => {
  it("drop_of_a_connected_call_only", () => {
    const end = { status: "idle", channelId: null, lastDrop: "server-restart" } as const;
    expect(dropOf({ status: "connected", channelId: 7, lastDrop: null }, end)).toEqual({
      channelId: 7,
      reason: "server-restart",
    });
    expect(dropOf({ status: "reconnecting", channelId: 7, lastDrop: null }, end)).toEqual({
      channelId: 7,
      reason: "server-restart",
    });
    expect(dropOf({ status: "connecting", channelId: 7, lastDrop: null }, end)).toBeNull();
    expect(
      dropOf({ status: "connected", channelId: 7, lastDrop: null }, { status: "idle", channelId: null, lastDrop: null }),
    ).toBeNull();
  });
});

describe("joinOutcome", () => {
  it("join_outcome_of_a_dropped_attempt", () => {
    expect(joinOutcome({ status: "connected", channelId: 7, lastDrop: null }, 7)).toBe("joined");
    expect(joinOutcome({ status: "idle", channelId: null, lastDrop: "reconnect-failed" }, 7)).toBe("retry");
    expect(joinOutcome({ status: "idle", channelId: null, lastDrop: "elsewhere" }, 7)).toBe("refused");
    expect(joinOutcome({ status: "connecting", channelId: 9, lastDrop: null }, 7)).toBe("superseded");
  });

  it("join_error_outcome", () => {
    expect(joinErrorOutcome({ kind: "unreachable" })).toBe("retry");
    expect(joinErrorOutcome({ kind: "api", status: 503, code: "x" })).toBe("retry");
    expect(joinErrorOutcome({ kind: "api", status: 429, code: "x" })).toBe("retry");
    expect(joinErrorOutcome({ kind: "api", status: 403, code: "x" })).toBe("refused");
    expect(joinErrorOutcome({ kind: "unauthorized" })).toBe("refused");
    expect(joinErrorOutcome(new Error("could not establish signal connection"))).toBe("retry");
  });
});

describe("RejoinPolicy review fixes", () => {
  it("a_wake_after_a_sleep_gap_refuses_the_next_drop", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.alive();
    // The overdue interval runs first on wake, then LiveKit reports the drop seconds later.
    clock.t = 90001;
    p.alive();
    clock.t = 95000;
    p.dropped(7, "reconnect-failed");
    expect(p.view).toEqual({ phase: "off" });
  });

  it("the_sleep_mark_expires_and_a_new_call_starts_clean", () => {
    const a = setup();
    a.p.alive();
    a.clock.t = 90001;
    a.p.alive();
    // Still in the call two minutes later (alive every 10 s): the mark has expired.
    for (a.clock.t = 100001; a.clock.t <= 220001; a.clock.t += 10000) a.p.alive();
    a.p.dropped(7, "reconnect-failed");
    expect(a.p.view.phase).toBe("waiting");

    // Out of a call for an hour, then a new call: its first "alive" is not a sleep.
    const b = setup();
    b.p.alive();
    b.p.rest();
    b.clock.t = 3600000;
    b.p.alive();
    b.clock.t = 3605000;
    b.p.dropped(7, "reconnect-failed");
    expect(b.p.view.phase).toBe("waiting");
  });

  it("a_late_result_of_an_older_attempt_is_ignored", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.dropped(7, "server-restart");
    clock.t = 1000;
    p.tick(yes);
    const first = p.attempt;
    p.cancel();
    expect(p.attemptEnded("refused", first)).toBe(false);
    p.dropped(7, "server-restart");
    clock.t = 2000;
    p.tick(yes);
    expect(p.attemptEnded("refused", first)).toBe(false);
    expect(p.view.phase).toBe("joining");
    expect(p.attemptEnded("retry", p.attempt)).toBe(true);
    expect(p.view.phase).toBe("waiting");
  });

  it("cancel_forgets_the_flapping_chain", () => {
    const { clock, p } = setup();
    p.setOnline(true);
    p.dropped(7, "server-restart");
    clock.t = 1000;
    p.tick(yes);
    clock.t = 3000;
    p.attemptEnded("joined", p.attempt);
    p.cancel();
    clock.t = 10000;
    p.dropped(7, "server-restart");
    const v = p.view;
    if (v.phase !== "waiting") throw new Error("not waiting");
    expect(v.deadline).toBe(130000);
  });
});
