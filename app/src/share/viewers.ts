import type { CallSound } from "../voice/call-sounds";

/**
 * The sound for a change of who watches my share; `quiet` (server-side) means no sound, and so does `sharing` false:
 * the list reaches every connection of mine, but only the app that has the live share chirps.
 */
export function viewerSound(
  prev: readonly number[],
  next: readonly number[],
  quiet: boolean,
  sharing = true,
): Extract<CallSound, "viewerJoin" | "viewerLeave"> | null {
  if (quiet || !sharing) return null;
  if (next.some((id) => !prev.includes(id))) return "viewerJoin";
  if (prev.some((id) => !next.includes(id))) return "viewerLeave";
  return null;
}
