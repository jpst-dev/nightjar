import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "../settings/settings";
import {
  adoptReturned,
  chosenOf,
  createInputReturn,
  findChosen,
  normalizeLabel,
  RETURN_DELAY_MS,
  returnApplies,
  returnedSettings,
  returnTarget,
  swapOutcome,
  type Chosen,
  type InputDevice,
} from "./mic-return";

const mic = (deviceId: string, label: string): InputDevice => ({ kind: "audioinput", deviceId, label });
const headset = mic("hs-1", "Microfone (HyperX Cloud II) (0951:16a4)");
const builtIn = mic("bi-1", "Microfone (Realtek(R) Audio)");
const pseudo = [
  mic("default", "Padrão - Microfone (Realtek(R) Audio)"),
  mic("communications", "Comunicação - Microfone (Realtek(R) Audio)"),
];
/** Label match on, nothing was listed when the choice went missing. */
const NONE: ReadonlySet<string> = new Set();

describe("normalizeLabel", () => {
  it("drops_the_windows_instance_prefix_and_trims", () => {
    expect(normalizeLabel("  Microfone (2- HyperX Cloud II) (0951:16a4) ")).toBe("Microfone (HyperX Cloud II) (0951:16a4)");
    expect(normalizeLabel("Microfone (HyperX Cloud II)")).toBe("Microfone (HyperX Cloud II)");
  });
});

describe("findChosen", () => {
  it("the_same_id_wins", () => {
    expect(findChosen([builtIn, headset], { deviceId: "hs-1", label: "something else" }, null)).toBe("hs-1");
  });

  it("a_new_id_with_the_same_label_is_the_same_device", () => {
    const replugged = mic("hs-2", "Microfone (2- HyperX Cloud II) (0951:16a4)");
    expect(findChosen([...pseudo, builtIn, replugged], { deviceId: "hs-1", label: headset.label }, NONE)).toBe("hs-2");
  });

  it("two_devices_with_the_label_are_ambiguous", () => {
    const a = mic("hs-2", headset.label);
    const b = mic("hs-3", headset.label);
    expect(findChosen([a, b], { deviceId: "hs-1", label: headset.label }, NONE)).toBeNull();
  });

  it("no_label_matches_by_id_only", () => {
    expect(findChosen([mic("hs-2", "")], { deviceId: "hs-1", label: null }, NONE)).toBeNull();
    expect(findChosen([mic("hs-2", "")], { deviceId: "hs-1", label: "" }, NONE)).toBeNull();
  });

  it("without_a_snapshot_of_what_was_listed_there_is_no_label_match", () => {
    expect(findChosen([mic("hs-2", headset.label)], { deviceId: "hs-1", label: headset.label }, null)).toBeNull();
  });

  it("a_second_mic_of_the_same_model_listed_when_the_choice_went_missing_is_never_adopted", () => {
    const other = mic("hs-9", headset.label); // the same model, plugged all along
    const known = new Set(["bi-1", "hs-9"]);
    const chosen = { deviceId: "hs-1", label: headset.label };
    expect(findChosen([builtIn, other], chosen, known)).toBeNull();
    // The chosen one plugged back under a new id: the only new id with the label.
    expect(findChosen([builtIn, other, mic("hs-2", headset.label)], chosen, known)).toBe("hs-2");
  });

  it("pseudo_devices_outputs_and_empty_ids_never_match_by_label", () => {
    const label = "Microfone (Realtek(R) Audio)";
    expect(findChosen(pseudo, { deviceId: "x", label: "Padrão - " + label }, NONE)).toBeNull();
    expect(findChosen(pseudo, { deviceId: "x", label: "Comunicação - " + label }, NONE)).toBeNull();
    expect(findChosen([{ kind: "audiooutput", deviceId: "hs-1", label: "x" }], { deviceId: "hs-1", label: null }, NONE)).toBeNull();
    expect(findChosen([mic("", label)], { deviceId: "x", label }, NONE)).toBeNull();
  });

  it("a_chosen_communications_entry_still_matches_by_id", () => {
    expect(findChosen(pseudo, { deviceId: "communications", label: null }, null)).toBe("communications");
  });
});

describe("returnTarget", () => {
  const chosen: Chosen = { deviceId: "hs-1", label: headset.label };

  it("on_the_default_with_the_choice_listed_goes_back", () => {
    expect(returnTarget({ chosen, attachedId: null, devices: [builtIn, headset], known: null })).toBe("hs-1");
  });

  it("nothing_for_padrao_do_sistema_already_on_it_or_not_listed", () => {
    expect(returnTarget({ chosen: null, attachedId: null, devices: [headset], known: NONE })).toBeNull();
    expect(returnTarget({ chosen, attachedId: "hs-1", devices: [headset], known: NONE })).toBeNull();
    expect(returnTarget({ chosen, attachedId: null, devices: [builtIn], known: NONE })).toBeNull();
  });
});

