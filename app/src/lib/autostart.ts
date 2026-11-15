// The page side of "Iniciar com o Windows" (`src-tauri/src/autostart.rs`). The truth is the registry, read each
// time Configurações opens: nothing goes into settings.v1. Only an installed Nightjar has it; outside Tauri (and in
// dev, a harness's build or "Nightjar Teste") it is unavailable.
import { invoke, isTauri } from "@tauri-apps/api/core";

export type AutostartStatus = { available: boolean; on: boolean };

export type AutostartNative = {
  /** Rejects only when the registry could not be read (an installed build). */
  status(): Promise<AutostartStatus>;
  /** Answers the state read back after the change; rejects with the command's error code. */
  set(on: boolean): Promise<AutostartStatus>;
};

const unavailable: AutostartNative = {
  status: async () => ({ available: false, on: false }),
  set: () => Promise.reject("unavailable"),
};

export function autostartNative(): AutostartNative {
  if (!isTauri()) return unavailable;
  return {
    status: () => invoke<AutostartStatus>("autostart_status"),
    set: (on) => invoke<AutostartStatus>("autostart_set", { on }),
  };
}
