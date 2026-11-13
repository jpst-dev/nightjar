import type { Message, User } from "@api/index";
import { useEffect, useRef } from "react";
import { dayLabel, timeLabel } from "../chat/timeline";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { authorName } from "./ChatMessage";
import { Icon } from "./icons";
import { trapTab, useEscapeLayer } from "./layers";

export type ChatImageViewerProps = {
  src: string;
  /**
   * The image's own size (the message's), as the `<img>`'s attributes: the ratio before it decodes. The CSS
   * (`width/height: auto`, `max-*: 100%`) wins, so it draws at its natural size, capped by the box.
   */
  width: number;
  height: number;
  author: User | undefined;
  authorId: number;
  /** The author's profile photo URL, if any. */
  photo?: string | null;
  /** Seconds since the epoch. */
  at: number;
  /** Must be stable (it is the viewer's Escape layer). */
  onClose(): void;
  /** The window is minimized or in the tray: the viewer stays open but draws no image. */
  hidden: boolean;
  /** For the "Hoje às 21:20" label; defaults to the current time. */
  now?: Date;
};

/**
 * The message whose image the viewer shows, or undefined when it must close: the message was deleted (or is gone
 * in a reload), or it has no image. An edit leaves it open.
 */
export function viewerOpenFor<M extends Pick<Message, "id" | "image">>(
  messages: readonly M[],
  viewingId: number | null,
): M | undefined {
  if (viewingId === null) return undefined;
  const found = messages.find((m) => m.id === viewingId);
  return found?.image ? found : undefined;
}

/**
 * The image over the whole window (sketch "Visualizador de imagem"): who sent it and when on top, the X in the
 * corner, "Esc fecha" below. Modal like the dialogs: `aria-modal` makes the chat's Esc yield, its own layer takes
 * the Escape first, Tab stays on the X. ChatView puts the focus back on the message's row when it closes.
 */
export function ChatImageViewer(props: ChatImageViewerProps) {
  const { src, width, height, author, authorId, at, onClose, hidden, now } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeLayer(onClose);

  useEffect(() => {
    closeRef.current?.focus();
    const onFocusIn = (e: FocusEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) closeRef.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  const name = authorName(author, authorId);
  const when = new Date(at * 1000);
  return (
    <div
      ref={rootRef}
      className="viewer"
      role="dialog"
      aria-modal="true"
      aria-label={copy.chat.image.alt(name)}
      onKeyDown={(e) => {
        if (rootRef.current) trapTab(rootRef.current, e);
      }}
    >
      <div className="viewer-top">
        <Avatar id={authorId} name={name} size="sm" photo={props.photo} />
        <span className="viewer-who">{name}</span>
        <time className="viewer-when" dateTime={when.toISOString()}>
          {copy.chat.at(dayLabel(when, now ?? new Date()), timeLabel(when))}
        </time>
        <button ref={closeRef} type="button" className="viewer-close" aria-label={copy.chat.image.close} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="viewer-stage">
        <div className="viewer-img">
          {hidden ? null : (
            <img
              src={src}
              width={width}
              height={height}
              alt={copy.chat.image.alt(name)}
              draggable={false}
              decoding="async"
            />
          )}
        </div>
      </div>
      <div className="viewer-hint">{copy.chat.image.escCloses}</div>
    </div>
  );
}