describe("returnedSettings", () => {
  const s = { ...defaultSettings, inputDeviceId: "hs-1", inputDeviceLabel: "HS" };

  it("a_new_id_replaces_the_old_one_and_keeps_the_label", () => {
    expect(returnedSettings(s, "hs-1", "hs-2")).toEqual({ ...s, inputDeviceId: "hs-2" });
  });

  it("the_same_id_or_a_choice_changed_meanwhile_saves_nothing", () => {
    expect(returnedSettings(s, "hs-1", "hs-1")).toBeNull();
    expect(returnedSettings({ ...s, inputDeviceId: "other" }, "hs-1", "hs-2")).toBeNull();
  });
});

describe("chosenOf", () => {
  it("the_saved_label_wins_then_the_learned_one_for_the_same_id", () => {
    expect(chosenOf("hs-1", "Saved", { id: "hs-1", label: "Learned" })).toEqual({ deviceId: "hs-1", label: "Saved" });
    expect(chosenOf("hs-1", null, { id: "hs-1", label: "Learned" })).toEqual({ deviceId: "hs-1", label: "Learned" });
    expect(chosenOf("hs-1", "", { id: "hs-1", label: "Learned" })).toEqual({ deviceId: "hs-1", label: "Learned" });
  });

  it("a_label_learned_for_another_id_is_not_used_and_no_choice_is_null", () => {
    expect(chosenOf("hs-1", null, { id: "bi-1", label: "Learned" })).toEqual({ deviceId: "hs-1", label: null });
    expect(chosenOf(null, "Saved", null)).toBeNull();
  });
});

describe("swapOutcome", () => {
  const off = { was: "hs-1", choiceBefore: "hs-1", choiceAfter: "hs-1", attached: null, hasCapture: true } as const;

  it("a_fallback_that_moved_off_a_device_is_lost", () => {
    expect(swapOutcome({ ...off, result: "fallback" })).toBe("lost");
  });

  it("a_fallback_already_on_the_default_or_with_no_capture_left_says_nothing", () => {
    expect(swapOutcome({ ...off, result: "fallback", was: null })).toBe("none");
    expect(swapOutcome({ ...off, result: "fallback", hasCapture: false })).toBe("none");
    expect(swapOutcome({ ...off, result: "fallback", attached: "bi-1" })).toBe("none");
  });

  it("a_swap_that_lands_on_the_same_choice_from_the_default_is_returned", () => {
    expect(swapOutcome({ ...off, result: "chosen", was: null, attached: "hs-1" })).toBe("returned");
  });

  it("a_new_pick_a_skipped_swap_or_no_move_is_none", () => {
    expect(swapOutcome({ ...off, result: "chosen", was: null, choiceAfter: "bi-1", attached: "bi-1" })).toBe("none");
    expect(swapOutcome({ ...off, result: "skipped", was: null, attached: "hs-1" })).toBe("none");
    expect(swapOutcome({ ...off, result: "chosen", was: "hs-1", attached: "hs-1" })).toBe("none");
  });
});

describe("returnApplies / adoptReturned", () => {
  const from = { inputDeviceId: "hs-1", echoCancellation: true };

  it("applies_only_while_the_choice_is_the_same_object_and_not_attached", () => {
    expect(returnApplies(from, from, null)).toBe(true);
    expect(returnApplies(from, { ...from }, null)).toBe(false); // a setInput came in meanwhile
    expect(returnApplies(from, from, "hs-1")).toBe(false);
  });

  it("a_new_id_moves_the_choice_and_its_learned_label", () => {
    const learned = { id: "hs-1", label: "HS" };
    expect(adoptReturned(from, from, "hs-2", learned)).toEqual({
      wanted: { ...from, inputDeviceId: "hs-2" },
      learned: { id: "hs-2", label: "HS" },
    });
    expect(adoptReturned(from, from, "hs-2", { id: "bi-1", label: "B" })).toEqual({
      wanted: { ...from, inputDeviceId: "hs-2" },
      learned: { id: "bi-1", label: "B" },
    });
  });

  it("the_same_id_or_a_choice_changed_meanwhile_adopts_nothing", () => {
    expect(adoptReturned(from, from, "hs-1", null)).toBeNull();
    expect(adoptReturned(from, { ...from, inputDeviceId: "bi-1" }, "hs-2", null)).toBeNull();
  });
});

