import { describe, expect, it } from "vitest";
import { testBuildTag, windowButtons } from "./titlebar-model";

describe("testBuildTag", () => {
  it("names_the_commit_of_a_test_build", () => {
    expect(testBuildTag("6d28ebb")).toBe("TESTE · 6d28ebb");
    expect(testBuildTag("6d28ebbc12ab")).toBe("TESTE · 6d28ebbc12ab");
  });

  it("shows_nothing_for_a_missing_or_malformed_value", () => {
    for (const v of [undefined, "", " 6d28ebb", "6d28ebb\n", "main", "6D28EBB", "6d28eb", "6d28ebbc12abc"]) {
      expect(testBuildTag(v)).toBeNull();
    }
  });
});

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
