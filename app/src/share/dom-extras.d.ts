// Chromium-only capture constraints that lib.dom does not know yet.
interface MediaTrackConstraints {
  /** Excludes the app's own audio from a system-audio capture. */
  restrictOwnAudio?: boolean;
}

interface DisplayMediaStreamOptions {
  systemAudio?: "include" | "exclude";
  windowAudio?: "exclude" | "window" | "system";
}

// Document Picture-in-Picture (Chromium): an always-on-top window with our own DOM.
interface DocumentPictureInPictureOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
}

interface DocumentPictureInPicture extends EventTarget {
  requestWindow(options?: DocumentPictureInPictureOptions): Promise<Window>;
  readonly window: Window | null;
}

interface Window {
  documentPictureInPicture?: DocumentPictureInPicture;
}
