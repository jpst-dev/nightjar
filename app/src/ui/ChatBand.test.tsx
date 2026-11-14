import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import shellCss from "./shell.css?raw";
import { copy } from "../copy";
import {
  CallChatButton,
  ChatBand,
  ChatTitle,
  type CallBandControls,
  type ChatBandProps,
  type ChatTitleProps,
} from "./ChatBand";
import type { SidebarChannel, SidebarPerson } from "./shell-model";
import { Sidebar, type SidebarProps } from "./Sidebar";
import { Stage, type StageProps } from "./Stage";

// The drawings, as icons.tsx has them: the chat icon (a room's chat) and the # (a text channel).
const CHAT_PATH = '<path d="M4 5h16v11H9l-5 4z"></path>';
const HASH_PATH = '<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"></path>';

const person = (id: number, name: string, over: Partial<SidebarPerson> = {}): SidebarPerson => ({
  id,
  name,
  photo: null,
  screenSharing: false,
  speaking: false,
  micMuted: false,
  deafened: false,
  serverMuted: false, serverDeafened: false, localMuted: false,
  ...over,
});

const PEOPLE = [person(3, "bia"), person(2, "cri", { speaking: true }), person(4, "rafa", { micMuted: true })];

const band = (over: Pick<Partial<ChatBandProps>, "people"> = {}) =>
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

// The connection mark as it renders while connected: the dot, then the text in its own span (hidden on a narrow band).
const NET_OK =
  '<span role="status" class="net ok" title="Conectado"><i aria-hidden="true"></i><span class="net-text">Conectado</span></span>';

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
    expect(html).toContain(NET_OK);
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
  mentions: 0,
  muted: false,
  unread: false,
  ...over,
});

const sidebar = (over: Partial<SidebarProps> = {}) =>
  renderToStaticMarkup(
    <Sidebar
      channels={[channel(1, "Sala principal", { people: PEOPLE }), channel(2, "Jogatina")]}
      textChannels={[]}
      server={{ name: null, icon: null }}
      me={{ id: 1, name: "jp", photo: null, isAdmin: false, status: null, chosen: "online" }}
      location={{ text: "Fora de chamada", inCall: false }}
      audio={{ micMuted: false, deafened: false, mutedBeforeDeafen: false }}
      openChatId={null}
      onJoin={() => {}}
      onOpenChat={() => {}}
      onToggleMute={() => {}}
      onToggleDeafen={() => {}}
      onOpenSettings={() => {}}
      onOpenAdmin={() => {}}
      onSetMute={() => {}}
      onSetStatus={() => {}}
      onEditProfile={() => {}}
      call={null}
      openPersonId={null}
      onOpenPerson={() => {}}
      {...over}
    />,
  );

