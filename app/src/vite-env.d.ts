/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" renders the dev-only CallCheck page instead of App (Checkpoint C1). */
  readonly VITE_CALL_CHECK?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
