// Escape layering for popovers and dialogs: one Escape closes only the top layer.
import { useEffect } from "react";

export type KeyLike = { key: string; preventDefault(): void; stopPropagation(): void };

export type LayerStack = {
  /**
   * Adds a layer on top; returns its removal (idempotent). A layer whose `yields()` is true at the key press is
   * skipped, and the Escape goes to the next one down.
   */
  push(onEscape: () => void, yields?: () => boolean): () => void;
  /** Escape goes to the top layer that does not yield. True when it was handled. */
  handleKey(e: KeyLike): boolean;
};

export function createLayerStack(): LayerStack {
  const layers: { onEscape: () => void; yields?: () => boolean }[] = [];
  return {
    push(onEscape, yields) {
      const layer = { onEscape, yields };
      layers.push(layer);
      return () => {
        const i = layers.indexOf(layer);
        if (i !== -1) layers.splice(i, 1);
      };
    },
    handleKey(e) {
      if (e.key !== "Escape") return false;
      let top: (typeof layers)[number] | undefined;
      for (let i = layers.length - 1; i >= 0 && !top; i--) if (!layers[i]!.yields?.()) top = layers[i];
      if (!top) return false;
      e.preventDefault();
      e.stopPropagation();
      top.onEscape();
      return true;
    },
  };
}

/**
 * Focus trap for Tab: the index to focus instead of the browser's default, or null to let
 * the browser move focus. `index` is the focused element's position (-1 = outside).
 */
export function trapIndex(count: number, index: number, shift: boolean): number | null {
  if (count === 0) return null;
  if (index === -1) return shift ? count - 1 : 0;
  if (shift && index === 0) return count - 1;
  if (!shift && index === count - 1) return 0;
  return null;
}

/** The item a menu key moves to, from `index`; the arrows wrap. */
export function menuMove(count: number, index: number, key: "ArrowDown" | "ArrowUp" | "Home" | "End"): number {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return (index + (key === "ArrowDown" ? 1 : count - 1)) % count;
}

const stack = createLayerStack();
let installed = false;

/** Registers a layer while mounted. Pass stable callbacks (it re-registers on change). */
export function useEscapeLayer(onEscape: () => void, yields?: () => boolean): void {
  useEffect(() => {
    if (!installed) {
      installed = true;
      window.addEventListener("keydown", (e) => stack.handleKey(e), true);
    }
    return stack.push(onEscape, yields);
  }, [onEscape, yields]);
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** Keeps Tab inside `root`. Use from the root's onKeyDown. */
export function trapTab(root: HTMLElement, e: { key: string; shiftKey: boolean; preventDefault(): void }): void {
  if (e.key !== "Tab") return;
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  if (items.length === 0) {
    e.preventDefault();
    return;
  }
  const i = trapIndex(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
  if (i !== null) {
    e.preventDefault();
    items[i]!.focus();
  }
}
