/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Harness only: `1` keeps every call sound silent (the browser client has no Rust command to ask). */
  readonly VITE_NIGHTJAR_SOUNDS_DRY_RUN?: string;
  /** Visual checks only (dev builds outside Tauri): `<version>` fakes an available update (`update/native.ts`). */
  readonly VITE_NIGHTJAR_UPDATE_FAKE?: string;
  /** "Nightjar Teste" builds only (`deploy/test-build.ps1`): the short commit, shown as the title strip's tag. */
  readonly VITE_NIGHTJAR_TEST_BUILD?: string;
}
