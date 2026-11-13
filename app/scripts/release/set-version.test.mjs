import { describe, expect, it } from "vitest";
import {
  isHigher,
  setCargoToml,
  setPackageJson,
  setPackageLock,
  setTauriConf,
} from "./set-version.mjs";

describe("isHigher", () => {
  it("accepts a higher version", () => {
    expect(isHigher("0.2.0", "0.1.0")).toBe(true);
    expect(isHigher("0.10.0", "0.9.9")).toBe(true);
    expect(isHigher("1.0.0", "0.99.99")).toBe(true);
  });
  it("refuses a version that is not higher", () => {
    expect(isHigher("0.2.0", "0.2.0")).toBe(false);
    expect(isHigher("0.1.9", "0.2.0")).toBe(false);
  });
  it("rejects what is not x.y.z", () => {
    expect(() => isHigher("0.2", "0.1.0")).toThrow();
    expect(() => isHigher("v0.2.0", "0.1.0")).toThrow();
    expect(() => isHigher("0.2.0-beta", "0.1.0")).toThrow();
    expect(() => isHigher("0.2.0", "0.2")).toThrow();
  });
});

describe("setPackageJson", () => {
  it("changes only the top-level version", () => {
    const text = [
      "{",
      '  "name": "patio-app",',
      '  "version": "0.1.0",',
      '  "devDependencies": {',
      '    "vite": "8.3.6"',
      "  }",
      "}",
      "",
    ].join("\n");
    expect(setPackageJson(text, "0.2.0")).toBe(text.replace('"version": "0.1.0"', '"version": "0.2.0"'));
  });
  it("rejects a bad version", () => {
    expect(() => setPackageJson('{\n  "version": "0.1.0"\n}\n', "0.2")).toThrow();
  });
});

describe("setPackageLock", () => {
  it("changes both places and no dependency", () => {
    const text = [
      "{",
      '  "name": "patio-app",',
      '  "version": "0.1.0",',
      '  "lockfileVersion": 3,',
      '  "requires": true,',
      '  "packages": {',
      '    "": {',
      '      "name": "patio-app",',
      '      "version": "0.1.0",',
      '      "dependencies": {',
      '        "react": "19.3.1"',
      "      }",
      "    },",
      '    "node_modules/react": {',
      '      "version": "0.1.0",',
      '      "resolved": "https://registry.npmjs.org/react/-/react-19.3.1.tgz"',
      "    }",
      "  }",
      "}",
      "",
    ].join("\r\n");
    const out = setPackageLock(text, "0.2.0");
    const parsed = JSON.parse(out);
    expect(parsed.version).toBe("0.2.0");
    expect(parsed.packages[""].version).toBe("0.2.0");
    expect(parsed.packages["node_modules/react"].version).toBe("0.1.0");
    expect(out.split('"version": "0.2.0"').length - 1).toBe(2);
    expect(out.replaceAll('"version": "0.2.0"', '"version": "0.1.0"')).toBe(text);
  });
});

describe("setTauriConf", () => {
  it("keeps the rest byte for byte", () => {
    const text = [
      "{",
      '  "$schema": "https://schema.tauri.app/config/2",',
      '  "productName": "Nightjar",',
      '  "version": "0.1.0",',
      '  "identifier": "dev.jpst.voiceapp",',
      '  "plugins": {',
      '    "updater": { "pubkey": "abc", "endpoints": ["https://example.test/latest.json"] }',
      "  }",
      "}",
      "",
    ].join("\r\n");
    const out = setTauriConf(text, "0.2.0");
    expect(JSON.parse(out).version).toBe("0.2.0");
    expect(out).toBe(text.replace('"version": "0.1.0"', '"version": "0.2.0"'));
  });
});

describe("setCargoToml", () => {
  it("changes only the package version", () => {
    const text = [
      "[package]",
      'name = "patio"',
      'version = "0.1.0"',
      'edition = "2024"',
      "",
      "[dependencies]",
      'serde = { version = "=1.0.229", features = ["derive"] }',
      'tauri = { version = "=2.12.5", features = ["tray-icon"] }',
      "",
      "[dependencies.other]",
      'version = "=1.0.229"',
      "",
    ].join("\n");
    const out = setCargoToml(text, "0.2.0");
    expect(out).toBe(text.replace('version = "0.1.0"', 'version = "0.2.0"'));
    expect(out).toContain('version = "=1.0.229"');
    expect(out).toContain('tauri = { version = "=2.12.5", features = ["tray-icon"] }');
  });
  it("throws when there is no package version", () => {
    expect(() => setCargoToml('[dependencies]\nversion = "=1.0.229"\n', "0.2.0")).toThrow();
  });
});
