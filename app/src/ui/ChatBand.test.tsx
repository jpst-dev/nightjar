import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatBand, type ChatBandProps } from "./ChatBand";
import type { SidebarChannel, SidebarPerson } from "./shell-model";
import { Sidebar, type SidebarProps } from "./Sidebar";
import { Stage, type StageProps } from "./Stage";

const person = (id: number, name: string, over: Partial<SidebarPerson> = {}): SidebarPerson => ({
  id,
  name,
  screenSharing: false,
  speaking: false,
  micMuted: false,
  deafened: false,
  ...over,
});

const PEOPLE = [person(3, "bia"), person(2, "cri", { speaking: true }), person(4, "rafa", { micMuted: true })];

const band = (over: Partial<ChatBandProps> = {}) =>
  renderToStaticMarkup(
    <ChatBand
      name="Sala principal"
      people={PEOPLE}
      status={{ text: "Conectado", tone: "ok" }}
      onJoin={() => {}}
      onClose={() => {}}
      {...over}
    />,
  );

const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

describe("ChatBand out of a call", () => {
  it("band_shows_room_people_and_join", () => {
    const html = band();
    expect(html).toContain("<h2>Sala principal</h2>");
    expect(html).toContain("3 na chamada");
    // One avatar per person, the speaking ring on the one speaking, names for screen readers.
    expect(count(html, /class="avatar avatar-md/g)).toBe(3);
    expect(count(html, /class="avatar avatar-md speaking"/g)).toBe(1);
    for (const name of ["bia", "cri", "rafa"]) expect(html).toContain(`<span class="sr-only">${name}</span>`);
    expect(html).toContain('aria-label="microfone desligado"');
    // The connection, as the stage head shows it.
    expect(html).toContain('<span role="status" class="net ok"><i aria-hidden="true"></i>Conectado</span>');
    // Join (with the short label for the minimum width), a separator, then the X.
    const join = html.indexOf("Entrar na chamada");
    const short = html.indexOf(">Entrar<");
    const sep = html.indexOf("band-sep");
    const x = html.indexOf('aria-label="Fechar chat"');
    expect(join).toBeGreaterThan(-1);
    expect(short).toBeGreaterThan(join);
    expect(sep).toBeGreaterThan(short);
    expect(x).toBeGreaterThan(sep);
  });

  it("an_empty_room_shows_no_count_and_no_people", () => {
    const html = band({ people: [] });
    expect(html).not.toMatch(/\d+ na chamada/);
    expect(html).not.toContain("avatar");
    expect(html).toContain("Entrar na chamada");
  });
});

const channel = (id: number, name: string, over: Partial<SidebarChannel> = {}): SidebarChannel => ({
  id,
  name,
  here: false,
  people: [],
  ...over,
});

const sidebar = (over: Partial<SidebarProps> = {}) =>
  renderToStaticMarkup(
    <Sidebar
      channels={[channel(1, "Sala principal", { people: PEOPLE }), channel(2, "Jogatina")]}
      me={{ id: 1, name: "jp", isAdmin: false }}
      location={{ text: "Fora de chamada", inCall: false }}
      audio={{ micMuted: false, deafened: false, mutedBeforeDeafen: false }}
      openChatId={null}
      onJoin={() => {}}
      onOpenChat={() => {}}
      onToggleMute={() => {}}
      onToggleDeafen={() => {}}
      onOpenSettings={() => {}}
      onOpenAdmin={() => {}}
      {...over}
    />,
  );

describe("Sidebar room rows", () => {
  it("room_row_has_a_chat_button_after_the_room_button", () => {
    const html = sidebar();
    for (const name of ["Sala principal", "Jogatina"]) {
      const room = html.indexOf(`title="Entrar em ${name}"`);
      const chat = html.indexOf(`aria-label="Abrir chat de ${name}"`);
      expect(room).toBeGreaterThan(-1);
      // After the room button (Tab reaches the room first), and before the people under the row.
      expect(chat).toBeGreaterThan(room);
    }
    expect(count(html, /<button type="button" class="btn icon-btn chan-chat"/g)).toBe(2);
    expect(html.indexOf('aria-label="Abrir chat de Sala principal"')).toBeLessThan(html.indexOf('class="people"'));
  });

  it("the_open_chats_row_is_marked_and_its_button_is_not_lit", () => {
    const closed = sidebar();
    expect(closed).not.toContain("chan-row open");
    const html = sidebar({ openChatId: 2 });
    expect(count(html, /class="chan-row open"/g)).toBe(1);
    expect(html.indexOf('class="chan-row open"')).toBeGreaterThan(html.indexOf("Sala principal"));
    // The button looks the same open or closed.
    const button = (h: string) =>
      /<button type="button" class="btn icon-btn chan-chat"[^>]*aria-label="Abrir chat de Jogatina"[^>]*>/.exec(h)?.[0];
    expect(button(html)).toBe(button(closed));
  });
});

const stage = (chat: StageProps["chat"]) =>
  renderToStaticMarkup(
    <Stage
      inCall={false}
      channelName={null}
      status={{ text: "Conectado", tone: "ok" }}
      tiles={[]}
      error={null}
      dropText={null}
      notice={null}
      audio={{ micMuted: false, deafened: false, mutedBeforeDeafen: false }}
      pttKey={null}
      getVolume={() => 100}
      onVolume={() => {}}
      onToggleMute={() => {}}
      onToggleDeafen={() => {}}
      onLeave={() => {}}
      share={{ kind: "start", disabled: true, label: "Compartilhar" }}
      onShareAction={() => {}}
      shareAudioMissing={false}
      onRestartShare={() => {}}
      shareCards={[]}
      shareTracks={new Map()}
      windowHidden={false}
      previewTrack={null}
      getShareVolume={() => 100}
      onShareVolume={() => {}}
      onWatch={() => {}}
      onUnwatch={() => {}}
      onFocusShare={() => {}}
      detachedId={null}
      onDetach={() => {}}
      onStats={() => {}}
      home={{ kind: "no-rooms", isAdmin: false }}
      onJoin={() => {}}
      onOpenAdmin={() => {}}
      chat={chat}
    />,
  );

describe("Stage with a room's chat out of a call", () => {
  it("out_of_call_chat_takes_the_stage_with_its_band", () => {
    const home = stage(null);
    expect(home).toContain('class="stage-head"');
    expect(home).toContain('class="stars"');
    const html = stage({
      label: "Jogatina",
      band: <header className="chat-band" />,
      view: <div className="chat-view" />,
    });
    expect(html).toContain('aria-label="Jogatina"');
    expect(html).toContain('<header class="chat-band"></header>');
    expect(html).toContain('<div class="stage-body with-chat"><div class="chat-view"></div></div>');
    // The band replaces the head (one connection status), and the chat replaces the out-of-call screen.
    expect(html).not.toContain("stage-head");
    expect(html).not.toContain("stars");
    expect(html).not.toContain(home.slice(home.indexOf('<div class="stage-body">')));
  });
});
