import { getSchema } from "@tiptap/core";
import { GapCursor } from "@tiptap/pm/gapcursor";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { defaultProfile } from "../profiles";
import { createProfileExtensions } from "./extensions";
import { leadingGapTransaction, needsLeadingGap } from "./leading-gap";

const schema = getSchema(createProfileExtensions(defaultProfile, { editing: true }));
const p = (text?: string) => ({
  type: "paragraph",
  ...(text ? { content: [{ type: "text", text }] } : {}),
});
const list = {
  type: "bulletList",
  content: [{ type: "listItem", content: [p("Item")] }],
};
const stateOf = (...content: unknown[]) =>
  EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content }) });

describe("leading gap", () => {
  it("is only needed when the document starts with a block that isn't text", () => {
    expect(needsLeadingGap(stateOf({ type: "horizontalRule" }, p("After")))).toBe(true);
    expect(needsLeadingGap(stateOf(list))).toBe(true);
    expect(needsLeadingGap(stateOf(p("Hello"), { type: "horizontalRule" }))).toBe(
      false,
    );
    expect(
      needsLeadingGap(
        stateOf({
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Title" }],
        }),
      ),
    ).toBe(false);
    expect(leadingGapTransaction(stateOf(p("Hello")))).toBeNull();
  });

  it("puts the gap cursor above a leading atom block without changing the content", () => {
    const state = stateOf({ type: "horizontalRule" }, p("After"));
    const tr = leadingGapTransaction(state)!;
    expect(tr.docChanged).toBe(false);
    expect(tr.selection).toBeInstanceOf(GapCursor);
    expect(tr.selection.from).toBe(0);
  });

  it("adds an empty paragraph above a leading list, where the gap cursor can't stand", () => {
    const tr = leadingGapTransaction(stateOf(list))!;
    expect(tr.doc.toJSON().content.map((node: { type: string }) => node.type)).toEqual([
      "paragraph",
      "bulletList",
    ]);
    expect(tr.selection).toBeInstanceOf(TextSelection);
    expect(tr.selection.$from.parent.type.name).toBe("paragraph");
    expect(tr.selection.from).toBe(1);
  });

  it("is part of the editing extensions only", () => {
    const names = (editing: boolean) =>
      createProfileExtensions(defaultProfile, { editing }).map((ext) => ext.name);
    expect(names(true)).toContain("leadingGap");
    expect(names(false)).not.toContain("leadingGap");
  });
});
