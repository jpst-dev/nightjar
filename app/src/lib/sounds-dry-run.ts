// Harness switch for call sounds: agent and harness checks must never play a real sound on the user's PC.
// Tauri asks Rust (`NIGHTJAR_SOUNDS_DRY_RUN`, `src-tauri/src/call_sounds.rs`); a browser client (Edge in the
// harness) has the build-time `VITE_NIGHTJAR_SOUNDS_DRY_RUN`, honoured only in a dev build so a stray env
// variable can never silence a release. Always resolves, never rejects.
import { invoke, isTauri } from "@tauri-apps/api/core";

/** True when call sounds must stay silent. A failed ask counts as false and is logged. */
export async function soundsDryRun(): Promise<boolean> {
  if (import.meta.env.DEV && import.meta.env.VITE_NIGHTJAR_SOUNDS_DRY_RUN === "1") return true;
  if (!isTauri()) return false;
  try {
    return (await invoke<boolean>("call_sounds_dry_run")) === true;
  } catch (e) {
    console.warn("sounds: dry run check failed", e);
    return false;
  }
}