describe("Sidebar room rows", () => {
  it("sidebar_head_drags_the_window_and_admin_stays_a_button", () => {
    expect(sidebar()).toContain('<div class="side-head" data-tauri-drag-region="deep">');
    const html = sidebar({ me: { id: 1, name: "jp", photo: null, isAdmin: true, status: null, chosen: "online" } });
    expect(html).toMatch(/<button type="button" class="btn icon-btn"[^>]*aria-label="Administração"/);
  });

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

const stage = (chat: StageProps["chat"], over: Partial<StageProps> = {}) =>
  renderToStaticMarkup(
    <Stage
      inCall={false}
      channelName={null}
      status={{ text: "Conectado", tone: "ok" }}
      tiles={[]}
      error={null}
      dropText={null}
      notice={null}
      updateNotice={null}
      audio={{ micMuted: false, deafened: false, mutedBeforeDeafen: false }}
      pttKey={null}
      openPersonId={null}
      onOpenPerson={() => {}}
      onToggleMute={() => {}}
      onToggleDeafen={() => {}}
      onLeave={() => {}}
      share={{ kind: "start", disabled: true, label: "Compartilhar" }}
      onShareAction={() => {}}
      viewerNames={[]}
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
      onOpenSettings={() => {}}
      chat={chat}
      panel={null}
      corner={null}
      {...over}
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

// ---- the chat in a call ----

const AUDIO = { micMuted: false, deafened: false, mutedBeforeDeafen: false };

const callBand = (over: Partial<CallBandControls> = {}) =>
  renderToStaticMarkup(
    <ChatBand
      name="Sala principal"
      people={PEOPLE}
      status={{ text: "Conectado", tone: "ok" }}
      call={{
        audio: AUDIO,
        share: { kind: "start", disabled: false, label: "Compartilhar" },
        onToggleMute: () => {},
        onToggleDeafen: () => {},
        onShareAction: () => {},
        onLeave: () => {},
        chatLit: true,
        chatDot: false,
        chatCount: 0,
        onChat: () => {},
        ...over,
      }}
    />,
  );

/** The band's or the corner's chat button, as markup. */
const chatButton = (html: string) => /<button[^>]*data-call-chat="[^"]*"[^>]*>[\s\S]*?<\/button>/.exec(html)?.[0] ?? "";

describe("ChatBand in a call", () => {
  it("in_call_band_has_controls_and_a_lit_chat_button", () => {
    const html = callBand();
    expect(html).toContain("<h2>Sala principal</h2>");
    expect(html).toContain("3 na chamada");
    expect(count(html, /class="avatar avatar-md speaking"/g)).toBe(1);
    // No join and no X: those belong to the band out of a call.
    expect(html).not.toContain("Entrar na chamada");
    expect(html).not.toContain('aria-label="Fechar chat"');
    // Mic, audio, share, leave ("Sair", a label the minimum width drops), a separator, then the chat button.
    const mic = html.indexOf('aria-label="Silenciar microfone"');
    const audio = html.indexOf('aria-label="Desligar áudio"');
    const share = html.indexOf('aria-label="Compartilhar"');
    const leave = html.indexOf('aria-label="Sair da chamada"');
    const label = html.indexOf('<span class="band-leave-label">Sair</span>');
    const sep = html.indexOf("band-sep");
    const chat = html.indexOf("data-call-chat=");
    expect(mic).toBeGreaterThan(-1);
    for (const [a, b] of [
      [mic, audio],
      [audio, share],
      [share, leave],
      [leave, label],
      [label, sep],
      [sep, chat],
    ]) {
      expect(b).toBeGreaterThan(a!);
    }
    // Lit while my room's chat is open: pressed, the lit class, and no dot.
    const button = chatButton(html);
    expect(button).toContain('data-call-chat="band"');
    expect(button).toContain('aria-pressed="true"');
    expect(button).toMatch(/class="[^"]*\blit\b/);
    expect(button).toContain("Chat da sala");
    expect(button).not.toContain("chat-dot");
  });

  it("in_call_band_shows_my_live_share_as_its_menu", () => {
    const html = callBand({ share: { kind: "live" }, audio: { ...AUDIO, micMuted: true } });
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain("Compartilhando");
    expect(html).toContain('aria-label="Ligar microfone"');
  });

  it("band_chat_button_shows_the_dot_while_another_chat_is_open", () => {
    const html = chatButton(callBand({ chatLit: false, chatDot: true }));
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toMatch(/class="[^"]*\blit\b/);
    expect(html).toContain('class="chat-dot"');
    // The dot says so to a screen reader too.
    expect(html).toContain("Novas mensagens");
  });

  it("corner_button_shows_the_dot", () => {
    const corner = (dot: boolean) =>
      stage(null, {
        inCall: true,
        channelName: "Sala principal",
        corner: <CallChatButton place="corner" lit={false} dot={dot} count={0} onClick={() => {}} />,
      });
    const html = corner(true);
    // In the stage's head, after `.grow`: the top-right corner, with the perch screen and the dock as today.
    const head = /<header class="stage-head in-call">[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";
    expect(head.indexOf('data-call-chat="corner"')).toBeGreaterThan(head.indexOf('class="grow"'));
    expect(chatButton(html)).toContain('class="chat-dot"');
    expect(chatButton(html)).toContain('aria-pressed="false"');
    expect(html).toContain('class="dock"');
    expect(html).toContain('class="call-area"');
    expect(chatButton(corner(false))).not.toContain("chat-dot");
  });

  it("call_button_count", () => {
    const button = (count: number, dot: boolean, place: "band" | "corner" = "corner") =>
      chatButton(
        renderToStaticMarkup(<CallChatButton place={place} lit={false} dot={dot} count={count} onClick={() => {}} />),
      );
    // The count replaces the dot (callChatBadge never asks for both; the pill wins if it did).
    for (const dot of [false, true]) {
      const html = button(4, dot);
      expect(html).toContain('<span class="mention-count"><span aria-hidden="true">4</span>');
      expect(html).toContain('<span class="sr-only">4 menções</span>');
      expect(html).not.toContain("chat-dot");
      // Its name: the room's chat, then the count.
      expect(html.indexOf("Chat da sala")).toBeLessThan(html.indexOf("4 menções"));
    }
    expect(button(120, false)).toContain('<span aria-hidden="true">99+</span>');
    // No count: the 4a dot, as before.
    const dot = button(0, true);
    expect(dot).toContain('class="chat-dot"');
    expect(dot).not.toContain("mention-count");
    // On the band too, through its controls.
    const band = chatButton(callBand({ chatLit: false, chatDot: false, chatCount: 2 }));
    expect(band).toContain('<span aria-hidden="true">2</span>');
    expect(band).not.toContain("chat-dot");
  });

  it("in_call_chat_takes_the_stage_under_the_band_and_hides_the_dock", () => {
    const html = stage(
      { label: "Sala principal", band: <header className="chat-band in-call" />, view: <div className="chat-view" /> },
      { inCall: true, channelName: "Sala principal" },
    );
    expect(html).toContain('<header class="chat-band in-call"></header>');
    expect(html).toContain('<div class="stage-body with-chat"><div class="chat-view"></div></div>');
    // The call shrinks to the band: no head, no perch, no dock (mic and audio stay in the own-user bar).
    expect(html).not.toContain("stage-head");
    expect(html).not.toContain("call-area");
    expect(html).not.toContain('class="dock"');
  });

  it("another_rooms_title_row_has_its_name_and_an_x", () => {
    const html = renderToStaticMarkup(<ChatTitle title="Jogatina" variant="stage" xLabel="Fechar chat" onX={() => {}} />);
    expect(html).toContain("<h2>Jogatina</h2>");
    expect(html.indexOf("<svg")).toBeLessThan(html.indexOf("<h2>"));
    expect(html.indexOf('aria-label="Fechar chat"')).toBeGreaterThan(html.indexOf("<h2>"));
  });

  it("room_title_unchanged", () => {
    for (const variant of ["stage", "panel"] as const) {
      const html = renderToStaticMarkup(<ChatTitle title="Jogatina" variant={variant} xLabel="Fechar chat" onX={() => {}} />);
      // No icon given: the chat icon, as before; no kind and no connection mark.
      expect(html).toContain(CHAT_PATH);
      expect(html).not.toContain(HASH_PATH);
      expect(html).not.toContain('class="kind"');
      expect(html).not.toContain('role="status"');
    }
  });

  it("watching_a_share_puts_the_chat_in_the_panel_beside_the_video", () => {
    const watched = {
      id: 2,
      name: "cri",
      photo: null,
      watched: true,
      focused: true,
      isMe: false,
      sharing: true,
      audio: false,
    };
    const html = stage(null, {
      inCall: true,
      channelName: "Sala principal",
      shareCards: [watched],
      panel: { label: "Chat da sala", band: <header className="chat-band in-call" />, view: <div className="chat-view panel" /> },
    });
    expect(html).toContain('<header class="chat-band in-call"></header>');
    expect(html).not.toContain("stage-head");
    expect(html).not.toContain('class="dock"');
    // The video keeps the stage; the panel comes after it in one split.
    const split = html.indexOf('class="call-split watching with-panel"');
    const area = html.indexOf('class="call-area watching"');
    const panel = html.indexOf('<aside class="chat-panel" aria-label="Chat da sala"><div class="chat-view panel"></div></aside>');
    expect(split).toBeGreaterThan(-1);
    expect(area).toBeGreaterThan(split);
    expect(panel).toBeGreaterThan(area);
    // Minimized: the same split (the player never remounts), no panel, the head and the dock back.
    const min = stage(null, { inCall: true, channelName: "Sala principal", shareCards: [watched] });
    expect(min).toContain('class="call-split watching"');
    expect(min).not.toContain("chat-panel");
    expect(min).toContain("stage-head");
    expect(min).toContain('class="dock"');
  });
});

describe("a text channel's title row", () => {
  const textTitle = (over: Partial<ChatTitleProps> = {}) =>
    renderToStaticMarkup(
      <ChatTitle title="geral" variant="stage" icon="hash" xLabel={copy.chat.close} onX={() => {}} {...over} />,
    );

  it("text_title_out_of_call", () => {
    const html = textTitle({ kindLabel: copy.chat.textChannel, status: { text: "Conectado", tone: "ok" } });
    // The #, the name, "canal de texto", the connection mark, then the X (sketch frame 8).
    const icon = html.indexOf(HASH_PATH);
    const name = html.indexOf("<h2>geral</h2>");
    const kind = html.indexOf('<span class="kind">canal de texto</span>');
    const net = html.indexOf(NET_OK);
    const x = html.indexOf('aria-label="Fechar chat"');
    expect(icon).toBeGreaterThan(-1);
    for (const [a, b] of [
      [icon, name],
      [name, kind],
      [kind, net],
      [net, x],
    ]) {
      expect(b).toBeGreaterThan(a!);
    }
    expect(html).not.toContain(CHAT_PATH);
    // It heads the stage in the band's place.
    expect(html).toContain('class="chat-title stage head"');
    // The tone follows the connection, as on the band.
    expect(textTitle({ kindLabel: copy.chat.textChannel, status: { text: "Sem conexão", tone: "danger" } })).toContain(
      '<span role="status" class="net danger" title="Sem conexão"><i aria-hidden="true"></i><span class="net-text">Sem conexão</span></span>',
    );
    // A text channel has no call: no join and no people.
    expect(html).not.toContain("Entrar na chamada");
    expect(html).not.toContain("Entrar");
    expect(html).not.toContain("na chamada");
    expect(html).not.toContain("avatar");
    expect(html).not.toContain("band-roost");
  });

  it("text_title_under_band_and_in_panel", () => {
    for (const variant of ["stage", "panel"] as const) {
      const html = textTitle({ variant });
      expect(html).toContain(`class="chat-title ${variant}"`);
      expect(html).toContain(HASH_PATH);
      expect(html).not.toContain(CHAT_PATH);
      expect(html).toContain("<h2>geral</h2>");
      expect(html.indexOf('aria-label="Fechar chat"')).toBeGreaterThan(html.indexOf("<h2>geral</h2>"));
      // The band above already shows the connection: no kind and no mark here.
      expect(html).not.toContain('class="kind"');
      expect(html).not.toContain("canal de texto");
      expect(html).not.toContain('role="status"');
      expect(html).not.toContain("net ");
    }
  });
});

describe("Sidebar focus targets", () => {
  it("room_and_chat_buttons_carry_the_room_id", () => {
    const html = sidebar();
    expect(html).toMatch(/<button type="button" class="chan"[^>]*data-room="1"/);
    expect(html).toMatch(/<button type="button" class="btn icon-btn chan-chat"[^>]*data-room-chat="2"/);
  });
});

// ---- the panel layout's CSS (no layout engine here: the rules themselves are pinned) ----

/** The declarations of the rule whose selector list is exactly `selector`, as prop -> value. */
function cssRule(selector: string): Map<string, string> | null {
  const text = shellCss.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!sel!.split(",").some((s) => s.trim() === selector)) continue;
    return new Map(
      body!
        .split(";")
        .map((d) => d.split(":").map((x) => x.trim()))
        .filter((d) => d.length >= 2 && d[0] !== "")
        .map(([p, ...v]) => [p!, v.join(":")]),
    );
  }
  return null;
}

