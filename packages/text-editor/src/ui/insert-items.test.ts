import { describe, expect, it } from "vitest";
import { defaultProfile, docsProfile } from "../profiles";
import { collectBlockUi } from "./editor-extensions";
import { getInsertItems, offeredHeadingLevels } from "./insert-items";

describe("heading levels on offer", () => {
  it("never offers Heading 1: the page title is the H1", () => {
    expect(defaultProfile.headingLevels).toContain(1);
    expect(offeredHeadingLevels(defaultProfile)).toEqual([2, 3]);
    expect(offeredHeadingLevels(docsProfile)).not.toContain(1);
    const headings = getInsertItems(docsProfile, {
      ui: collectBlockUi(docsProfile),
    }).filter((item) => item.name === "heading");
    expect(headings.map((item) => item.label)).not.toContain("Heading 1");
    expect(headings.length).toBeGreaterThan(0);
  });
});
