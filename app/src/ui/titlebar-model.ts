import { copy } from "../copy";
import type { IconName } from "./icons";

export type WindowAction = "minimize" | "toggleMaximize" | "close";
export type WindowButton = { action: WindowAction; label: string; icon: IconName; close: boolean };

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
