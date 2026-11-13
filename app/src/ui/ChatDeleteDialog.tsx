import type { Message, User } from "@api/index";
import { useEffect, useRef, useState } from "react";
import { dayLabel, timeLabel } from "../chat/timeline";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { ChatImage, imageSrc } from "./ChatImage";
import { authorName } from "./ChatMessage";
import { photoUrl } from "../state/people";
import { trapTab, useEscapeLayer } from "./layers";

export type ChatDeleteDialogProps = {
  message: Message;
  author: User | undefined;
  /** The text under the title: "na sala" for a room, "no canal" for a text channel (`chatHeading`). */
  deleteBody: string;
  /** Prefixes the message image's path. */
  serverUrl: string;
  /** The window is minimized or in the tray: the image keeps its box but is not drawn. */
  imagesHidden: boolean;
  /** Must be stable (it is the dialog's Escape layer). */
  onCancel(): void;
  /** Resolves to an error text, or null once deleted. */
  onConfirm(): Promise<string | null>;
  /** For the "Hoje às 21:05" label; defaults to the current time. */
  now?: Date;
};

/** The quote's image: smaller than the list's. */
const QUOTE_BOX = { width: 240, height: 180 };

/**
 * "Apagar mensagem?" with the message quoted (its image too). Same modal behaviour as the other dialogs, except the
 * focus on close: the opener ("Apagar" in the row's action bar) is hidden by then, so ChatView puts the focus back.
 */
export function ChatDeleteDialog(props: ChatDeleteDialogProps) {
  const { message, author, onCancel, onConfirm, now } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEscapeLayer(onCancel);

  useEffect(() => {
    cancelRef.current?.focus();
    const onFocusIn = (e: FocusEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) cancelRef.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    const failed = await onConfirm();
    setBusy(false);
    setError(failed);
  };

  const t = copy.chat.confirmDelete;
  const name = authorName(author, message.author_id);
  const at = new Date(message.created_at * 1000);
  return (
    <div
      className="scrim"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        className="dialog chat-delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-delete-title"
        onKeyDown={(e) => {
          if (dialogRef.current) trapTab(dialogRef.current, e);
        }}
      >
        <header>
          <h2 id="chat-delete-title">{t.title}</h2>
        </header>
        <section>
          <p>{props.deleteBody}</p>
          <div className="chat-quote">
            <Avatar id={message.author_id} name={name} photo={photoUrl(props.serverUrl, author?.avatar)} />
            <div className="chat-body">
              <div className="chat-meta">
                <span className="chat-who">{name}</span>
                <time dateTime={at.toISOString()}>{copy.chat.at(dayLabel(at, now ?? new Date()), timeLabel(at))}</time>
              </div>
              {message.body !== "" && <div className="chat-text">{message.body}</div>}
              {message.image && (
                <ChatImage
                  src={imageSrc(props.serverUrl, message.image)}
                  width={message.image.width}
                  height={message.image.height}
                  alt={copy.chat.image.alt(name)}
                  hidden={props.imagesHidden}
                  fit={QUOTE_BOX}
                />
              )}
            </div>
          </div>
          {error && (
            <p className="chat-dialog-error" role="alert">
              {error}
            </p>
          )}
        </section>
        <div className="dialog-actions">
          <button ref={cancelRef} type="button" className="btn" onClick={onCancel}>
            {t.cancel}
          </button>
          <button type="button" className="btn btn-danger-solid" disabled={busy} onClick={() => void confirm()}>
            {t.confirm}
          </button>
        </div>
      </div>
    </div>
  );
}
