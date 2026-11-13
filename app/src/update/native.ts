// The page side of the updater commands (`src-tauri/src/updater.rs`). Outside Tauri the updater is off.
// For the headless visual checks (vite in Edge, no Tauri), a dev build outside Tauri with
// `VITE_NIGHTJAR_UPDATE_FAKE=<version>` fakes an available update; its install only logs. A release build
// ignores the variable, so it can never fake an update for real.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { version as appVersion } from "../../package.json";
import type { UpdateNative } from "./launch";

/** What the install promise is when the process ends: it never settles. */
const never = () => new Promise<void>(() => {});

const disabled: UpdateNative = {
  status: async () => ({ enabled: false, version: "" }),
  check: () => Promise.reject("disabled"),
  download: () => Promise.reject("disabled"),
  install: async () => {},
};

function fake(version: string): UpdateNative {
  return {
    status: async () => ({ enabled: true, version: appVersion }),
    check: async () => version,
    download: async () => version,
    install: () => {
      console.info("update install (fake)");
      return never();
    },
  };
}

/** The Rust commands; outside Tauri everything is disabled. In a dev build, VITE_NIGHTJAR_UPDATE_FAKE=<version>
 *  fakes an available update whose install only logs `update install (fake)` (visual checks). */
export function updateNative(): UpdateNative {
  if (!isTauri()) {
    const v = import.meta.env.DEV ? import.meta.env.VITE_NIGHTJAR_UPDATE_FAKE : undefined;
    return v ? fake(v) : disabled;
  }
  return {
    status: () => invoke<{ enabled: boolean; version: string }>("updater_status"),
    check: () => invoke<string | null>("updater_check"),
    download: () => invoke<string>("updater_download"),
    // A rejection comes only before the installer hook: the install did not happen. On success the
    // process ends, so the promise never settles.
    install: () =>
      invoke<void>("updater_install").then(never, (e: unknown) => {
        console.warn("update: install failed", e);
      }),
  };
}
