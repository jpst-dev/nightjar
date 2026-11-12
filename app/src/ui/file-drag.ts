// Drags in the page. The window has Tauri's own drop handler off (`dragDropEnabled: false`), so the page sees the
// HTML5 events: the chat takes file drops on itself, and the window's guard cancels every other drop, or WebView2
// opens a dropped file or navigates to a dropped link (the app is gone until Sair from the tray).

export type DragLike = {
  dataTransfer: { types: readonly string[]; files: ArrayLike<File>; dropEffect: string } | null;
  preventDefault(): void;
};

export const draggingFiles = (e: DragLike) => e.dataTransfer?.types.includes("Files") === true;

/** The `<input>` types that take text (a missing or unknown `type` attribute reads as "text"). */
const TEXT_INPUTS = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

type TargetLike = {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
};

/**
 * A field text can be dropped into: a textarea or an input that takes text (not disabled or read-only), or
 * contenteditable.
 */
export function editableTarget(target: unknown): boolean {
  if (typeof target !== "object" || target === null) return false;
  const t = target as TargetLike;
  if (t.isContentEditable === true) return true;
  if (t.disabled === true || t.readOnly === true) return false;
  const tag = t.tagName?.toUpperCase();
  return tag === "TEXTAREA" || (tag === "INPUT" && TEXT_INPUTS.has(t.type ?? "text"));
}

/**
 * A `dragover`/`drop` nothing in the page took: cancelled (no drop, no-drop cursor), whatever it carries, so the
 * webview neither opens a file nor follows a link. Only text (no files) dragged onto an editable field keeps the
 * default, so it still goes into the field.
 */
export function guardDrop(e: DragLike & { defaultPrevented: boolean; target: unknown }): void {
  if (e.defaultPrevented) return;
  if (!draggingFiles(e) && editableTarget(e.target)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
}

/**
 * Guards `dragover` and `drop` on `target` (the window), after the page's own handlers have run (bubbling; React's
 * root listeners run first, so the chat's drop is already taken). Returns the cleanup.
 */
export function installDropGuard(
  target: Pick<EventTarget, "addEventListener" | "removeEventListener">,
): () => void {
  const guard = (e: Event) => guardDrop(e as DragEvent);
  target.addEventListener("dragover", guard);
  target.addEventListener("drop", guard);
  return () => {
    target.removeEventListener("dragover", guard);
    target.removeEventListener("drop", guard);
  };
}
