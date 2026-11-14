import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "../settings/settings";
import {
  createInputReturn,
  findChosen,
  normalizeLabel,
  RETURN_DELAY_MS,
  returnedSettings,
  returnTarget,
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

describe("normalizeLabel", () => {
  it("drops_the_windows_instance_prefix_and_trims", () => {
    expect(normalizeLabel("  Microfone (2- HyperX Cloud II) (0951:16a4) ")).toBe("Microfone (HyperX Cloud II) (0951:16a4)");
    expect(normalizeLabel("Microfone (HyperX Cloud II)")).toBe("Microfone (HyperX Cloud II)");
  });
});

describe("findChosen", () => {
  it("the_same_id_wins", () => {
    expect(findChosen([builtIn, headset], { deviceId: "hs-1", label: "something else" })).toBe("hs-1");
  });

  it("a_new_id_with_the_same_label_is_the_same_device", () => {
    const replugged = mic("hs-2", "Microfone (2- HyperX Cloud II) (0951:16a4)");
    expect(findChosen([...pseudo, builtIn, replugged], { deviceId: "hs-1", label: headset.label })).toBe("hs-2");
  });

  it("two_devices_with_the_label_are_ambiguous", () => {
    const a = mic("hs-2", headset.label);
    const b = mic("hs-3", headset.label);
    expect(findChosen([a, b], { deviceId: "hs-1", label: headset.label })).toBeNull();
  });

  it("no_label_matches_by_id_only", () => {
    expect(findChosen([mic("hs-2", "")], { deviceId: "hs-1", label: null })).toBeNull();
    expect(findChosen([mic("hs-2", "")], { deviceId: "hs-1", label: "" })).toBeNull();
  });

  it("pseudo_devices_outputs_and_empty_ids_never_match", () => {
    const label = "Microfone (Realtek(R) Audio)";
    expect(findChosen(pseudo, { deviceId: "x", label: "Padrão - " + label })).toBeNull();
    expect(findChosen([{ kind: "audiooutput", deviceId: "hs-1", label: "x" }], { deviceId: "hs-1", label: null })).toBeNull();
    expect(findChosen([mic("", label)], { deviceId: "x", label })).toBeNull();
  });
});

describe("returnTarget", () => {
  const chosen: Chosen = { deviceId: "hs-1", label: headset.label };

  it("on_the_default_with_the_choice_listed_goes_back", () => {
    expect(returnTarget({ chosen, attachedId: null, devices: [builtIn, headset] })).toBe("hs-1");
  });

  it("nothing_for_padrao_do_sistema_already_on_it_or_not_listed", () => {
    expect(returnTarget({ chosen: null, attachedId: null, devices: [headset] })).toBeNull();
    expect(returnTarget({ chosen, attachedId: "hs-1", devices: [headset] })).toBeNull();
    expect(returnTarget({ chosen, attachedId: null, devices: [builtIn] })).toBeNull();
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

describe("createInputReturn", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(o: { chosen?: Chosen | null; attachedId?: string | null; devices?: InputDevice[]; applied?: boolean } = {}) {
    let chosen: Chosen | null = o.chosen === undefined ? { deviceId: "hs-1", label: headset.label } : o.chosen;
    let attachedId: string | null = o.attachedId === undefined ? null : o.attachedId;
    let stopped = false;
    const devices = o.devices ?? [builtIn, headset];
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
    });
    return {
      r,
      enumerate,
      returnTo,
      onReturned,
      onError,
      setChosen: (c: Chosen | null) => (chosen = c),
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
    const t = setup({ devices: [builtIn, mic("hs-2", headset.label)] });
    t.r.event();
    await vi.advanceTimersByTimeAsync(RETURN_DELAY_MS);
    expect(t.returnTo).toHaveBeenCalledWith("hs-2");
    expect(t.onReturned).toHaveBeenCalledWith({ from: "hs-1", to: "hs-2" });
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
