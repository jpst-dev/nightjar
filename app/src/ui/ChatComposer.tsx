import type { Ref } from "react";
import { copy } from "../copy";

/** The server's limit, in Unicode scalar values of the trimmed text. */
export const MAX_CHARS = 4000;
/** The counter shows from this many characters. */
const COUNTER_FROM = 3900;

/** Characters as the server counts them: Unicode scalar values of the trimmed text. */
export function charCount(text: string): number {
  return [...text.trim()].length;
}

/** "3962" → "3.962": pt-BR digit grouping, without depending on the runtime's locale data. */
function groupDigits(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** "3.962 / 4.000" from 3900 characters; null below. */
export function counterLabel(count: number): string | null {
  return count < COUNTER_FROM ? null : `${groupDigits(count)} / ${groupDigits(MAX_CHARS)}`;
}

export type KeyLike = { key: string; shiftKey: boolean; isComposing: boolean };

/**
 * What a key does in a message field: "send" (Enter with sendable text), "block" (Enter that must neither
 * send nor add a line: blank, over the limit, or `disabled`), or "default" (the field handles it; Shift+Enter
 * is a new line, and Enter while an IME composes belongs to the IME).
 */
export function composerKey(e: KeyLike, text: string, disabled: boolean): "send" | "block" | "default" {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return "default";
  const count = charCount(text);
  return disabled || count === 0 || count > MAX_CHARS ? "block" : "send";
}

export type ChatComposerProps = {
  /** The room's name, for the placeholder. */
  place: string;
  draft: string;
  /** Every change of the text. */
  onDraft(text: string): void;
  /** Trimmed, 1–4000 characters. */
  onSend(text: string): void;
  /** Typing still works and the draft stays; Enter does nothing. */
  disabled: boolean;
  /** The text field, for ChatView to put the focus back on it. */
  inputRef?: Ref<HTMLTextAreaElement>;
};

/** The message field: Enter sends, Shift+Enter breaks the line; grows to five lines, then scrolls. */
export function ChatComposer({ place, draft, onDraft, onSend, disabled, inputRef }: ChatComposerProps) {
  const count = charCount(draft);
  const counter = counterLabel(count);
  const label = copy.chat.placeholder(place);
  return (
    <div className="chat-composer-wrap">
      <div className="chat-composer">
        <textarea
          ref={inputRef}
          className="chat-input"
          rows={1}
          value={draft}
          placeholder={label}
          aria-label={label}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            const action = composerKey(
              { key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing },
              draft,
              disabled,
            );
            if (action === "default") return;
            e.preventDefault();
            if (action === "send") onSend(draft.trim());
          }}
        />
        {counter && <span className={`chat-counter${count > MAX_CHARS ? " over" : ""}`}>{counter}</span>}
      </div>
    </div>
  );
}
