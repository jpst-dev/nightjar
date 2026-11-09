import { describe, expect, it } from "vitest";
import type { ShareSettings } from "@api/ShareSettings";
import type { StorageLike } from "../settings/settings";
import {
  codecOptions,
  contentHintEnabled,
  effectiveCodec,
  encodingFor,
  fpsOptions,
  initialFps,
  loadSharePrefs,
  resolveSharePrefs,
  saveSharePrefs,
} from "./options";

function fakeStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const server: ShareSettings = {
  codec: "av1",
  default_fps: 60,
  max_fps: 60,
  max_height: 1080,
  bitrate_kbps_30: 5000,
  bitrate_kbps_60: 8000,
};

describe("share options", () => {
  it("ceiling_disables_60_with_reason", () => {
    const opts = fpsOptions({ ...server, max_fps: 30 });
    expect(opts).toEqual([
      { fps: 30, enabled: true, reason: null },
      { fps: 60, enabled: false, reason: "o servidor permite até 30 fps" },
    ]);
    expect(fpsOptions(server).every((o) => o.enabled)).toBe(true);
  });

  it("remembered_above_lowered_ceiling_falls_back", () => {
    expect(initialFps({ ...server, max_fps: 30 }, 60)).toBe(30);
  });

  it("remembered_choice_wins_within_ceiling", () => {
    expect(initialFps(server, 30)).toBe(30);
  });

  it("no_memory_uses_server_default", () => {
    expect(initialFps(server, null)).toBe(60);
  });

  it("default_above_ceiling_is_clamped", () => {
    expect(initialFps({ ...server, default_fps: 60, max_fps: 30 }, null)).toBe(30);
  });

  it("codec_setting_overrides_server", () => {
    expect(effectiveCodec("h264", server)).toBe("h264");
  });

  it("codec_null_uses_server", () => {
    expect(effectiveCodec(null, { ...server, codec: "h264" })).toBe("h264");
    expect(effectiveCodec(null, server)).toBe("av1");
  });

  it("default_label_follows_server_codec", () => {
    expect(codecOptions({ ...server, codec: "h264" })).toEqual([
      { codec: "av1", label: "AV1" },
      { codec: "h264", label: "H.264 (padrão)" },
    ]);
    expect(codecOptions(server)).toEqual([
      { codec: "av1", label: "AV1 (padrão)" },
      { codec: "h264", label: "H.264" },
    ]);
  });

  it("encoding_uses_bitrate_per_fps", () => {
    expect(encodingFor(server, 30)).toEqual({ maxFramerate: 30, maxBitrate: 5_000_000 });
    expect(encodingFor(server, 60)).toEqual({ maxFramerate: 60, maxBitrate: 8_000_000 });
  });

  it("share_prefs_are_per_user", () => {
    const st = fakeStorage();
    saveSharePrefs(st, 1, { fps: 30, contentHint: "motion", includeAudio: true });
    saveSharePrefs(st, 2, { fps: 60, contentHint: "detail", includeAudio: false });
    expect(loadSharePrefs(st, 1)).toEqual({ fps: 30, contentHint: "motion", includeAudio: true });
    expect(loadSharePrefs(st, 2)).toEqual({ fps: 60, contentHint: "detail", includeAudio: false });
    expect(loadSharePrefs(st, 3)).toEqual({});
    st.setItem("share-prefs.v1", JSON.stringify({ "1": { fps: 45, contentHint: "x", includeAudio: true } }));
    expect(loadSharePrefs(st, 1)).toEqual({ includeAudio: true });
    st.setItem("share-prefs.v1", "{bad");
    expect(loadSharePrefs(st, 1)).toEqual({});
  });
});


describe("resolveSharePrefs", () => {
  it("applies_defaults_to_missing_values", () => {
    expect(resolveSharePrefs(server, {})).toEqual({
      fps: initialFps(server, null),
      contentHint: "detail",
      includeAudio: false,
    });
  });

  it("keeps_stored_values_but_clamps_fps_to_the_server_ceiling", () => {
    const low = { ...server, max_fps: 30 };
    expect(resolveSharePrefs(low, { fps: 60, contentHint: "motion", includeAudio: true })).toEqual({
      fps: 30,
      contentHint: "motion",
      includeAudio: true,
    });
  });
});

describe("contentHintEnabled", () => {
  it("av1_forces_motion_so_the_choice_is_off", () => {
    // livekit-client forces contentHint "motion" for AV1 screen shares (L1T3).
    expect(contentHintEnabled("av1")).toBe(false);
    expect(contentHintEnabled("h264")).toBe(true);
  });
});
