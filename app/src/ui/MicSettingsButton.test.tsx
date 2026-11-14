import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/mic-settings", () => ({ openMicSettings: vi.fn() }));

import { MicSettingsButton } from "./MicSettingsButton";

describe("MicSettingsButton", () => {
  it("renders_a_plain_tab_reachable_button", () => {
    expect(renderToStaticMarkup(<MicSettingsButton />)).toBe(
      '<button type="button" class="btn">Abrir configurações do Windows</button>',
    );
  });

  it("a_click_calls_onOpen", () => {
    const onOpen = vi.fn();
    const el = MicSettingsButton({ onOpen }) as ReactElement<{ onClick(): void }>;
    el.props.onClick();
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
