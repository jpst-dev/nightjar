// Chromium-only capture constraints that lib.dom does not know yet.
interface MediaTrackConstraints {
  /** Excludes the app's own audio from a system-audio capture. */
  restrictOwnAudio?: boolean;
}

interface DisplayMediaStreamOptions {
  systemAudio?: "include" | "exclude";
  windowAudio?: "exclude" | "window" | "system";
}
