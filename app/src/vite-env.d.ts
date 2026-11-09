/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SHARE_PROBE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
