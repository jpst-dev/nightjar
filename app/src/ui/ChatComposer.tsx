import type { User } from "@api/index";
import { Fragment, useCallback, useId, useLayoutEffect, useRef, useState, type Ref } from "react";
import { IMAGE_TYPES } from "../chat/image-file";
import { insertMention, mentionQuery, pickerItems, type PickerItem } from "../chat/mention-picker";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import { menuMove, useEscapeLayer } from "./layers";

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

/**
 * What a key does while the `@` list is open: the arrows move, Enter or Tab inserts (never sends), Esc closes.
 * Null: the field handles it (Shift+Enter is a new line, Shift+Tab moves the focus), also while an IME composes.
 */
export function pickerKey(e: KeyLike & { key: string }): "up" | "down" | "pick" | "close" | null {
  if (e.isComposing) return null;
  switch (e.key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "Enter":
    case "Tab":
      return e.shiftKey ? null : "pick";
    case "Escape":
      return "close";
    default:
      return null;
  }
}

/** The token `@todos` inserts: the server's word, not the list's label. */
const EVERYONE = "todos";

/**
 * The `@` list above the composer (sketch "Menções"): people, then a separator and "todos". The focus stays in
 * the field, which points at the active option (`aria-activedescendant`); options are `{id}-{index}`. Mounted only
 * while open, so its Escape layer exists only then: Esc closes the list, not the chat.
 */
export function MentionPicker({
  items,
  active,
  onPick,
  onClose,
  id,
}: {
  items: PickerItem[];
  active: number;
  onPick(item: PickerItem): void;
  onClose(): void;
  id: string;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  const escape = useCallback(() => close.current(), []);
  useEscapeLayer(escape);
  const m = copy.chat.mentions;
  const people = items.some((item) => item.kind === "user");
  const option = (item: PickerItem, i: number) => ({
    id: `${id}-${i}`,
    role: "option",
    "aria-selected": i === active,
    className: i === active ? "mention-picker-item sel" : "mention-picker-item",
    // The field keeps the focus (and the caret) through a click.
    onMouseDown: (e: { preventDefault(): void }) => e.preventDefault(),
    onClick: () => onPick(item),
  });
  return (
    <div className="mention-picker">
      <div className="mention-picker-list" role="listbox" id={id} aria-label={m.group}>
        {people && (
          <div className="mention-picker-label" aria-hidden="true">
            {m.group}
          </div>
        )}
        {items.map((item, i) =>
          item.kind === "user" ? (
            <div key={`u${item.id}`} {...option(item, i)}>
              <Avatar id={item.id} name={item.username} size="sm" />
              <span className="mention-picker-name">{item.username}</span>
              {item.inCall && <span className="mention-picker-sub">{m.inCall}</span>}
            </div>
          ) : (
            <Fragment key="everyone">
              {people && <div className="mention-picker-sep" aria-hidden="true" />}
              <div {...option(item, i)}>
                <span className="mention-picker-at">
                  <Icon name="at" size={15} />
                </span>
                <span className="mention-picker-name">{m.everyone}</span>
                <span className="mention-picker-sub">{m.everyoneHint}</span>
              </div>
            </Fragment>
          ),
        )}
      </div>
      <div className="mention-picker-foot">{m.footer}</div>
    </div>
  );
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
  /** Everyone the `@` list may offer (it leaves out me and disabled users). */
  users: User[];
  meId: number;
  /** In a call in any room: "na chamada" in the `@` list. */
  inCall(id: number): boolean;
  /** The field takes the focus when mounted, with the caret at the end (the `@` list can show at once). */
  autoFocus?: boolean;
};

/**
 * The message field: Enter sends, Shift+Enter breaks the line; grows to five lines, then scrolls. The + at its
 * left opens the file picker for images; pasting images sends them too. Typing `@` (plan 4d, D8) opens the list
 * of people above it while the caret sits in that token and something matches; it closes when the field loses the
 * focus, and Esc closes it for that token.
 */
export function ChatComposer(props: ChatComposerProps) {
  const { place, draft, onDraft, onSend, onImages, notice, disabled, inputRef } = props;
  const { users, meId, inCall, autoFocus = false } = props;
  const pickerRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const listId = useId();
  const [focused, setFocused] = useState(autoFocus);
  // The caret while the selection is collapsed; null for a range or before the field reports one.
  const [caret, setCaret] = useState<number | null>(autoFocus ? draft.length : null);
  // The `@` of a token whose list was closed with Esc: it stays closed while the caret is in that token.
  const [closedAt, setClosedAt] = useState<number | null>(null);
  // The active option, for the token and query it was chosen in (a new query starts at the first one).
  const [choice, setChoice] = useState({ key: "", index: 0 });
  // Where the caret goes once the field shows an inserted mention.
  const nextCaret = useRef<number | null>(null);

  const token = focused && caret !== null ? mentionQuery(draft, Math.min(caret, draft.length)) : null;
  const items = token ? pickerItems(token.query, users, meId, inCall) : [];
  const open = token !== null && items.length > 0 && closedAt !== token.start;
  const tokenKey = token ? `${token.start}:${token.query}` : "";
  const active = choice.key === tokenKey ? Math.min(choice.index, items.length - 1) : 0;

  useLayoutEffect(() => {
    const at = nextCaret.current;
    if (at === null) return;
    nextCaret.current = null;
    fieldRef.current?.setSelectionRange(at, at);
  });

  const setField = useCallback(
    (el: HTMLTextAreaElement | null) => {
      fieldRef.current = el;
      if (typeof inputRef === "function") inputRef(el);
      else if (inputRef) inputRef.current = el;
    },
    [inputRef],
  );

  const track = (el: HTMLTextAreaElement) => {
    const at = el.selectionStart === el.selectionEnd ? el.selectionStart : null;
    setCaret(at);
    const t = at === null ? null : mentionQuery(el.value, at);
    if (t === null || t.start !== closedAt) setClosedAt(null);
  };

  const pick = (item: PickerItem) => {
    if (token === null || caret === null) return;
    const name = item.kind === "user" ? item.username : EVERYONE;
    const next = insertMention(draft, Math.min(caret, draft.length), token.start, name);
    nextCaret.current = next.caret;
    setCaret(next.caret);
    onDraft(next.text);
  };

  const count = charCount(draft);
  const counter = counterLabel(count);
  const label = copy.chat.placeholder(place);
  return (
    <div className="chat-composer-wrap">
      {open && (
        <MentionPicker
          items={items}
          active={active}
          id={listId}
          onPick={pick}
          onClose={() => setClosedAt(token.start)}
        />
      )}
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
          ref={setField}
          className="chat-input"
          rows={1}
          value={draft}
          placeholder={label}
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          autoFocus={autoFocus}
          onChange={(e) => {
            onDraft(e.target.value);
            track(e.currentTarget);
          }}
          onSelect={(e) => track(e.currentTarget)}
          onFocus={(e) => {
            setFocused(true);
            track(e.currentTarget);
          }}
          onBlur={() => setFocused(false)}
          onPaste={(e) => pasteImages(e, onImages)}
          onKeyDown={(e) => {
            const key = { key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing };
            if (open) {
              // Esc belongs to the list's Escape layer; Enter and Tab insert and never send.
              const move = pickerKey(key);
              if (move === "up" || move === "down") {
                e.preventDefault();
                const to = menuMove(items.length, active, move === "up" ? "ArrowUp" : "ArrowDown");
                setChoice({ key: tokenKey, index: to });
                return;
              }
              if (move === "pick") {
                e.preventDefault();
                pick(items[active]!);
                return;
              }
            }
            const action = composerKey(key, draft, disabled);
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
