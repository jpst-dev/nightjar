import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import {
  deviceOptions,
  formatDb,
  meterPct,
  meterTone,
  passwordErrorText,
  passwordFormError,
  type DeviceInfo,
} from "./settings-model";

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
