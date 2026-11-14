import { describe, expect, it } from "vitest";
import { draggingFiles } from "./file-drag";
import { dropTarget, isPersonDrag, PERSON_MIME } from "./person-drag";

describe("person drag", () => {
  it("dropTarget: the same room and no room are not targets, another room is", () => {
    expect(dropTarget({ userId: 2, fromChannel: 1 }, 1)).toBeNull();
    expect(dropTarget({ userId: 2, fromChannel: 1 }, 5)).toBe(5);
    expect(dropTarget({ userId: 2, fromChannel: 1 }, null)).toBeNull();
  });

  it("a person drag is not a file drag", () => {
    expect(draggingFiles({ dataTransfer: { types: [PERSON_MIME], files: [], dropEffect: "none" }, preventDefault() {} })).toBe(
      false,
    );
  });

  it("a file drag is not a person drop", () => {
    expect(isPersonDrag(["Files"])).toBe(false);
    expect(isPersonDrag(["text/plain", "text/uri-list"])).toBe(false);
    expect(isPersonDrag([PERSON_MIME])).toBe(true);
    expect(isPersonDrag(["text/plain", PERSON_MIME])).toBe(true);
  });
});
