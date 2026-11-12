import { describe, expect, it } from "vitest";
import conf from "../src-tauri/tauri.conf.json";

/** The CSP's directives by name. */
function directives(csp: string): Map<string, string> {
  const parts = csp.split(";").map((d) => d.trim()).filter(Boolean);
  return new Map(parts.map((d) => [d.split(/\s+/)[0]!, d]));
}

describe("the app's CSP", () => {
  it("img_src_is_option_a", () => {
    // D1 = A: inline images load straight from the server over https; local previews are blob: URLs.
    const csp = directives(conf.app.security.csp);
    expect(csp.get("img-src")).toBe("img-src 'self' data: blob: https:");
    expect(conf.app.security.csp.match(/img-src/g)).toHaveLength(1);
  });
});
