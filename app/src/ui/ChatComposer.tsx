import type { User } from "@api/index";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type Ref } from "react";
import { IMAGE_TYPES } from "../chat/image-file";
import {
  insertMention,
  keepClosed,
  mentionAt,
  moveChoice,
  pickerView,
  type PickerItem,
  type PickerView,
} from "../chat/mention-picker";
import { copy } from "../copy";
import { photoUrl } from "../state/people";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import { useEscapeLayer } from "./layers";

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

/**
 * What a key does in the message field: with the `@` list open, its keys first ("up", "down", "pick": Enter and
 * Tab insert and never send; Esc is the list's Escape layer, so "default" here); else `composerKey`.
 */
export function fieldKey(
  e: KeyLike,
  open: boolean,
  text: string,
  disabled: boolean,
): "up" | "down" | "pick" | "send" | "block" | "default" {
  if (open) {
    const move = pickerKey(e);
    if (move === "close") return "default";
    if (move !== null) return move;
  }
  return composerKey(e, text, disabled);
}

/** The field's combobox attributes for the list `listId`, open (`view`) or closed. */
export function pickerAria(
  listId: string,
  view: PickerView | null,
): {
  "aria-autocomplete": "list";
  "aria-expanded": boolean;
  "aria-controls"?: string;
  "aria-activedescendant"?: string;
} {
  return view === null
    ? { "aria-autocomplete": "list", "aria-expanded": false }
    : {
        "aria-autocomplete": "list",
        "aria-expanded": true,
        "aria-controls": listId,
        "aria-activedescendant": `${listId}-${view.active}`,
      };
}

/** The token `@todos` inserts: the server's word, not the list's label. */
const EVERYONE = "todos";

/**
 * The `@` list above the composer (sketch "Menções"): people, then a separator and "todos". The focus stays in
 * the field, which points at the active option (`aria-activedescendant`); options are `{id}-{index}`. Mounted only
 * while open, so its Escape layer exists only then: Esc closes the list, not the chat. The pointer moving over an
 * option makes it the active one (`onActive`), so the one highlight is always the option Enter picks; the active
 * option is kept in view when the options scroll.
 */
