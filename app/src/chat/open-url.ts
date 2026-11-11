// Opens a chat link in the system browser through the Rust `open_url` command (the page never
// opens a window itself). Only inside Tauri; a refused or failed open is logged, never thrown.
import { invoke, isTauri } from "@tauri-apps/api/core";

export async function openUrl(href: string): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke("open_url", { url: href });
  } catch (e: unknown) {
    console.warn("chat: open url failed", e);
  }
}
