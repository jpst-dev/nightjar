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

describe("AutostartRow", () => {
  it("shows the registry's state with its hint", () => {
    const on = html({ kind: "ready", on: true, busy: false, failed: false });
    expect(on).toContain(copy.voiceSettings.autostart);
    expect(on).toContain(copy.voiceSettings.autostartHint);
    expect(on).toContain('aria-checked="true"');
    expect(on).not.toContain("disabled");
    expect(on).not.toContain(copy.voiceSettings.autostartFailed);
    expect(html({ kind: "ready", on: false, busy: false, failed: false })).toContain('aria-checked="false"');
  });

  it("is dimmed and disabled outside an installed Nightjar", () => {
    const off = html({ kind: "unavailable" });
    expect(off).toContain('class="toggle-row disabled"');
    expect(off).toContain("disabled=\"\"");
    expect(off).toContain(copy.voiceSettings.autostartUnavailable);
    expect(off).not.toContain(copy.voiceSettings.autostartHint);
  });

  it("says when a change failed", () => {
    expect(html({ kind: "ready", on: true, busy: false, failed: true })).toContain(copy.voiceSettings.autostartFailed);
  });

  it("while loading shows off, not dimmed", () => {
    const loading = html({ kind: "loading" });
    expect(loading).toContain('aria-checked="false"');
    expect(loading).toContain('class="toggle-row"');
  });

  it("the texts", () => {
    expect(copy.voiceSettings.autostart).toBe("Iniciar com o Windows");
    expect(copy.voiceSettings.autostartHint).toBe("Abre escondido na bandeja quando você entra no Windows.");
    expect(copy.voiceSettings.autostartUnavailable).toBe("Só no Nightjar instalado.");
    expect(copy.voiceSettings.autostartFailed).toBe("Não foi possível mudar. Tente de novo.");
  });
});
