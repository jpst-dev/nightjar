// The line under a "check now" button (settings foot, update-required screen).
import { copy } from "../copy";
import type { CheckResult } from "../update/controller";

export type CheckUi = "idle" | "searching" | "latest" | "failed" | "none";

/** The line under a "check now" button. The "no newer version" wording ("latest" or "none") is already
 *  chosen by `afterCheck`; `where` is kept so both calls read alike. */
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

/** "offer" needs no line: the notice (or the install) takes over. Neither does "download-failed": the check
 *  worked, and the notice offers the version with "Baixar o instalador". */
export function afterCheck(r: CheckResult, where: "settings" | "required"): CheckUi {
  if (r === "offer" || r === "download-failed") return "idle";
  if (r === "failed") return "failed";
  return where === "required" ? "none" : "latest";
}
