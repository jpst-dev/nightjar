import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ShareSettings } from "@api/ShareSettings";
import { ShareDialog, startPrefs, type ShareDialogProps } from "./ShareDialog";

const share: ShareSettings = {
  codec: "av1",
  default_fps: 60,
  max_fps: 60,
  max_height: 1080,
  bitrate_kbps_30: 5000,
  bitrate_kbps_60: 8000,
};

const render = (over: Partial<ShareDialogProps> = {}) =>
  renderToStaticMarkup(
    <ShareDialog
      share={share}
      prefs={{ fps: 60, contentHint: "detail", includeAudio: true }}
      codec="av1"
      onCodec={() => {}}
      onStart={() => {}}
      onClose={() => {}}
      audioBlocked={false}
      {...over}
    />,
  );

const checkbox = (h: string) => /<input[^>]*type="checkbox"[^>]*>/.exec(h)?.[0] ?? "";

describe("ShareDialog audio while the server blocks receiving", () => {
  it("is a normal checked checkbox when not blocked", () => {
    const box = checkbox(render());
    expect(box).toContain('checked=""');
    expect(box).not.toContain("disabled");
  });

  it("shows the audio checkbox unchecked, disabled and explained", () => {
    const h = render({ audioBlocked: true });
    const box = checkbox(h);
    expect(box).not.toContain('checked=""');
    expect(box).toContain('disabled=""');
    expect(h).toContain('title="Silenciado no servidor"');
  });

  it("starts without audio whatever the saved choice", () => {
    expect(startPrefs({ fps: 60, contentHint: "detail", includeAudio: true }, true).includeAudio).toBe(false);
    expect(startPrefs({ fps: 60, contentHint: "detail", includeAudio: true }, false).includeAudio).toBe(true);
  });
});
