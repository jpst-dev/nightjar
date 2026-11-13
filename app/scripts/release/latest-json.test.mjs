import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { latestJson, readSignature } from "./latest-json.mjs";

const url =
  "https://github.com/jpst-dev/nightjar-releases/releases/download/v0.2.0/Nightjar_0.2.0_x64-setup.exe";

describe("latestJson", () => {
  it("builds the manifest the updater reads", () => {
    expect(latestJson({ version: "0.2.0", signature: "SIG", url, pubDate: "2026-11-20T12:00:00Z" })).toEqual({
      version: "0.2.0",
      pub_date: "2026-11-20T12:00:00Z",
      platforms: { "windows-x86_64": { signature: "SIG", url } },
    });
  });
  it("the signature is the .sig file's content, trimmed", () => {
    const dir = mkdtempSync(join(tmpdir(), "latest-json-"));
    try {
      const sig = join(dir, "Nightjar_0.2.0_x64-setup.exe.sig");
      writeFileSync(sig, "  SIG-LINE-1\r\nSIG-LINE-2\r\n\r\n");
      expect(readSignature(sig)).toBe("SIG-LINE-1\r\nSIG-LINE-2");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("refuses an http url", () => {
    expect(() =>
      latestJson({ version: "0.2.0", signature: "SIG", url: url.replace("https:", "http:"), pubDate: "2026-11-20T12:00:00Z" }),
    ).toThrow();
  });
  it("refuses an empty signature", () => {
    expect(() => latestJson({ version: "0.2.0", signature: "  \n", url, pubDate: "2026-11-20T12:00:00Z" })).toThrow();
  });
  it("refuses a version that is not x.y.z", () => {
    expect(() => latestJson({ version: "v0.2.0", signature: "SIG", url, pubDate: "2026-11-20T12:00:00Z" })).toThrow();
  });
  it("refuses a pub_date that is not RFC 3339", () => {
    expect(() => latestJson({ version: "0.2.0", signature: "SIG", url, pubDate: "20/11/2026" })).toThrow();
  });
});
