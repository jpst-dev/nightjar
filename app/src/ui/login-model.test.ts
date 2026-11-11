import { describe, expect, it, vi } from "vitest";
import type { SetupStatus } from "@api/SetupStatus";
import { createSetupCheck, serverLabel } from "./login-model";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ok: SetupStatus = { needs_first_user: false } as SetupStatus;

describe("createSetupCheck", () => {
  it("dedupes checks of one address that overlap (blur + submit)", async () => {
    const d = deferred<SetupStatus>();
    const get = vi.fn(() => d.promise);
    const c = createSetupCheck(get);
    const blur = c.check("https://a");
    const submit = c.check("https://a");
    expect(get).toHaveBeenCalledTimes(1);
    d.resolve(ok);
    expect(await blur).toBe(ok);
    expect(await submit).toBe(ok);
  });

  it("caches a successful check for the same address", async () => {
    const get = vi.fn(async () => ok);
    const c = createSetupCheck(get);
    await c.check("https://a");
    await c.check("https://a");
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("asks again after a failure, after forget, and for another address", async () => {
    const get = vi.fn().mockRejectedValueOnce({ kind: "unreachable" }).mockResolvedValue(ok);
    const c = createSetupCheck(get);
    await expect(c.check("https://a")).rejects.toEqual({ kind: "unreachable" });
    await c.check("https://a");
    expect(get).toHaveBeenCalledTimes(2);
    c.forget();
    await c.check("https://a");
    expect(get).toHaveBeenCalledTimes(3);
    await c.check("https://b");
    expect(get).toHaveBeenCalledTimes(4);
    expect(get).toHaveBeenLastCalledWith("https://b");
  });

  it("forget during a check makes the next one ask again", async () => {
    const d = deferred<SetupStatus>();
    const get = vi.fn().mockReturnValueOnce(d.promise).mockResolvedValue(ok);
    const c = createSetupCheck(get);
    const first = c.check("https://a");
    c.forget();
    const second = c.check("https://a");
    expect(get).toHaveBeenCalledTimes(2);
    d.resolve(ok);
    await Promise.all([first, second]);
    await c.check("https://a");
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe("serverLabel", () => {
  it("shows the host of a saved address", () => {
    expect(serverLabel("https://meu-pc.tailnet.ts.net")).toBe("meu-pc.tailnet.ts.net");
  });

  it("keeps the port", () => {
    expect(serverLabel("http://127.0.0.1:3100")).toBe("127.0.0.1:3100");
  });

  it("returns anything unparsable as it is", () => {
    expect(serverLabel("meu pc")).toBe("meu pc");
    expect(serverLabel("meu-pc:3100")).toBe("meu-pc:3100");
  });
});
