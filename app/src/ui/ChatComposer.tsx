import { useRef, type Ref } from "react";
import { IMAGE_TYPES } from "../chat/image-file";
import { copy } from "../copy";
import { Icon } from "./icons";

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
 * is a new line, and Enter while an IME composes belongs to the IME). `allowEmpty`: blank text is sendable
 * (the edit of a message with an image, D4).
 */
export function composerKey(
  e: KeyLike,
  text: string,
  disabled: boolean,
  allowEmpty = false,
): "send" | "block" | "default" {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return "default";
  const count = charCount(text);
  return disabled || (count === 0 && !allowEmpty) || count > MAX_CHARS ? "block" : "send";
}

export type PasteLike = {
  clipboardData: { files: ArrayLike<File>; getData(format: string): string } | null;
  preventDefault(): void;
};

/**
 * A paste that carries files and no text sends them (the session refuses the ones that are not images, with the
 * reason) and is not pasted into the field: a screenshot, "Copiar imagem". A paste with text is left to the field
 * as text, even with files: Chromium adds an `image/png` file for any bitmap on the clipboard, and Excel/Office
 * put a picture of the cells next to their text.
 */
export function pasteImages(e: PasteLike, onImages: (files: File[]) => void): void {
  const data = e.clipboardData;
  if (!data) return;
  const files = Array.from(data.files);
  if (files.length === 0 || data.getData("text/plain").trim() !== "") return;
  e.preventDefault();
  onImages(files);
}

export type ChatComposerProps = {
  /** The room's name, for the placeholder. */
  place: string;
  draft: string;
  /** Every change of the text. */
  onDraft(text: string): void;
  /** Trimmed, 1–4000 characters. */
  onSend(text: string): void;
  /** Files picked with the +, or pasted. */
  onImages(files: File[]): void;
  /** A refused image's reason, shown above the field. */
  notice?: string | null;
  /** Typing still works and the draft stays; Enter does nothing, and the + is off. */
  disabled: boolean;
  /** The text field, for ChatView to put the focus back on it. */
  inputRef?: Ref<HTMLTextAreaElement>;
};

/**
 * The message field: Enter sends, Shift+Enter breaks the line; grows to five lines, then scrolls. The + at its
 * left opens the file picker for images; pasting images sends them too.
 */
export function ChatComposer(props: ChatComposerProps) {
  const { place, draft, onDraft, onSend, onImages, notice, disabled, inputRef } = props;
  const pickerRef = useRef<HTMLInputElement>(null);
  const count = charCount(draft);
  const counter = counterLabel(count);
  const label = copy.chat.placeholder(place);
  return (
    <div className="chat-composer-wrap">
      {notice && (
        <p className="chat-hint chat-err chat-notice" role="alert">
          {notice}
        </p>
      )}
      <div className="chat-composer">
        <button
          type="button"
          className="chat-plus"
          aria-label={copy.chat.image.add}
          disabled={disabled}
          onClick={() => pickerRef.current?.click()}
        >
          <Icon name="plus" size={18} />
        </button>
        <input
          ref={pickerRef}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            // Picking the same file again must fire a change.
            e.currentTarget.value = "";
            if (files.length > 0) onImages(files);
          }}
        />
        <textarea
          ref={inputRef}
          className="chat-input"
          rows={1}
          value={draft}
          placeholder={label}
          aria-label={label}
          onChange={(e) => onDraft(e.target.value)}
          onPaste={(e) => pasteImages(e, onImages)}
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
