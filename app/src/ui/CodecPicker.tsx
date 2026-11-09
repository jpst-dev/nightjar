import { useId } from "react";
import type { ShareCodec } from "@api/ShareCodec";
import type { ShareSettings } from "@api/ShareSettings";
import { copy } from "../copy";
import { codecOptions } from "../share/options";

/** Segmented AV1 / H.264 choice; the label of the server's default carries "(padrão)". */
export function CodecPicker({
  share,
  codec,
  onCodec,
}: {
  share: ShareSettings;
  codec: ShareCodec;
  onCodec(c: ShareCodec): void;
}) {
  const id = useId();
  return (
    <div className="seg" role="radiogroup" aria-labelledby={`${id}-l`}>
      <span id={`${id}-l`} className="sr-only">
        {copy.share.codec}
      </span>
      {codecOptions(share).map((o) => (
        <button
          key={o.codec}
          type="button"
          role="radio"
          aria-checked={codec === o.codec}
          onClick={() => {
            if (codec !== o.codec) onCodec(o.codec);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
