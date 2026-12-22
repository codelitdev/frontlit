import { describe, expect, it } from "vitest";
import { markdownTicketMessage } from "../tickets/queries";
import { chatMarkdown, splitMessage } from "./format";

describe("chatMarkdown", () => {
  it("links citations and lists the sources, leaving code alone", () => {
    const text = chatMarkdown(
      markdownTicketMessage(
        "Open **Billing** [1], then `rows[1]`. See [plans](/docs/p).",
      ),
      [
        {
          documentId: "d",
          slug: "refunds",
          title: "Refunds [new]",
          anchor: null,
          kind: "doc",
        },
      ],
      "https://acme.com",
    );
    expect(text).toContain("](https://acme.com/docs/refunds), then `rows[1]`");
    expect(text).toContain("[plans](https://acme.com/docs/p)");
    expect(text).toMatch(
      /\*\*Sources\*\*\n1\. \[Refunds \\\[new\\\]\]\(https:\/\/acme\.com\/docs\/refunds\)$/,
    );
  });
});

describe("splitMessage", () => {
  it("keeps short messages whole", () => {
    expect(splitMessage("Hello", 2000)).toEqual(["Hello"]);
  });

  it("splits between paragraphs and loses nothing", () => {
    const paragraphs = Array.from(
      { length: 9 },
      (_, i) => `${i} ${"word ".repeat(80)}`,
    );
    const parts = splitMessage(paragraphs.join("\n\n"), 2000);
    expect(parts.every((part) => part.length <= 2000)).toBe(true);
    expect(parts.join("\n\n").match(/word/g)).toHaveLength(720);
    expect(parts[1]).toMatch(/^\d word/);
  });

  it("closes and reopens a code block it cuts", () => {
    const code = `\`\`\`js\n${"call();\n".repeat(400)}\`\`\``;
    const parts = splitMessage(code, 2000);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(2000);
      expect(part.match(/^```/gm)).toHaveLength(2);
      expect(part.startsWith("```js\n")).toBe(true);
    }
  });

  it("cuts a word longer than the limit", () => {
    expect(splitMessage("x".repeat(5000), 2000).join("")).toBe("x".repeat(5000));
  });
});
