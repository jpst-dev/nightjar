import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { User } from "@api/index";
import type { Api } from "../lib/api";
import { CropEditor } from "./CropEditor";
import { ProfileDialog } from "./ProfileDialog";

const me = (over: Partial<User> = {}): User =>
  ({ id: 3, username: "cri", display_name: null, avatar: null, is_admin: false, server_muted: false, server_deafened: false, disabled: false, ...over }) as User;

const html = (u: User) => renderToStaticMarkup(<ProfileDialog api={{} as Api} me={u} serverUrl="https://s" onClose={() => {}} />);

describe("ProfileDialog", () => {
  it("shows the name field with the login hint and no Remover without a photo", () => {
    const h = html(me());
    expect(h).toContain("Nome de exibição");
    expect(h).toContain("Login: @cri · menções usam o login");
    expect(h).toContain("Trocar foto");
    expect(h).not.toContain(">Remover<");
    expect(h).toContain('maxLength="32"');
  });

  it("shows Remover and the current name and photo when there are some", () => {
    const h = html(me({ display_name: "Carlos", avatar: "a.webp" }));
    expect(h).toContain(">Remover<");
    expect(h).toContain('value="Carlos"');
    expect(h).toContain("https://s/files/a.webp");
  });
});

describe("CropEditor", () => {
  const bitmap = { width: 400, height: 300, close() {} } as ImageBitmap;
  const editor = (mask: "circle" | "rounded") =>
    renderToStaticMarkup(<CropEditor bitmap={bitmap} mask={mask} onCancel={() => {}} onSave={() => {}} />);

  it("draws on canvases, shaped by the mask class, with no inline style", () => {
    const circle = editor("circle");
    expect(circle).toContain("crop-view crop-circle");
    expect(circle.match(/<canvas/g)).toHaveLength(3);
    expect(circle).not.toContain("style=");
    expect(editor("rounded")).toContain("crop-view crop-rounded");
  });

  it("has a zoom range from 1 to 4 and the hint", () => {
    const h = editor("circle");
    expect(h).toContain('type="range"');
    expect(h).toContain('min="1"');
    expect(h).toContain('max="4"');
    expect(h).toContain("Zoom");
    expect(h).toContain("Arraste para posicionar");
  });
});
