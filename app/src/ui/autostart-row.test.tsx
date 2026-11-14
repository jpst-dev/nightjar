// "Iniciar com o Windows" in the "Janela" section, for each state of its store.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The voice modules define AudioWorkletNode subclasses at load; node has none.
vi.hoisted(() => {
  (globalThis as Record<string, unknown>).AudioWorkletNode ??= class {};
});

import { copy } from "../copy";
import type { AutostartView } from "./autostart-model";
import { AutostartRow } from "./VoiceSettings";

const html = (view: AutostartView) => renderToStaticMarkup(<AutostartRow view={view} onToggle={() => {}} />);
const ready = (over: Partial<Extract<AutostartView, { kind: "ready" }>> = {}): AutostartView => ({
  kind: "ready",
  on: true,
  busy: false,
  failed: null,
  ...over,
});
/** The switch's opening tag. */
const button = (markup: string) => markup.match(/<button[^>]*>/)?.[0] ?? "";

describe("AutostartRow", () => {
  it("shows the registry's state with its hint, enabled", () => {
    const on = html(ready());
    expect(on).toContain(copy.voiceSettings.autostart);
    expect(on).toContain(copy.voiceSettings.autostartHint);
    expect(on).toContain('class="toggle-row"');
    expect(button(on)).toContain('aria-checked="true"');
    expect(button(on)).not.toContain("disabled");
    expect(on).not.toContain(copy.voiceSettings.autostartFailed);
    expect(button(html(ready({ on: false })))).toContain('aria-checked="false"');
  });

  it("is dimmed and disabled outside an installed Nightjar, with the reason linked to the switch", () => {
    const off = html({ kind: "unavailable" });
    expect(off).toContain('class="toggle-row disabled"');
    expect(button(off)).toContain('disabled=""');
    expect(off).not.toContain(copy.voiceSettings.autostartHint);
    // Screen readers hear the reason on the switch itself.
    const described = button(off).match(/aria-describedby="([^"]+)"/)?.[1];
    expect(described).toBeTruthy();
    expect(off).toContain(`id="${described}">${copy.voiceSettings.autostartUnavailable}<`);
  });

  it("is disabled, not dimmed, while loading and while a change is in flight", () => {
    for (const view of [{ kind: "loading" } as const, ready({ busy: true })]) {
      const markup = html(view);
      expect(markup).toContain('class="toggle-row"');
      expect(button(markup)).toContain('disabled=""');
      expect(markup).toContain(copy.voiceSettings.autostartHint);
    }
    expect(button(html({ kind: "loading" }))).toContain('aria-checked="false"');
  });

  it("a failed change says so; a failed read says it could not read, never that a change failed", () => {
    const change = html(ready({ failed: "change" }));
    expect(change).toContain(copy.voiceSettings.autostartFailed);
    expect(change).not.toContain(copy.voiceSettings.autostartReadFailed);
    const read = html(ready({ on: false, failed: "read" }));
    expect(read).toContain(copy.voiceSettings.autostartReadFailed);
    expect(read).not.toContain(copy.voiceSettings.autostartFailed);
  });

  it("the texts", () => {
    expect(copy.voiceSettings.autostart).toBe("Iniciar com o Windows");
    expect(copy.voiceSettings.autostartHint).toBe("Abre escondido na bandeja quando você entra no Windows.");
    expect(copy.voiceSettings.autostartUnavailable).toBe("Só no Nightjar instalado.");
    expect(copy.voiceSettings.autostartFailed).toBe("Não foi possível mudar. Tente de novo.");
    expect(copy.voiceSettings.autostartReadFailed).toBe("Não foi possível saber se o Nightjar inicia com o Windows.");
  });
});
