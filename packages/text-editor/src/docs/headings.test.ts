import { describe, expect, it } from "vitest";
import { createHeadingIdGenerator, extractDocsHeadings } from "./headings";
import { parseDocsMarkdown, serializeDocsMarkdown } from "./markdown";
import { validateDocsContent } from "./validate";

describe("DM-CONVERT heading policy", () => {
  it("V29: handles Unicode, punctuation, blank headings and suffix collisions", () => {
    const next = createHeadingIdGenerator();
    expect(
      ["Setup!", "Setup!", "Setup-2", "世界", "", "!!!"].map((t) => next(t)),
    ).toEqual(["setup", "setup-2", "setup-2-2", "世界", "section", "section-2"]);
  });
  it("V29: walks headings in nested blocks and joins formatted text without invented spaces", () => {
    expect(
      extractDocsHeadings({
        type: "doc",
        content: [
          {
            type: "blockquote",
            content: [
              {
                type: "heading",
                attrs: { level: 4 },
                content: [
                  { type: "text", text: "Set" },
                  { type: "text", text: "up" },
                ],
              },
            ],
          },
        ],
      }),
    ).toEqual([{ level: 4, text: "Setup", id: "setup" }]);
  });

  it("uses an explicit {#id} instead of the text-derived anchor", () => {
    const { content } = parseDocsMarkdown(
      "## Configurer l'e-mail {#set-up-email}\n\n## Setup\n\n## *Fin* {#setup}\n",
      { frontmatter: false },
    );
    expect(content.content?.[0]).toEqual({
      type: "heading",
      attrs: { level: 2, id: "set-up-email" },
      content: [{ type: "text", text: "Configurer l'e-mail" }],
    });
    expect(extractDocsHeadings(content).map((h) => h.id)).toEqual([
      "set-up-email",
      "setup",
      "setup-2",
    ]);
  });
  it("round-trips {#id} through Markdown and leaves other braces as text", () => {
    const markdown = "## Configurer l'e-mail {#set-up-email}\n\n## Use {braces}\n";
    const { content } = parseDocsMarkdown(markdown, { frontmatter: false });
    expect(content.content?.[1]).toMatchObject({ attrs: { level: 2 } });
    expect(content.content?.[1].attrs?.id ?? null).toBeNull();
    expect(serializeDocsMarkdown(content)).toBe(markdown);
  });
  it("rejects an invalid stored heading ID", () => {
    const result = validateDocsContent({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2, id: "has space" },
          content: [{ type: "text", text: "x" }],
        },
      ],
    });
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });
  it("keeps heading text typed as {#…} in the editor as text through Markdown", () => {
    const heading = (text: string, id: string | null = null) => ({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2, id }, content: [{ type: "text", text }] },
      ],
    });
    for (const input of [heading("Setup {#install}"), heading("A {#x}", "y")]) {
      const markdown = serializeDocsMarkdown(input);
      const back = parseDocsMarkdown(markdown, { frontmatter: false }).content;
      expect(back.content?.[0]).toEqual(input.content[0]);
    }
    expect(serializeDocsMarkdown(heading("Setup {#install}"))).toBe(
      "## Setup \\{#install}\n",
    );
  });
});
