import { describe, expect, it } from "vitest";
import { parseScan } from "./defender-scan.mjs";

const clean = [
  "Scan starting...",
  "Scan finished.",
  "Scanning C:\\x\\Nightjar_0.2.0_x64-setup.exe found no threats.",
  "",
].join("\r\n");

const threat = [
  "Scan starting...",
  "Scan finished.",
  "Scanning C:\\x\\Nightjar_0.2.0_x64-setup.exe found 1 threats.",
  "",
  "<===========================LIST OF DETECTED THREATS==========================>",
  "----------------------------- Threat information ------------------------------",
  "Threat                  : Trojan:Win32/Bearfoos.A!ml",
  "Resources               : 1 total",
  "    file                : C:\\x\\Nightjar_0.2.0_x64-setup.exe",
  "-------------------------------------------------------------------------------",
  "",
].join("\r\n");

const failed =
  "CmdTool: Failed with hr = 0x80070002. Check C:\\Temp\\MpCmdRun.log for more information\r\n";

describe("parseScan", () => {
  it("a scan that found no threats is clean", () => {
    expect(parseScan(clean, 0)).toEqual({ verdict: "clean" });
  });

  it("a detection gives the threat name", () => {
    expect(parseScan(threat, 2)).toEqual({ verdict: "threat", names: ["Trojan:Win32/Bearfoos.A!ml"] });
  });

  it("every detected threat is listed", () => {
    const two = threat.replace(
      "Resources               : 1 total",
      "Resources               : 1 total\r\nThreat                  : Trojan:Script/Wacatac.B!ml",
    );
    expect(parseScan(two, 2).names).toEqual(["Trojan:Win32/Bearfoos.A!ml", "Trojan:Script/Wacatac.B!ml"]);
  });

  it("exit code 2 without a threat list is an error, not a detection", () => {
    expect(parseScan(failed, 2)).toEqual({ verdict: "error", detail: failed.trim() });
  });

  it("exit code 0 without the no-threats line is an error (never clean by default)", () => {
    expect(parseScan("Scan starting...\r\n", 0).verdict).toBe("error");
  });

  it("the no-threats line with a failing exit code is an error", () => {
    expect(parseScan(clean, 2).verdict).toBe("error");
  });
});
