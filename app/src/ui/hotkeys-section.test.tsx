// "Atalhos" in Voz e áudio: rows, texts and the accessible wiring (server render).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Server rendering needs a getServerSnapshot that VoiceSettings does not pass: read the client snapshot.
vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
}));
// The voice modules define AudioWorkletNode subclasses at load; node has none.
vi.hoisted(() => {
  (globalThis as Record<string, unknown>).AudioWorkletNode ??= class {};
});

import { copy } from "../copy";
import { createSettingsStore, defaultSettings, type Settings } from "../settings/settings";
import type { Hotkeys, HotkeysView } from "../voice/hotkeys";
import type { Ptt } from "../voice/ptt";
import type { Call, CallView } from "../voice/room";
import { VoiceSettings } from "./VoiceSettings";
import voiceSettingsSource from "./VoiceSettings.tsx?raw";

const vs = copy.voiceSettings;
const noop = () => {};

function render(opts: { settings?: Partial<Settings>; view?: Partial<HotkeysView>; hotkeys?: boolean } = {}): string {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  const settings = createSettingsStore(storage);
  settings.save({ ...defaultSettings, ...opts.settings });
  const call = {
    onChange: () => noop,
    current: { status: "connected", micProblem: null } as unknown as CallView,
    mic: null,
  } as unknown as Call;
  const ptt = {
    subscribe: () => noop,
    view: () => ({ enabled: false, keyName: null, talk: null, failed: false }),
  } as unknown as Ptt;
  const view: HotkeysView = { muteName: null, deafenName: null, failed: false, ...opts.view };
  const hotkeys = { subscribe: () => noop, view: () => view } as unknown as Hotkeys;
  return renderToStaticMarkup(
    <VoiceSettings
      call={call}
      settings={settings}
      ptt={ptt}
      hotkeys={opts.hotkeys === false ? null : hotkeys}
      onPreviewSound={noop}
    />,
  );
}

/** The id a row's label carries, found from its text. */
function labelId(html: string, text: string): string {
  const m = new RegExp(`<div id="([^"]+)">${text}</div>`).exec(html);
  expect(m, text).not.toBeNull();
  return m![1]!;
}

describe("Atalhos", () => {
  it("shows_both_rows_with_the_hint_only_with_a_controller", () => {
    const html = render();
    expect(html).toContain(`>${vs.groups.hotkeys}</h3>`);
    expect(html).toContain(vs.hotkeysHint);
    expect(html).toContain(vs.hotkeyMute);
    expect(html).toContain(vs.hotkeyDeafen);
    expect(render({ hotkeys: false })).not.toContain(vs.groups.hotkeys);
  });

  it("each_row_shows_its_key_and_remover_only_with_one", () => {
    const html = render({
      settings: { hotkeyMute: { kind: "key", vk: 0x7c } },
      view: { muteName: "F13" },
    });
    expect(html).toContain(">F13</kbd>");
    expect(html).toContain(`>${vs.hotkeyNoKey}</kbd>`);
    expect(html.split(`>${vs.hotkeyRemove}</button>`)).toHaveLength(2);
  });

  it("the_row_label_names_the_key_and_describes_the_buttons", () => {
    const html = render({ settings: { hotkeyMute: { kind: "key", vk: 0x7c } }, view: { muteName: "F13" } });
    for (const text of [vs.hotkeyMute, vs.hotkeyDeafen]) {
      const id = labelId(html, text);
      expect(html).toContain(`<kbd aria-labelledby="${id}" aria-live="polite">`);
      expect(html).toMatch(new RegExp(`<button type="button" class="btn"[^>]*aria-describedby="${id}"[^>]*>${vs.pttSetKey}<`));
    }
    const muteId = labelId(html, vs.hotkeyMute);
    expect(html).toMatch(new RegExp(`aria-describedby="${muteId}"[^>]*>${vs.hotkeyRemove}<`));
  });

  it("a_lost_hook_shows_the_banner_with_a_retry", () => {
    const html = render({ settings: { hotkeyMute: { kind: "key", vk: 0x7c } }, view: { failed: true } });
    expect(html).toContain(vs.hotkeysFailed);
    expect(render().includes(vs.hotkeysFailed)).toBe(false);
  });

  it("both_captures_refuse_a_key_in_use", () => {
    // "Apertar para falar" refuses a hotkey's key; a hotkey row refuses push-to-talk's and the other row's.
    expect(voiceSettingsSource).toContain('const owner = bindingOwner(settings.get(), binding, "ptt");');
    expect(voiceSettingsSource).toContain("const owner = bindingOwner(settings.get(), binding, slot);");
    expect(voiceSettingsSource.match(/setError\(copy\.voiceSettings\.keyInUse\(owner\)\);/g)).toHaveLength(2);
  });

  it("texts_are_the_spec_s", () => {
    expect(vs.groups.hotkeys).toBe("Atalhos");
    expect(vs.hotkeysHint).toBe(
      "Funcionam durante uma chamada, mesmo com um jogo ou outro programa na frente. A tecla também chega a esse programa: escolha uma que ele não use, como F13 a F24, o teclado numérico ou um botão lateral do mouse.",
    );
    expect(vs.hotkeyMute).toBe("Silenciar ou ligar o microfone");
    expect(vs.hotkeyDeafen).toBe("Desligar ou ligar o áudio");
    expect(vs.hotkeyNoKey).toBe("Nenhuma tecla");
    expect(vs.hotkeyRemove).toBe("Remover");
    expect(vs.hotkeysFailed).toBe("Os atalhos pararam de funcionar. Tente de novo.");
    expect(vs.keyInUse("ptt")).toBe("Essa tecla já é usada pelo apertar para falar. Escolha outra.");
    expect(vs.keyInUse("mute")).toBe("Essa tecla já é usada pelo atalho do microfone. Escolha outra.");
    expect(vs.keyInUse("deafen")).toBe("Essa tecla já é usada pelo atalho do áudio. Escolha outra.");
  });
});