describe("createInputReturn", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(
    o: {
      chosen?: Chosen | null;
      attachedId?: string | null;
      devices?: InputDevice[];
      applied?: boolean;
      hold?: (id: string) => number;
    } = {},
  ) {
    let chosen: Chosen | null = o.chosen === undefined ? { deviceId: "hs-1", label: headset.label } : o.chosen;
    let attachedId: string | null = o.attachedId === undefined ? null : o.attachedId;
    let stopped = false;
    let devices = o.devices ?? [builtIn, headset];
    const enumerate = vi.fn(async () => devices);
    const returnTo = vi.fn(async (id: string) => {
      if (o.applied === false) return false;
      attachedId = id;
      return true;
    });
    const onReturned = vi.fn();
    const onError = vi.fn();
    const r = createInputReturn({
      chosen: () => chosen,
      attachedId: () => attachedId,
      enumerate,
      returnTo,
      onReturned,
      onError,
      stopped: () => stopped,
      holdMs: o.hold ?? (() => 0),
    });
    return {
      r,
      enumerate,
      returnTo,
      onReturned,
      onError,
      setChosen: (c: Chosen | null) => (chosen = c),
      setDevices: (d: InputDevice[]) => (devices = d),
      setAttached: (id: string | null) => (attachedId = id),
      stop: () => (stopped = true),
    };
  }

  it("one_check_RETURN_DELAY_MS_after_the_last_event", async () => {
    const t = setup();
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS - 100);
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS - 1);
    expect(t.enumerate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.returnTo).toHaveBeenCalledTimes(1);
    expect(t.returnTo).toHaveBeenCalledWith("hs-1");
    expect(t.onReturned).toHaveBeenCalledWith({ from: "hs-1", to: "hs-1" });
    expect(RETURN_DELAY_MS).toBe(1000);
  });

  it("a_replug_under_a_new_id_reports_from_and_to", async () => {
    const t = setup({ devices: [builtIn] });
    t.r.missing(true); // snapshot: only the built-in mic was listed
    await vi.advanceTimersByTimeAsync(0);
    t.setDevices([builtIn, mic("hs-2", headset.label)]);
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).toHaveBeenCalledWith("hs-2");
    expect(t.onReturned).toHaveBeenCalledWith({ from: "hs-1", to: "hs-2" });
  });

  it("a_same_model_mic_listed_when_the_choice_went_missing_is_not_adopted", async () => {
    const other = mic("hs-9", headset.label);
    const t = setup({ devices: [builtIn, other] });
    t.r.missing(true);
    await vi.advanceTimersByTimeAsync(0);
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).not.toHaveBeenCalled();
    t.setDevices([builtIn, other, mic("hs-2", headset.label)]);
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).toHaveBeenCalledWith("hs-2");
  });

  it("a_missing_that_is_not_fresh_keeps_the_snapshot_and_a_fresh_one_replaces_it", async () => {
    const t = setup({ devices: [builtIn] });
    t.r.missing(true);
    await vi.advanceTimersByTimeAsync(0);
    t.setDevices([builtIn, mic("hs-2", headset.label)]);
    t.r.missing(false); // e.g. a noise swap while still on the default: hs-2 stays new
    await vi.advanceTimersByTimeAsync(0);
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).toHaveBeenCalledWith("hs-2");
    t.returnTo.mockClear();
    t.setAttached(null);
    t.r.missing(true); // lost again: hs-2 is listed now, so the label no longer points anywhere new
    await vi.advanceTimersByTimeAsync(0);
    t.setChosen({ deviceId: "hs-1", label: headset.label });
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).not.toHaveBeenCalled();
  });

  it("a_device_that_ended_recently_waits_for_the_hold_then_returns", async () => {
    let hold = 3000;
    const t = setup({ hold: () => hold });
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).not.toHaveBeenCalled();
    hold = 0;
    await vi.advanceTimersByTimeAsync(2999);
    expect(t.returnTo).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.returnTo).toHaveBeenCalledWith("hs-1");
  });

  it("not_on_fallback_does_not_even_enumerate", async () => {
    for (const t of [setup({ attachedId: "hs-1" }), setup({ chosen: null })]) {
      t.r.event();
      await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
      expect(t.enumerate).not.toHaveBeenCalled();
      expect(t.returnTo).not.toHaveBeenCalled();
    }
  });

  it("choice_not_listed_does_nothing", async () => {
    const t = setup({ devices: [builtIn] });
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.enumerate).toHaveBeenCalledTimes(1);
    expect(t.returnTo).not.toHaveBeenCalled();
  });

  it("a_dropped_swap_reports_nothing", async () => {
    const t = setup({ applied: false });
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).toHaveBeenCalledTimes(1);
    expect(t.onReturned).not.toHaveBeenCalled();
  });

  it("a_failed_open_goes_to_onError_and_the_next_event_tries_again", async () => {
    const t = setup();
    t.returnTo.mockRejectedValueOnce(new DOMException("busy", "NotReadableError"));
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.onError).toHaveBeenCalledTimes(1);
    expect(t.onReturned).not.toHaveBeenCalled();
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.onReturned).toHaveBeenCalledTimes(1);
  });

  it("the_choice_changing_during_enumerate_is_read_again", async () => {
    const t = setup();
    t.enumerate.mockImplementationOnce(async () => {
      t.setChosen(null);
      return [headset];
    });
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).not.toHaveBeenCalled();
  });

  it("nothing_after_stop_or_dispose", async () => {
    const a = setup();
    a.r.event();
    a.stop();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(a.enumerate).not.toHaveBeenCalled();
    const b = setup();
    b.r.event();
    b.r.dispose();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(b.enumerate).not.toHaveBeenCalled();
    const c = setup();
    c.enumerate.mockImplementationOnce(async () => {
      c.stop();
      return [headset];
    });
    c.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(c.returnTo).not.toHaveBeenCalled();
  });
});
