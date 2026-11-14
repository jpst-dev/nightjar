// Opens the Windows microphone privacy page through the Rust `open_mic_settings` command, whose target is fixed
// (nothing from the page is passed). Only inside Tauri; a failed open is logged, never thrown.
import { invoke, isTauri } from "@tauri-apps/api/core";

export async function openMicSettings(): Promise<void> {
  if (!isTauri()) {
    console.info("mic settings: not in Tauri, nothing opened");
    return;
  }
  try {
    await invoke("open_mic_settings");
  } catch (e: unknown) {
    console.warn("mic settings: open failed", e);
  }
}