const PANEL_GRID = ".call-split.with-panel .share-grid.split";

describe("the connection mark on a narrow band", () => {
  it("narrow_band_keeps_only_the_dot_while_connected", () => {
    // Visually hidden (like .sr-only), never display:none: role="status" still reads "Conectado".
    const hidden = cssRule(".chat-band .net.ok .net-text");
    expect(hidden?.get("position")).toBe("absolute");
    expect(hidden?.get("clip-path")).toBe("inset(50%)");
    expect(hidden?.get("display")).toBeUndefined();
    // Only inside the band's narrow container query (the one that already shortens "Entrar" and "Sair").
    const text = shellCss.replace(/\/\*[\s\S]*?\*\//g, "");
    const at = text.indexOf(".chat-band .net.ok .net-text");
    const query = text.lastIndexOf("@container", at);
    expect(text.slice(query, text.indexOf("{", query)).trim()).toBe("@container chat-band (max-width: 760px)");
    expect(text.slice(query, at)).not.toMatch(/\n\}/);
    // A problem's text is never hidden.
    expect(cssRule(".chat-band .net-text")).toBeNull();
    expect(cssRule(".chat-band .net.danger .net-text")).toBeNull();
  });
});

describe("the rail under the video while the panel is open", () => {
  it("the_main_video_fills_its_row_across_the_whole_grid", () => {
    const main = cssRule(`${PANEL_GRID} .share-slot.main`);
    expect(main).not.toBeNull();
    // Placed by row only: with an auto column the containing block spans the grid's padding edges, not the
    // auto-fill tracks (which leave up to a track of blank space on the right).
    // Both row lines: "1" alone is "1 / auto" for an absolute child, and auto is the bottom padding edge,
    // so the video would run down over the rail rows.
    expect(main!.get("grid-row")).toBe("1 / 2");
    expect(main!.get("grid-column")).toBe("auto");
    expect(main!.get("inset")).toBe("0");
    expect([...main!.values()].some((v) => /\/\s*-1/.test(v))).toBe(false);
    expect(main!.has("grid-area")).toBe(false);
  });

  it("rail_slots_wrap_into_rows_under_the_video", () => {
    // No fixed row for the rail: a fixed row would put extra slots in implicit columns past the area.
    const slot = cssRule(`${PANEL_GRID} .share-slot`);
    expect(slot === null || !slot.has("grid-row")).toBe(true);
    // The first row is taken by a spacer over every column, so the rail's slots auto-place from row 2 and wrap.
    const spacer = cssRule(`${PANEL_GRID}::before`);
    expect(spacer?.get("grid-row")).toBe("1");
    expect(spacer?.get("grid-column")).toBe("1 / -1");
    const grid = cssRule(PANEL_GRID);
    expect(grid?.get("grid-template-columns")).toBe("repeat(auto-fill, 208px)");
    // The video row never drops below 315 px (16:9 of the spec's 560 px minimum width); past that the rail
    // rows scroll inside the area instead of squashing the video or spilling out of it.
    expect(grid?.get("grid-template-rows")).toBe("minmax(315px, 1fr)");
    expect(grid?.get("overflow-y")).toBe("auto");
    expect(grid?.get("grid-auto-flow") ?? "row").toBe("row");
  });
});

