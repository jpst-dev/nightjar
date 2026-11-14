import { copy } from "../copy";
import type { IconName } from "./icons";

export type WindowAction = "minimize" | "toggleMaximize" | "close";
export type WindowButton = { action: WindowAction; label: string; icon: IconName; close: boolean };

/**
 * The title strip's tag in a "Nightjar Teste" build: `deploy/test-build.ps1` sets `VITE_NIGHTJAR_TEST_BUILD` to the
 * short commit. Anything else (unset in every other build, or malformed) shows no tag.
 */
export function testBuildTag(value: string | undefined): string | null {
  return value !== undefined && /^[0-9a-f]{7,12}$/.test(value) ? copy.window.testBuild(value) : null;
}

/** The three window buttons, left to right; the middle one flips with the window's state. */
export function windowButtons(maximized: boolean): WindowButton[] {
  return [
    { action: "minimize", label: copy.window.minimize, icon: "winMin", close: false },
    maximized
      ? { action: "toggleMaximize", label: copy.window.restore, icon: "winRestore", close: false }
      : { action: "toggleMaximize", label: copy.window.maximize, icon: "winMax", close: false },
    { action: "close", label: copy.window.close, icon: "close", close: true },
  ];
}
