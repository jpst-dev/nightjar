import { describe, expect, it } from "vitest";
import { windowButtons } from "./titlebar-model";

describe("windowButtons", () => {
  it("restored_window_offers_maximize", () => {
    expect(windowButtons(false).map((b) => [b.action, b.label, b.icon, b.close])).toEqual([
      ["minimize", "Minimizar", "winMin", false],
      ["toggleMaximize", "Maximizar", "winMax", false],
      ["close", "Fechar", "close", true],
    ]);
  });

  it("maximized_window_offers_restore", () => {
    expect(windowButtons(true)[1]).toEqual({
      action: "toggleMaximize",
      label: "Restaurar",
      icon: "winRestore",
      close: false,
    });
  });
});