describe("the people toggle's places", () => {
  const TOGGLE = (
    <button type="button" data-people-toggle="">
      P
    </button>
  );
  const MARK = "data-people-toggle";

  it("stage_head_has_it_before_the_corner_in_a_call_and_alone_out_of_one", () => {
    const corner = <button type="button" data-call-chat="corner" />;
    const inCall = stage(null, { inCall: true, channelName: "Sala", peopleToggle: TOGGLE, corner });
    expect(inCall.indexOf(MARK)).toBeGreaterThan(-1);
    expect(inCall.indexOf(MARK)).toBeLessThan(inCall.indexOf("data-call-chat"));
    expect(inCall.indexOf(MARK)).toBeGreaterThan(inCall.indexOf('class="grow"'));
    const out = stage(null, { peopleToggle: TOGGLE });
    expect(out.indexOf(MARK)).toBeGreaterThan(out.indexOf('class="grow"'));
    expect(stage(null)).not.toContain(MARK);
    expect(stage(null, { peopleToggle: null })).not.toContain(MARK);
  });

  it("band_out_of_a_call_has_it_before_join", () => {
    const html = renderToStaticMarkup(
      <ChatBand
        name="Sala principal"
        people={PEOPLE}
        status={{ text: "Conectado", tone: "ok" }}
        peopleToggle={TOGGLE}
        onJoin={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html.indexOf(MARK)).toBeGreaterThan(-1);
    expect(html.indexOf(MARK)).toBeLessThan(html.indexOf("Entrar na chamada"));
    expect(band()).not.toContain(MARK);
  });

  it("band_in_a_call_has_it_before_the_chat_button", () => {
    const html = renderToStaticMarkup(
      <ChatBand
        name="Sala"
        people={PEOPLE}
        status={{ text: "Conectado", tone: "ok" }}
        peopleToggle={TOGGLE}
        call={{
          audio: AUDIO,
          share: { kind: "start", disabled: false, label: "Compartilhar" },
          onToggleMute: () => {},
          onToggleDeafen: () => {},
          onShareAction: () => {},
          onLeave: () => {},
          chatLit: true,
          chatDot: false,
          chatCount: 0,
          onChat: () => {},
        }}
      />,
    );
    expect(html.indexOf(MARK)).toBeGreaterThan(html.indexOf("band-sep"));
    expect(html.indexOf(MARK)).toBeLessThan(html.indexOf("data-call-chat="));
  });

  it("text_title_has_it_before_the_x_whenever_given", () => {
    const withStatus = renderToStaticMarkup(
      <ChatTitle
        title="geral"
        variant="stage"
        icon="hash"
        status={{ text: "Conectado", tone: "ok" }}
        peopleToggle={TOGGLE}
        xLabel="Fechar chat"
        onX={() => {}}
      />,
    );
    expect(withStatus.indexOf(MARK)).toBeGreaterThan(withStatus.indexOf("Conectado"));
    expect(withStatus.indexOf(MARK)).toBeLessThan(withStatus.indexOf('aria-label="Fechar chat"'));
    const noStatus = renderToStaticMarkup(
      <ChatTitle title="geral" variant="stage" peopleToggle={TOGGLE} xLabel="Fechar chat" onX={() => {}} />,
    );
    expect(noStatus).toContain(MARK);
    expect(noStatus.indexOf(MARK)).toBeLessThan(noStatus.indexOf('aria-label="Fechar chat"'));
  });

  it("text_title_in_a_call_has_the_kind_no_status_and_my_chat_button_before_the_x", () => {
    const html = renderToStaticMarkup(
      <ChatTitle
        title="geral"
        variant="stage"
        icon="hash"
        kindLabel={copy.chat.textChannel}
        peopleToggle={TOGGLE}
        callChat={<CallChatButton place="band" lit={false} dot count={0} onClick={() => {}} />}
        xLabel="Fechar chat"
        onX={() => {}}
      />,
    );
    expect(html).toContain('class="chat-title stage head"');
    const kind = html.indexOf(copy.chat.textChannel);
    const toggle = html.indexOf(MARK);
    const chat = html.indexOf("data-call-chat=");
    const x = html.indexOf('aria-label="Fechar chat"');
    expect(kind).toBeGreaterThan(-1);
    expect(kind).toBeLessThan(toggle);
    expect(toggle).toBeLessThan(chat);
    expect(chat).toBeLessThan(x);
    expect(html).not.toContain('role="status"');
  });

  it("room_band_in_a_call_has_no_status_and_my_chat_button_before_the_x", () => {
    const html = renderToStaticMarkup(
      <ChatBand
        name="Sala principal"
        people={PEOPLE}
        callChat={<CallChatButton place="band" lit={false} dot count={0} onClick={() => {}} />}
        onJoin={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).not.toContain('class="net');
    const join = html.indexOf("band-join");
    const chat = html.indexOf("data-call-chat=");
    const x = html.indexOf("band-x");
    expect(join).toBeGreaterThan(-1);
    expect(join).toBeLessThan(chat);
    expect(chat).toBeLessThan(x);
  });

  it("the_split_renders_the_people_column_after_the_chat_panel_slot", () => {
    const html = stage(null, {
      inCall: true,
      channelName: "Sala",
      peopleSplit: <aside className="people-col in-split" />,
    });
    expect(html).toContain('<aside class="people-col in-split"></aside></div>');
    expect(stage(null, { inCall: true, channelName: "Sala" })).not.toContain("people-col");
  });
});

describe("the rail under the video while the people column is in the split", () => {
  it("the_split_gets_with_people_only_with_the_column", () => {
    const withCol = stage(null, {
      inCall: true,
      channelName: "Sala",
      peopleSplit: <aside className="people-col in-split" />,
    });
    expect(withCol).toContain("call-split with-people");
    expect(stage(null, { inCall: true, channelName: "Sala" })).not.toContain("with-people");
  });

  it("shares_the_with_panel_rail_rules_in_one_selector_list", () => {
    const people = ".call-split.with-people .share-grid.split";
    for (const tail of ["", "::before", " .share-flow", " .share-slot.main"]) {
      expect(cssRule(`${PANEL_GRID}${tail}`)).not.toBeNull();
      expect(cssRule(`${people}${tail}`)).toEqual(cssRule(`${PANEL_GRID}${tail}`));
    }
    expect(cssRule(people)?.get("grid-template-rows")).toBe("minmax(315px, 1fr)");
  });
});

describe("share viewers in the dock", () => {
  const live = { kind: "live" } as unknown as StageProps["share"];
  const over = (viewerNames: string[], share = live) => ({ inCall: true, channelName: "Sala", share, viewerNames });

  it("shows an eye with the count and the names while my share is live", () => {
    const html = stage(null, over(["Ana", "Bia"]));
    expect(html).toMatch(/<span class="viewers" title="Assistindo: Ana, Bia" aria-label="Assistindo: Ana, Bia">/);
    expect(html).toMatch(/<\/svg>2<\/span>/);
  });

  it("keeps the mic and audio text in a label the narrow dock can hide", () => {
    const html = stage(null, over(["Ana"]));
    expect(html).toContain(`<span class="btn-label">${copy.stage.dock.mic}</span>`);
    expect(html).toContain(`<span class="btn-label">${copy.stage.dock.audio}</span>`);
  });

  it("shows nothing without viewers or without a live share", () => {
    expect(stage(null, over([]))).not.toContain('class="viewers"');
    const idle = { kind: "start", disabled: false, label: "Compartilhar" } as StageProps["share"];
    expect(stage(null, over(["Ana"], idle))).not.toContain('class="viewers"');
  });
});

describe("Stage locks", () => {
  const teaser = {
    id: 2, name: "ana", photo: null, watched: false, focused: false, isMe: false, sharing: true, audio: false,
  };
  const inCallStage = (over: Partial<StageProps>) =>
    stage(null, { inCall: true, channelName: "Sala", shareCards: [teaser], ...over });

  it("dock mic and audio buttons stay in the Tab order but announce the server lock", () => {
    const h = inCallStage({ audio: { micMuted: true, deafened: true, mutedBeforeDeafen: false, micLocked: true, audioLocked: true } });
    const mic = /<button[^>]*title="Silenciado no servidor"[^>]*>/.exec(h)?.[0] ?? "";
    const aud = /<button[^>]*title="Áudio desativado no servidor"[^>]*>/.exec(h)?.[0] ?? "";
    for (const tag of [mic, aud]) {
      expect(tag).toContain('aria-disabled="true"');
      expect(tag).not.toMatch(/\sdisabled(=|\s|>)/);
    }
  });

  it("Assistir is disabled with the server tooltip while receiving is blocked", () => {
    const blocked = inCallStage({ receiveBlocked: true });
    const tag = /<button[^>]*>(?=Assistir)/.exec(blocked)?.[0] ?? "";
    expect(tag).toContain('disabled=""');
    expect(tag).toContain('title="Áudio desativado no servidor"');
    const open = /<button[^>]*>(?=Assistir)/.exec(inCallStage({}))?.[0] ?? "";
    expect(open).not.toContain("disabled");
  });
});

describe("Stage rejoin banner", () => {
  it("the_rejoin_banner_has_a_cancel_button", () => {
    const html = stage(null, { rejoin: { text: "Voltando", onCancel: () => {} } });
    expect(html).toContain('role="status"');
    expect(html).toContain("Voltando");
    expect(html).toContain(">Cancelar</button>");
    expect(stage(null)).not.toContain("Cancelar");
  });
});
