// Why the Mic could not start (listen-only join). Runtime state only: never saved.

/** "missing": no input device; "blocked": access denied (Windows privacy or WebView2); "failed": anything else. */
export type MicProblem = "missing" | "blocked" | "failed";

/** The cause, from the `getUserMedia` / Mic start error's `name`. */
export function micProblem(e: unknown): MicProblem {
  const name = typeof e === "object" && e !== null ? (e as { name?: unknown }).name : undefined;
  if (name === "NotFoundError") return "missing";
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  return "failed";
}

/** A `devicechange` retries the Mic by itself, except when access is blocked (no event comes for that). */
export function autoRetries(p: MicProblem): boolean {
  return p !== "blocked";
}

/** Windows fires several `devicechange` events per plug: retry once, this long after the last. */
export const AUTO_RETRY_MS = 1000;
