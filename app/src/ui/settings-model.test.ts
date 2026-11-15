import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import {
  deviceOptions,
  dropNoiseFallback,
  formatDb,
  meterPct,
  meterTone,
  noiseMenuItems,
  onNoiseModeChange,
  passwordErrorText,
  passwordFormError,
  pickedInput,
  type DeviceInfo,
} from "./settings-model";
import { createSettingsStore, defaultSettings, type StorageLike } from "../settings/settings";
import { createFallbackSignal } from "../voice/noise-chain";

const dev = (kind: MediaDeviceKind, deviceId: string, label = ""): DeviceInfo => ({ kind, deviceId, label });

describe("meterPct", () => {
  it("maps the manual threshold range (-80..-10 dB) to 0..100 %", () => {
    expect(meterPct(-80)).toBe(0);
    expect(meterPct(-10)).toBe(100);
    expect(meterPct(-45)).toBe(50);
  });

  it("clamps silence and clipping", () => {
    expect(meterPct(-100)).toBe(0);
    expect(meterPct(0)).toBe(100);
    expect(meterPct(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(meterPct(Number.NaN)).toBe(0);
  });
});

describe("formatDb", () => {
  it("uses a true minus sign and rounds", () => {
    expect(formatDb(-48)).toBe("−48 dB");
    expect(formatDb(-47.6)).toBe("−48 dB");
    expect(formatDb(0)).toBe("0 dB");
  });
});

describe("deviceOptions", () => {
  const devices = [
    dev("audioinput", "default", "Padrão - Microfone (USB)"),
    dev("audioinput", "m1", "Microfone (USB)"),
    dev("audioinput", "m2", ""),
    dev("audiooutput", "default", "Padrão - Fones"),
    dev("audiooutput", "s1", "Fones (Realtek)"),
    dev("videoinput", "c1", "Câmera"),
  ];

  it("lists the system default first, then the devices of that kind without the 'default' alias", () => {
    expect(deviceOptions(devices, "audioinput", null)).toEqual([
      { value: "", label: copy.voiceSettings.systemDefault },
      { value: "m1", label: "Microfone (USB)" },
      { value: "m2", label: copy.voiceSettings.unnamedInput(2) },
    ]);
    expect(deviceOptions(devices, "audiooutput", "s1")).toEqual([
      { value: "", label: copy.voiceSettings.systemDefault },
      { value: "s1", label: "Fones (Realtek)" },
    ]);
  });

  it("names unlabeled outputs as outputs", () => {
    expect(deviceOptions([dev("audiooutput", "s9")], "audiooutput", null)[1]).toEqual({
      value: "s9",
      label: copy.voiceSettings.unnamedOutput(1),
    });
  });

  it("keeps a saved device that is not connected, marked as such", () => {
    expect(deviceOptions(devices, "audioinput", "gone")).toContainEqual({
      value: "gone",
      label: copy.voiceSettings.disconnected,
    });
  });
});

describe("passwordFormError", () => {
  it("needs all fields", () => {
    expect(passwordFormError({ current: "", next: "abcdefgh", confirm: "abcdefgh" })).toBe(
      copy.account.missingFields,
    );
    expect(passwordFormError({ current: "x", next: "", confirm: "" })).toBe(copy.account.missingFields);
  });

  it("new password and confirmation must match", () => {
    expect(passwordFormError({ current: "x", next: "abcdefgh", confirm: "abcdefgi" })).toBe(copy.account.mismatch);
  });

  it("valid form has no error (length rules are the server's)", () => {
    expect(passwordFormError({ current: "x", next: "abc", confirm: "abc" })).toBeNull();
  });
});

describe("passwordErrorText", () => {
  it("wrong current password", () => {
    expect(passwordErrorText({ kind: "api", status: 401, code: "invalid_credentials" })).toBe(
      copy.account.wrongCurrent,
    );
  });

  it("rate limit and invalid new password use the shared messages", () => {
    expect(passwordErrorText({ kind: "api", status: 429, code: "rate_limited" })).toBe(
      copy.errors.byCode.rate_limited,
    );
    expect(passwordErrorText({ kind: "api", status: 400, code: "invalid_password" })).toBe(
      copy.errors.byCode.invalid_password,
    );
  });

  it("unreachable and unknown errors", () => {
    expect(passwordErrorText({ kind: "unreachable" })).toBe(copy.connection.unreachable);
    expect(passwordErrorText(new Error("boom"))).toBe(copy.errors.unknown("unknown"));
  });
});

describe("meterTone", () => {
  it("follows_the_gate_not_the_bar_position", () => {
    expect(meterTone({ open: true })).toBe("speak");
    expect(meterTone({ open: false })).toBe("quiet");
  });
});

describe("noise fallback notice", () => {
  const memory = (): StorageLike => {
    const map = new Map<string, string>();
    return {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    };
  };
  /** A notice slot (stage or dialog) wired like the components: fallback sets, mode change drops. */
  function slot(initial: string | null) {
    const settings = createSettingsStore(memory());
    settings.save({ ...settings.get(), noiseMode: "strong" });
    const s = { notice: initial };
    onNoiseModeChange(settings, () => (s.notice = dropNoiseFallback(s.notice)));
    return { settings, s };
  }

  it("mode change clears the fallback notice", () => {
    const { settings, s } = slot(copy.voiceSettings.noiseFallback);
    settings.save({ ...settings.get(), noiseMode: "off" });
    expect(s.notice).toBeNull();
  });

  it("mode change keeps another notice", () => {
    const { settings, s } = slot(copy.voiceSettings.deviceGone);
    settings.save({ ...settings.get(), noiseMode: "standard" });
    expect(s.notice).toBe(copy.voiceSettings.deviceGone);
  });

  it("a save that keeps the mode keeps the fallback notice", () => {
    const { settings, s } = slot(copy.voiceSettings.noiseFallback);
    settings.save({ ...settings.get(), echoCancellation: !settings.get().echoCancellation });
    settings.save({ ...settings.get(), noiseMode: "strong" });
    expect(s.notice).toBe(copy.voiceSettings.noiseFallback);
  });

  it("a fallback after the change shows again", () => {
    const { settings, s } = slot(copy.voiceSettings.noiseFallback);
    const signal = createFallbackSignal();
    signal.subscribe(() => (s.notice = copy.voiceSettings.noiseFallback));
    settings.save({ ...settings.get(), noiseMode: "off" });
    expect(s.notice).toBeNull();
    settings.save({ ...settings.get(), noiseMode: "strong" });
    signal.fire();
    expect(s.notice).toBe(copy.voiceSettings.noiseFallback);
  });

  it("call fallback reaches the open settings dialog once", () => {
    // The call Mic's signal has the stage (Shell) and the open dialog as listeners.
    const signal = createFallbackSignal();
    const stage: string[] = [];
    const dialog: string[] = [];
    signal.subscribe(() => stage.push(copy.voiceSettings.noiseFallback));
    const off = signal.subscribe(() => dialog.push(copy.voiceSettings.noiseFallback));
    signal.fire();
    expect(stage).toHaveLength(1);
    expect(dialog).toHaveLength(1);
    off(); // dialog closed
    signal.fire();
    expect(stage).toHaveLength(2);
    expect(dialog).toHaveLength(1);
  });
});

describe("noiseMenuItems", () => {
  it("noise_menu_checks_the_current_mode", () => {
    const items = noiseMenuItems("strong");
    expect(items.map((i) => [i.id, i.label, i.checked])).toEqual([
      ["off", "Desligada", false],
      ["standard", "Padrão", false],
      ["strong", "Forte", true],
    ]);
    expect(items[2]!.hint).toBe(copy.voiceSettings.noiseStrongHint);
  });
});

describe("pickedInput", () => {
  const list = [dev("audioinput", "hs-1", "Microfone (HyperX)"), dev("audioinput", "bi-1", ""), dev("audiooutput", "sp-1", "Alto-falantes")];
  const saved = { ...defaultSettings, inputDeviceId: "gone", inputDeviceLabel: "Microfone (Gone)" };

  it("a_pick_saves_the_id_with_its_label", () => {
    expect(pickedInput(saved, list, "hs-1")).toEqual({ ...saved, inputDeviceId: "hs-1", inputDeviceLabel: "Microfone (HyperX)" });
  });

  it("padrao_do_sistema_or_an_unnamed_device_has_no_label", () => {
    expect(pickedInput(saved, list, "")).toEqual({ ...saved, inputDeviceId: null, inputDeviceLabel: null });
    expect(pickedInput(saved, list, "bi-1")).toEqual({ ...saved, inputDeviceId: "bi-1", inputDeviceLabel: null });
  });

  it("re_picking_the_disconnected_choice_keeps_its_label", () => {
    expect(pickedInput(saved, list, "gone")).toEqual(saved);
  });
});