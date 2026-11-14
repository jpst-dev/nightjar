import { describe, expect, it } from "vitest";
import { autoRetries, micProblem } from "./mic-problem";

describe("micProblem", () => {
  it("classifies_getUserMedia_errors", () => {
    expect(micProblem(new DOMException("x", "NotFoundError"))).toBe("missing");
    expect(micProblem(new DOMException("x", "NotAllowedError"))).toBe("blocked");
    expect(micProblem(new DOMException("x", "SecurityError"))).toBe("blocked");
    expect(micProblem(new DOMException("x", "NotReadableError"))).toBe("failed");
    expect(micProblem(new DOMException("x", "AbortError"))).toBe("failed");
    expect(micProblem(new Error("worklet"))).toBe("failed");
    expect(micProblem("x")).toBe("failed");
    expect(micProblem(undefined)).toBe("failed");
  });

  it("auto_retry_only_when_not_blocked", () => {
    expect(autoRetries("missing")).toBe(true);
    expect(autoRetries("failed")).toBe(true);
    expect(autoRetries("blocked")).toBe(false);
  });
});
