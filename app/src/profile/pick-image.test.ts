import { describe, expect, it, vi } from "vitest";
import { MAX_IMAGE_BYTES } from "../chat/image-file";
import { pickImage } from "./pick-image";

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const u32be = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
/** A PNG header (signature + IHDR start) claiming w x h; the rest is not needed to read the size. */
const png = (w: number, h: number) =>
  new Blob([Uint8Array.from([...PNG_SIG, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32be(w), ...u32be(h), 8, 6, 0, 0, 0])]);

const file = (blob: Blob, type: string, size = blob.size): File =>
  ({ type, size, name: "x", slice: (a?: number, b?: number) => blob.slice(a, b) }) as unknown as File;

describe("pickImage", () => {
  it("refuses other types", async () => {
    const decode = vi.fn();
    expect(await pickImage(file(new Blob(["x"]), "application/pdf"), decode)).toEqual({ error: "type" });
    // The name says png, the bytes say nothing known.
    expect(await pickImage(file(new Blob([new Uint8Array(32)]), "image/png"), decode)).toEqual({ error: "type" });
    expect(decode).not.toHaveBeenCalled();
  });

  it("refuses over the byte limit", async () => {
    const decode = vi.fn();
    expect(await pickImage(file(png(10, 10), "image/png", MAX_IMAGE_BYTES + 1), decode)).toEqual({ error: "size" });
    expect(decode).not.toHaveBeenCalled();
  });

  it("refuses over the pixel limit before decoding", async () => {
    const decode = vi.fn();
    expect(await pickImage(file(png(10000, 5001), "image/png"), decode)).toEqual({ error: "pixels" });
    expect(decode).not.toHaveBeenCalled();
  });

  it("decodes a fine image and reports a decode failure", async () => {
    const bitmap = { width: 10, height: 10, close() {} };
    expect(await pickImage(file(png(10, 10), "image/png"), async () => bitmap)).toEqual({ bitmap });
    expect(
      await pickImage(file(png(10, 10), "image/png"), async () => {
        throw new Error("bad");
      }),
    ).toEqual({ error: "decode" });
  });
});
