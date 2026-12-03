import { describe, expect, it } from "vitest";
import { resolveFileLink, rewriteFileLinks, withoutSourcePath } from "./file-links";

describe("relative file links (D13)", () => {
  it("resolves relative .md links against the linking file", () => {
    expect(resolveFileLink("./b.md", "docs/guides/a.md")).toEqual({
      path: "docs/guides/b.md",
      hash: "",
    });
    expect(resolveFileLink("../inbox.md#set-up", "docs/guides/a.md")).toEqual({
      path: "docs/inbox.md",
      hash: "#set-up",
    });
    expect(resolveFileLink("b%20c.md", "docs/a.md")?.path).toBe("docs/b c.md");
  });
  it("ignores routes, anchors, external URLs and non-Markdown files", () => {
    for (const href of [
      "/docs/inbox",
      "#setup",
      "https://example.com/a.md",
      "mailto:a@b.co",
      "./image.png",
      "inbox",
    ])
      expect(resolveFileLink(href, "docs/a.md")).toBeNull();
  });
  it("rewrites link marks and cards to routes, leaving unknown targets as written", () => {
    const link = (href: string) => ({
      type: "text",
      text: "x",
      marks: [{ type: "link", attrs: { href } }],
    });
    const content = {
      type: "doc",
      content: [
        { type: "paragraph", content: [link("./b.md#x"), link("./missing.md")] },
        { type: "card", attrs: { href: "b.md" } },
      ],
    };
    const routes = new Map([["docs/b.md", "guides/b"]]);
    expect(
      JSON.stringify(rewriteFileLinks(content, "docs/a.md", (p) => routes.get(p))),
    ).toBe(
      JSON.stringify({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [link("/docs/guides/b#x"), link("./missing.md")],
          },
          { type: "card", attrs: { href: "/docs/guides/b" } },
        ],
      }),
    );
    expect(rewriteFileLinks(content, undefined, () => "x")).toBe(content);
  });
  it("strips the internal source path from public meta", () => {
    expect(withoutSourcePath({ order: 1, sourcePath: "docs/a.md" })).toEqual({
      order: 1,
    });
  });
});
