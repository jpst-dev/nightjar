import type { Message, User } from "@api/index";
import { memo, useCallback, useRef, useState } from "react";
import { splitLinks } from "../chat/links";
import { mentionsMe, splitMentions } from "../chat/mentions";
import { openUrl } from "../chat/open-url";
import { timeLabel, type Pending, type Row } from "../chat/timeline";
import { copy } from "../copy";
import { photoUrl, shownName } from "../state/people";
import { Avatar } from "./Avatar";
import { charCount, composerKey, MAX_CHARS } from "./ChatComposer";
import { ChatImage, imageSrc } from "./ChatImage";
import { ChatPreview } from "./ChatPreview";
import { Icon } from "./icons";
import { useEscapeLayer } from "./layers";

export type MessageRow = Extract<Row, { kind: "message" }>;
export type PendingRow = Extract<Row, { kind: "pending" }>;

/** The author's shown name (display name, else login), or "#{id}" for an author this client does not know. */
export function authorName(author: User | undefined, id: number): string {
  return author ? shownName(author) : `#${id}`;
}

/** A failed send: no reason → "Não foi enviada" with a retry; a 4xx reason → the reason, discard only. */
export function failActions(p: Pending): { reason: string; retry: boolean } {
  return p.error === undefined ? { reason: copy.chat.failed, retry: true } : { reason: p.error, retry: false };
}

/**
 * What saving an edit does: nothing when too long or blank (blank is fine for a message with an image, D4),
 * cancel when unchanged, else save.
 */
export function editDecision(text: string, original: string, hasImage = false): "save" | "cancel" | "none" {
  const count = charCount(text);
  if ((count === 0 && !hasImage) || count > MAX_CHARS) return "none";
  return text.trim() === original.trim() ? "cancel" : "save";
}

export type StoredMention = (name: string) => { me: boolean } | null;

/**
 * The mentions the server stored for `m`, by name as written (without the `@`, any case): its users by their
 * current name (`nameOf`, active users only), `me` for mine; `todos` when it mentions everyone, which includes me.
 */
export function storedMentions(m: Message, meId: number, nameOf: (id: number) => string | null): StoredMention {
  return (name) => {
    const n = name.toLowerCase();
    if (n === "todos") return m.mentions_everyone === true ? { me: true } : null;
    const id = (m.mentions ?? []).find((id) => nameOf(id)?.toLowerCase() === n);
    return id === undefined ? null : { me: id === meId };
  };
}

/** A text piece with its stored mentions as tokens: `.at`, and `.at.me` for me and `@todos`. */
function TextWithMentions({ text, stored }: { text: string; stored: StoredMention }) {
  return (
    <>
      {splitMentions(text, stored).map((piece, i) =>
        piece.kind === "text" ? (
          piece.text
        ) : (
          <span key={i} className={piece.me ? "at me" : "at"}>
            {piece.text}
          </span>
        ),
      )}
    </>
  );
}

/**
 * Message text as React text nodes, with links that open in the system browser (never navigation). `tabIndex`
 * -1 keeps the links out of the tab order (a row that is not the list's tab stop). With `stored`, the mentions it
 * knows are styled in the text between links (never inside one).
 */
export function MessageText({ text, tabIndex, stored }: { text: string; tabIndex?: number; stored?: StoredMention }) {
  return (
    <>
      {splitLinks(text).map((piece, i) =>
        piece.kind === "text" ? (
          stored ? (
            <TextWithMentions key={i} text={piece.text} stored={stored} />
          ) : (
            piece.text
          )
        ) : (
          <a
            key={i}
            className="chat-link"
            href={piece.href}
            rel="noreferrer"
            tabIndex={tabIndex}
            onClick={(e) => {
              e.preventDefault();
              void openUrl(piece.href);
            }}
            onAuxClick={(e) => e.preventDefault()}
          >
            {piece.text}
          </a>
        ),
      )}
    </>
  );
}

