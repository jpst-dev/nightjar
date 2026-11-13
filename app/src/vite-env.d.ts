/// <reference types="vite/client" />


interface ImportMetaEnv {
  /** Harness only: `1` keeps every call sound silent (the browser client has no Rust command to ask). */
  readonly VITE_NIGHTJAR_SOUNDS_DRY_RUN?: string;
}