export function MentionPicker({
  items,
  active,
  onPick,
  onActive,
  onClose,
  id,
  serverUrl,
}: {
  items: PickerItem[];
  serverUrl: string;
  active: number;
  onPick(item: PickerItem): void;
  onActive(index: number): void;
  onClose(): void;
  id: string;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  const escape = useCallback(() => close.current(), []);
  useEscapeLayer(escape);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelectorAll('[role="option"]')[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const m = copy.chat.mentions;
  const people = items.some((item) => item.kind === "user");
  const option = (item: PickerItem, i: number) => ({
    id: `${id}-${i}`,
    role: "option",
    "aria-selected": i === active,
    className: i === active ? "mention-picker-item sel" : "mention-picker-item",
    // The field keeps the focus (and the caret) through a click.
    onMouseDown: (e: { preventDefault(): void }) => e.preventDefault(),
    // Move, not enter: an option scrolled under a still pointer does not take the keyboard's choice.
    onMouseMove: () => {
      if (i !== active) onActive(i);
    },
    onClick: () => onPick(item),
  });
  return (
    <div className="mention-picker">
      <div ref={listRef} className="mention-picker-list" role="listbox" id={id} aria-label={m.group}>
        {people && (
          <div className="mention-picker-label" aria-hidden="true">
            {m.group}
          </div>
        )}
        {items.map((item, i) =>
          item.kind === "user" ? (
            <div key={`u${item.id}`} {...option(item, i)}>
              <Avatar id={item.id} name={item.shown} size="sm" photo={photoUrl(serverUrl, item.avatar)} />
              <span className="mention-picker-name">
                {item.shown !== item.username && `${item.shown} · `}
                <span className="mention-picker-login">@{item.username}</span>
              </span>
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

/** A request from the person menu's "Mencionar": each new `seq` inserts `@login ` once. */
export type MentionRequest = { login: string; seq: number };

/** The parts of the text field `applyMention` uses. */
export type MentionField = { selectionEnd: number; focus(): void };

/**
 * A "Mencionar" not seen yet (`seen` is the last `seq` handled): `@login ` goes in at the field's caret and the field
 * takes the focus. Returns the `seq` now seen and where the caret goes (null when nothing was inserted).
 */
export function applyMention(
  field: MentionField | null,
  seen: number | null,
  mention: MentionRequest | undefined,
  draft: string,
  onDraft: (text: string) => void,
): { seen: number | null; caret: number | null } {
  if (mention === undefined || mention.seq === seen) return { seen: mention?.seq ?? seen, caret: null };
  const next = mentionAt(draft, Math.min(field?.selectionEnd ?? draft.length, draft.length), mention.login);
  onDraft(next.text);
  field?.focus();
  return { seen: mention.seq, caret: next.caret };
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
  /** For the people's photos in the `@` list. */
  serverUrl: string;
  /** In a call in any room: "na chamada" in the `@` list. */
  inCall(id: number): boolean;
  /** "Mencionar" from the person menu: each new `seq` inserts `@login ` at the caret and focuses the field. */
  mention?: MentionRequest;
};

/**
 * The message field: Enter sends, Shift+Enter breaks the line; grows to five lines, then scrolls. The + at its
 * left opens the file picker for images; pasting images sends them too. Typing `@` (plan 4d, D8) opens the list
 * of people above it while the caret sits in that token and something matches; it closes when the field loses the
 * focus, and Esc closes it for that token.
 */
export function ChatComposer(props: ChatComposerProps) {
  const { place, draft, onDraft, onSend, onImages, notice, disabled, inputRef } = props;
  const { users, meId, inCall, serverUrl } = props;
  const pickerRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const listId = useId();
  // The `@` list's state (`PickerField` without the draft); `pickerView` derives the list from it.
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState<number | null>(null);
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const [choice, setChoice] = useState({ key: "", index: 0 });
  // Where the caret goes once the field shows an inserted mention.
  const nextCaret = useRef<number | null>(null);

  const view = pickerView({ draft, caret, focused, closedAt, choice }, users, meId, inCall);

  useLayoutEffect(() => {
    const at = nextCaret.current;
    if (at === null) return;
    nextCaret.current = null;
    fieldRef.current?.setSelectionRange(at, at);
  });

  // "Mencionar": a request from before this composer mounted (another chat's) is already seen.
  const { mention } = props;
  const mentionSeen = useRef(mention?.seq ?? null);
  const mentionDraft = useRef({ draft, onDraft });
  mentionDraft.current = { draft, onDraft };
  useEffect(() => {
    const { draft: text, onDraft: set } = mentionDraft.current;
    const r = applyMention(fieldRef.current, mentionSeen.current, mention, text, set);
    mentionSeen.current = r.seen;
    if (r.caret !== null) {
      nextCaret.current = r.caret;
      setCaret(r.caret);
    }
  }, [mention]);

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
    setClosedAt(keepClosed(el.value, at, closedAt));
  };

  const pick = (item: PickerItem) => {
    if (view === null) return;
    const name = item.kind === "user" ? item.username : EVERYONE;
    const next = insertMention(draft, view.caret, view.start, name);
    nextCaret.current = next.caret;
    setCaret(next.caret);
    onDraft(next.text);
  };

  const count = charCount(draft);
  const counter = counterLabel(count);
  const label = copy.chat.placeholder(place);
  return (
    <div className="chat-composer-wrap">
      {view && (
        <MentionPicker
          items={view.items}
          active={view.active}
          id={listId}
          serverUrl={serverUrl}
          onPick={pick}
          onActive={(index) => setChoice({ key: view.key, index })}
          onClose={() => setClosedAt(view.start)}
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
          {...pickerAria(listId, view)}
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
            const action = fieldKey(key, view !== null, draft, disabled);
            if (action === "default") return;
            e.preventDefault();
            if (action === "send") onSend(draft.trim());
            else if (view !== null && (action === "up" || action === "down")) setChoice(moveChoice(view, action));
            else if (view !== null && action === "pick") pick(view.items[view.active]!);
          }}
        />
        {counter && <span className={`chat-counter${count > MAX_CHARS ? " over" : ""}`}>{counter}</span>}
      </div>
    </div>
  );
}
