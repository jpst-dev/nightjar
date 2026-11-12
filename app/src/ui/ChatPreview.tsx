import type { MessagePreview } from "@api/index";
import { openUrl } from "../chat/open-url";
import { copy } from "../copy";
import { imageSrc } from "./ChatImage";

/** What names the card for a screen reader: the title, else the site, else the URL. */
export function previewLabel(p: MessagePreview): string {
  return p.title || p.site || p.url;
}

/** A click on the card: the page opens in the system browser, never in the app. */
export function openPreview(p: MessagePreview): void {
  void openUrl(p.url);
}

/**
 * The preview card of a message's first link (plan 4e, D12): one button under the text. Its text is React text,
 * never markup. The thumbnail keeps its box on --screen; no `<img>` while the window is hidden.
 */
export function ChatPreview(props: {
  preview: MessagePreview;
  serverUrl: string;
  imagesHidden: boolean;
  tabIndex?: number;
}) {
  const { preview, serverUrl, imagesHidden, tabIndex } = props;
  return (
    <button
      type="button"
      className="chat-preview"
      aria-label={copy.chat.preview.open(previewLabel(preview))}
      tabIndex={tabIndex}
      onClick={() => openPreview(preview)}
    >
      <span className="chat-preview-text">
        {preview.site && <span className="chat-preview-site">{preview.site}</span>}
        {preview.title && <span className="chat-preview-title">{preview.title}</span>}
        {preview.description && <span className="chat-preview-desc">{preview.description}</span>}
      </span>
      {preview.image && (
        <span className="chat-preview-thumb">
          {!imagesHidden && (
            <img src={imageSrc(serverUrl, preview.image)} alt="" draggable={false} loading="lazy" decoding="async" />
          )}
        </span>
      )}
    </button>
  );
}
