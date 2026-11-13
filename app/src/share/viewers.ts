import type { CallSound } from "../voice/call-sounds";

/** The sound for a change of who watches my share; `quiet` (server-side) means no sound. */
export function viewerSound(
  prev: readonly number[],
  next: readonly number[],
  quiet: boolean,
): Extract<CallSound, "viewerJoin" | "viewerLeave"> | null {
  if (quiet) return null;
  if (next.some((id) => !prev.includes(id))) return "viewerJoin";
  if (prev.some((id) => !next.includes(id))) return "viewerLeave";
  return null;
}
