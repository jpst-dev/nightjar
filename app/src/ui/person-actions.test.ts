import { describe, expect, it } from "vitest";
import { personActions } from "./person-actions";

function fakeApi(fail = false) {
  const calls: [string, unknown][] = [];
  return {
    calls,
    api: {
      post: <T>(path: string, body?: unknown): Promise<T> => {
        calls.push([path, body]);
        return fail ? Promise.reject({ kind: "http", status: 409, code: "not_in_voice" }) : Promise.resolve(undefined as T);
      },
    },
  };
}

describe("personActions", () => {
  it("server mute and server deafen post one flag each", async () => {
    const { calls, api } = fakeApi();
    const a = personActions(api);
    await a.setServerMuted(4, true);
    await a.setServerDeafened(4, false);
    expect(calls).toEqual([
      ["/api/users/4/voice-moderation", { server_muted: true }],
      ["/api/users/4/voice-moderation", { server_deafened: false }],
    ]);
  });

  it("move posts the room, disconnect posts no body", async () => {
    const { calls, api } = fakeApi();
    const a = personActions(api);
    await a.move(4, 30);
    await a.disconnect(4);
    expect(calls).toEqual([
      ["/api/users/4/voice-move", { channel_id: 30 }],
      ["/api/users/4/voice-disconnect", undefined],
    ]);
  });

  it("a refused action rejects", async () => {
    const { api } = fakeApi(true);
    await expect(personActions(api).disconnect(4)).rejects.toMatchObject({ code: "not_in_voice" });
  });
});
