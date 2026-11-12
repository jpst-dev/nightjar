// File drags in the page. The window has Tauri's own drop handler off (`dragDropEnabled: false`), so the page
// sees the HTML5 events: the chat takes file drops on itself, and this guard keeps a file dropped anywhere else
// from being opened by the webview.

export type DragLike = {
  dataTransfer: { types: readonly string[]; files: ArrayLike<File>; dropEffect: string } | null;
  preventDefault(): void;
};

export const draggingFiles = (e: DragLike) => e.dataTransfer?.types.includes("Files") === true;

/** A file drag nothing in the page took: no drop here, and the webview does not open the file. */
export function guardFileDrag(e: DragLike & { defaultPrevented: boolean }): void {
  if (!draggingFiles(e) || e.defaultPrevented) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = "none";
}

/**
 * Guards `dragover` and `drop` on `target` (the window), after the page's own handlers have run (bubbling).
 * Returns the cleanup.
 */
export function installFileDragGuard(
  target: Pick<EventTarget, "addEventListener" | "removeEventListener">,
): () => void {
  const guard = (e: Event) => guardFileDrag(e as DragEvent);
  target.addEventListener("dragover", guard);
  target.addEventListener("drop", guard);
  return () => {
    target.removeEventListener("dragover", guard);
    target.removeEventListener("drop", guard);
  };
}
