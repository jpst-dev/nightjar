// The line under a "check now" button (settings foot, update-required screen).
import { copy } from "../copy";
import type { CheckResult } from "../update/controller";

export type CheckUi = "idle" | "searching" | "latest" | "failed" | "none";

/** The line under a "check now" button; `where` picks the "no newer version" wording. */
export function checkLine(ui: CheckUi, _where: "settings" | "required"): string | null {
  switch (ui) {
    case "searching":
      return copy.update.searching;
    case "latest":
      return copy.update.latest;
    case "none":
      return copy.update.none;
    case "failed":
      return copy.update.failed;
    case "idle":
      return null;
  }
}

/** "offer" needs no line: the notice (or the install) takes over. */
export function afterCheck(r: CheckResult, where: "settings" | "required"): CheckUi {
  if (r === "offer") return "idle";
  if (r === "failed") return "failed";
  return where === "required" ? "none" : "latest";
}
