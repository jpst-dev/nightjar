// The "Abrir configurações do Windows" button where it is wired: the stage notice and the "Voz e áudio" meter area.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/mic-settings", () => ({ openMicSettings: vi.fn() }));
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
import { createSettingsStore } from "../settings/settings";
import type { MicProblem } from "../voice/mic-problem";
import type { Call, CallView } from "../voice/room";
import { Stage, type StageProps } from "./Stage";
import { VoiceSettings } from "./VoiceSettings";

const BUTTON = copy.shell.openMicSettings;
const noop = () => {};

function stage(notice: string): string {
  const p = {
    inCall: true,
    channelName: "Sala",
    status: { text: "Conectado", tone: "ok" },
    tiles: [],
    error: null,
    dropText: null,
    rejoin: null,
    notice,
    updateNotice: null,
    audio: { micMuted: false, deafened: false },
    pttKey: null,
    openPersonId: null,
    viewerNames: [],
    shareAudioMissing: false,
    shareCards: [],
    shareTracks: new Map(),
    windowHidden: false,
    previewTrack: null,
    getShareVolume: () => 100,
    detachedId: null,
    chat: { label: "Chat", band: <div className="band" />, view: <div className="view" /> },
    panel: null,
    corner: null,
  } as unknown as StageProps;
  // Every callback is a no-op.
  const props = new Proxy(p, { get: (t, k) => (k in t ? t[k as keyof StageProps] : noop) });
  return renderToStaticMarkup(<Stage {...props} />);
}

function voiceSettings(problem: MicProblem): string {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  const call = {
    onChange: () => noop,
    current: { status: "connected", micProblem: problem } as unknown as CallView,
    mic: null,
  } as unknown as Call;
  return renderToStaticMarkup(
    <VoiceSettings call={call} settings={createSettingsStore(storage)} ptt={null} onPreviewSound={noop} />,
  );
}

describe("mic settings wiring", () => {
  it("stage_notice_offers_the_button_only_when_blocked", () => {
    expect(stage(copy.stage.listenOnly.blocked)).toContain(BUTTON);
    expect(stage(copy.stage.listenOnly.missing)).not.toContain(BUTTON);
  });

  it("voice_settings_meter_offers_the_button_only_when_blocked", () => {
    expect(voiceSettings("blocked")).toContain(BUTTON);
    expect(voiceSettings("missing")).not.toContain(BUTTON);
  });
});