function EditBox({
  original,
  hasImage,
  onSave,
  onCancel,
}: {
  original: string;
  hasImage: boolean;
  /** Resolves to an error text, or null once saved. */
  onSave(text: string): Promise<string | null>;
  onCancel(): void;
}) {
  const [text, setText] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  const escape = useCallback(() => cancel.current(), []);
  useEscapeLayer(escape);

  const save = async () => {
    if (busy) return;
    const decision = editDecision(text, original, hasImage);
    if (decision === "cancel") onCancel();
    if (decision !== "save") return;
    setBusy(true);
    const failed = await onSave(text.trim());
    setBusy(false);
    setError(failed);
  };

  const hint = copy.chat.editHint;
  return (
    <div className="chat-editbox">
      <textarea
        className="chat-editfield"
        rows={1}
        value={text}
        aria-label={copy.chat.edit}
        autoFocus
        onFocus={(e) => {
          const end = e.currentTarget.value.length;
          e.currentTarget.setSelectionRange(end, end);
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          const action = composerKey(
            { key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing },
            text,
            busy,
            hasImage,
          );
          if (action === "default") return;
          e.preventDefault();
          if (action === "send") void save();
        }}
      />
      <div className="chat-hint">
        {hint.saveKey}{" "}
        <button type="button" className="chat-textbtn" onClick={() => void save()}>
          {hint.save}
        </button>{" "}
        · {hint.cancelKey}{" "}
        <button type="button" className="chat-textbtn" onClick={onCancel}>
          {hint.cancel}
        </button>
      </div>
      {error && (
        <div className="chat-hint chat-err" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export type ChatMessageProps = {
  row: MessageRow | PendingRow;
  /** For a pending row: me. Undefined: an author this client does not know. */
  author: User | undefined;
  /** My user id: a mention of me (or `@todos`) by someone else tints the row. */
  meId: number;
  /** An active user's name, null for an unknown or disabled one: the stored mentions are styled by name. */
  nameOf(id: number): string | null;
  mine: boolean;
  /** Mine, or I am an admin. */
  canDelete: boolean;
  editing: boolean;
  /** The list's one Tab stop (ChatView picks it); other rows, with their links and buttons, are out of the tab order. */
  tabStop: boolean;
  /** Prefixes a message image's path. */
  serverUrl: string;
  /** The window is minimized or in the tray: images keep their box but are not drawn. */
  imagesHidden: boolean;
  onEdit(): void;
  /** Resolves to an error text, or null once saved. */
  onEditSave(text: string): Promise<string | null>;
  onEditCancel(): void;
  onDelete(): void;
  onRetry(): void;
  onDiscard(): void;
  /** The X on my image still uploading. */
  onCancel(): void;
  /** A click on a message's image: the viewer. */
  onOpenImage(): void;
};

function sameRow(a: MessageRow | PendingRow, b: MessageRow | PendingRow): boolean {
  if (a === b) return true;
  if (a.key !== b.key || a.first !== b.first) return false;
  if (a.kind === "message") return b.kind === "message" && a.message === b.message;
  return b.kind === "pending" && a.pending === b.pending;
}

/**
 * The memo's test: the row by its key, grouping and message (or pending send) object, which the timeline keeps
 * across lists; every other prop by identity (ChatView keeps one set of callbacks per row).
 */
export function sameMessageProps(a: ChatMessageProps, b: ChatMessageProps): boolean {
  const keys = Object.keys(a) as (keyof ChatMessageProps)[];
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => (k === "row" ? sameRow(a.row, b.row) : Object.is(a[k], b[k])));
}

/**
 * One message row. A group's first row carries the avatar, name and time; the others keep their time in the
 * avatar's gutter, shown on hover. The row is focusable (by Tab only while it is the tab stop; the arrows move
 * between rows, ChatView's): its actions show on hover and on focus inside it.
 * Where the focus goes when the editor closes is ChatView's (it finds the row by `data-key`). Memoized: a render
 * of the chat (a keystroke in the composer, the call's speaking ring) skips the rows that did not change.
 */
export const ChatMessage = memo(function ChatMessage(props: ChatMessageProps) {
  const { row, author, mine, canDelete, editing, tabStop } = props;
  const message = row.kind === "message" ? row.message : null;
  const pending = row.kind === "pending" ? row.pending : null;
  const authorId = message ? message.author_id : (author?.id ?? 0);
  const name = authorName(author, authorId);
  const at = new Date((message ? message.created_at : pending!.createdAt) * 1000);
  const time = <time dateTime={at.toISOString()}>{timeLabel(at)}</time>;
  const body = message ? message.body : pending!.body;
  const edited = message?.edited_at != null;
  const sending = pending?.state === "sending";
  const fail = pending?.state === "failed" ? failActions(pending) : null;
  const disabled = author?.disabled === true;
  const actions = message !== null && !editing && (mine || canDelete);
  const inner = tabStop ? undefined : -1;
  const { meId, nameOf } = props;
  const stored = message ? storedMentions(message, meId, nameOf) : undefined;
  const mention = message !== null && mentionsMe(message, meId);

  const cls = ["chat-msg", row.first && "first", pending?.state, disabled && "disabled", mention && "mention"]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={cls} data-key={row.key} tabIndex={tabStop ? 0 : -1}>
      {row.first ? <Avatar id={authorId} name={name} photo={photoUrl(props.serverUrl, author?.avatar)} /> : <span className="chat-gut">{time}</span>}
      <div className="chat-body">
        {row.first && (
          <div className="chat-meta">
            <span className="chat-who" title={author ? `@${author.username}` : undefined}>
              {name}
            </span>
            {disabled && <span className="chat-gone">{copy.chat.disabledAccount}</span>}
            {time}
          </div>
        )}
        {editing && message ? (
          <EditBox
            original={message.body}
            hasImage={message.image != null}
            onSave={props.onEditSave}
            onCancel={props.onEditCancel}
          />
        ) : (
          (body !== "" || edited || sending) && (
            <div className="chat-text">
              <MessageText text={body} tabIndex={inner} stored={stored} />
              {edited && <span className="chat-edited">{copy.chat.edited}</span>}
              {sending && <span className="chat-sending">{copy.chat.sending}</span>}
            </div>
          )
        )}
        {message?.image && (
          <ChatImage
            src={imageSrc(props.serverUrl, message.image)}
            width={message.image.width}
            height={message.image.height}
            alt={copy.chat.image.alt(name)}
            hidden={props.imagesHidden}
            tabIndex={inner}
            onOpen={props.onOpenImage}
          />
        )}
        {pending?.image && (
          <ChatImage
            src={pending.image.localUrl}
            width={pending.image.width}
            height={pending.image.height}
            alt={copy.chat.image.alt(name)}
            hidden={props.imagesHidden}
            tabIndex={inner}
            progress={pending.state === "uploading" ? pending.image.progress : undefined}
            onCancel={props.onCancel}
          />
        )}
        {message?.preview && (
          <ChatPreview
            preview={message.preview}
            serverUrl={props.serverUrl}
            imagesHidden={props.imagesHidden}
            tabIndex={inner}
          />
        )}
        {fail && (
          <div className="chat-fail">
            <span className="chat-err">
              <Icon name="alert" size={14} />
              {fail.reason}
            </span>
            {fail.retry && (
              <>
                <span aria-hidden="true">·</span>
                <button type="button" className="chat-textbtn" tabIndex={inner} onClick={props.onRetry}>
                  {copy.chat.retry}
                </button>
              </>
            )}
            <span aria-hidden="true">·</span>
            <button type="button" className="chat-textbtn" tabIndex={inner} onClick={props.onDiscard}>
              {copy.chat.discard}
            </button>
          </div>
        )}
      </div>
      {actions && (
        <div className="chat-acts">
          {mine && (
            <button
              type="button"
              className="chat-act"
              aria-label={copy.chat.edit}
              tabIndex={inner}
              onClick={props.onEdit}
            >
              <Icon name="edit" size={16} />
            </button>
          )}
          <button
            type="button"
            className="chat-act danger"
            aria-label={copy.chat.delete}
            tabIndex={inner}
            onClick={props.onDelete}
          >
            <Icon name="trash" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}, sameMessageProps);
