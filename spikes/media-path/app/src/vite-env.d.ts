/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Build variant label: 'default' or 'flags' (WebView2 feature flags build). */
  readonly VITE_VARIANT?: string;
}
