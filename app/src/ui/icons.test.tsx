import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Icon } from "./icons";

describe("Icon", () => {
  it("headOff_mask_id_is_unique_per_instance_and_valid_in_url", () => {
    const html = renderToStaticMarkup(
      <>
        <Icon name="headOff" />
        <Icon name="headOff" />
      </>,
    );
    const ids = [...html.matchAll(/<mask id="([^"]*)"/g)].map((m) => m[1]!);
    const refs = [...html.matchAll(/mask="url\(#([^)]*)\)"/g)].map((m) => m[1]!);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(refs).toEqual(ids);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z][\w-]*$/);
  });
});
