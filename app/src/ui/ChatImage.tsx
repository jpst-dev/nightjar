import type { MessageImage } from "@api/index";
import { fitBox } from "../chat/image-file";
import { copy } from "../copy";
import { Icon } from "./icons";

/** The largest an image is drawn in the message list (sketch "Imagem na conversa e envio em andamento"). */
export const INLINE_BOX = { width: 400, height: 300 };

/** Where a message's image loads from (D1 = A): the server's own URL, so the HTTP cache keeps it. */
export function imageSrc(serverUrl: string, image: MessageImage): string {
  return serverUrl + image.url;
}

export type ChatImageProps = {
  src: string;
  /** The image's own size; the box is fitted from it, keeping the ratio. */
  width: number;
  height: number;
  alt: string;
  /** No `<img>` while true (the window is minimized or in the tray): the box stays, nothing is decoded or animated. */
  hidden: boolean;
  /** My image still uploading, 0–1: drawn faded with "Enviando… n %", the bar and the X. */
  progress?: number;
  onCancel?: () => void;
  /** Makes the image a button that opens the viewer. */
  onOpen?: () => void;
  /** The largest box; the message list's by default. */
  fit?: { width: number; height: number };
  /** The button's tab order (the message list's roving tab stop). */
  tabIndex?: number;
};

/**
 * An image in its own ratio, inside a box reserved before it loads (`--screen` until then), so the list never
 * jumps. GIFs animate, the native `<img>` behaviour; not dragged back into the chat as a file.
 */
export function ChatImage(props: ChatImageProps) {
  const { src, width, height, alt, hidden, progress, onCancel, onOpen, fit, tabIndex } = props;
  const max = fit ?? INLINE_BOX;
  const box = fitBox(width, height, max.width, max.height);
  // The width and the ratio, not a fixed height: in a narrower column `max-width: 100%` keeps the shape.
  const style = { width: `${box.width}px`, aspectRatio: `${box.width} / ${box.height}` };
  const img = hidden ? null : <img src={src} alt={alt} draggable={false} loading="lazy" decoding="async" />;

  if (progress !== undefined) {
    const percent = Math.round(progress * 100);
    return (
      <div className="chat-img uploading" style={style}>
        {img}
        <div className="chat-img-up">
          <span>{copy.chat.image.sending(percent)}</span>
          <span className="chat-img-bar" aria-hidden="true">
            <i style={{ width: `${percent}%` }} />
          </span>
          <button
            type="button"
            className="chat-img-x"
            aria-label={copy.chat.image.cancel}
            tabIndex={tabIndex}
            onClick={onCancel}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </div>
    );
  }
  if (onOpen) {
    return (
      <button type="button" className="chat-img" aria-label={alt} tabIndex={tabIndex} style={style} onClick={onOpen}>
        {img}
      </button>
    );
  }
  return (
    <div className="chat-img" style={style}>
      {img}
    </div>
  );
}
