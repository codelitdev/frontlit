import { publicContentPath } from "@frontlit/api-contract";
import { serializeDocsMarkdown } from "@frontlit/text-editor/docs";
import type { TicketMessageSource } from "../db/schema";

type Node = {
  type?: string;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: Node[];
};

const link = (href: string) => ({ type: "link", attrs: { href } });

/** Links `[n]` markers to their source and makes site links absolute. Works
 * on the document, not its Markdown, so `items[1]` in code stays as it is. */
function withAbsoluteLinks(node: Node, urls: string[], origin: string): Node[] {
  if (node.type === "codeBlock") return [node];
  if (node.type !== "text" || !node.text)
    return [
      {
        ...node,
        ...(node.content
          ? {
              content: node.content.flatMap((child) =>
                withAbsoluteLinks(child, urls, origin),
              ),
            }
          : {}),
      },
    ];
  const marks = node.marks ?? [];
  if (marks.some((mark) => mark.type === "code")) return [node];
  if (marks.some((mark) => mark.type === "link"))
    return [
      {
        ...node,
        marks: marks.map((mark) =>
          mark.type === "link" && String(mark.attrs?.href).startsWith("/")
            ? {
                ...mark,
                attrs: { ...mark.attrs, href: `${origin}${mark.attrs?.href}` },
              }
            : mark,
        ),
      },
    ];
  return node.text
    .split(/(\[\d+\])/)
    .filter(Boolean)
    .map((text) => {
      const url = urls[Number(text.match(/^\[(\d+)\]$/)?.[1]) - 1];
      return url ? { ...node, text, marks: [...marks, link(url)] } : { ...node, text };
    });
}

/** A reply as Markdown for a chat app, with its sources listed at the end. */
export function chatMarkdown(
  content: unknown,
  sources: TicketMessageSource[],
  origin: string,
): string {
  const urls = sources.map(
    (source) =>
      `${origin}${publicContentPath(source.kind, source.slug, source.anchor)}`,
  );
  const [doc] = withAbsoluteLinks(content as Node, urls, origin);
  const body = serializeDocsMarkdown(doc).trim();
  if (sources.length === 0) return body;
  const list = sources.map(
    (source, index) =>
      `${index + 1}. [${(source.title || source.slug).replace(/[[\]\\]/g, "\\$&")}](${urls[index]})`,
  );
  return `${body}\n\n**Sources**\n${list.join("\n")}`;
}

/** Splits a long message between paragraphs, lines or words, in that order.
 * A code block cut in two is closed and opened again. */
export function splitMessage(text: string, maxLength: number): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > maxLength) {
    // Leaves room to close a code block.
    const window = rest.slice(0, maxLength - 4);
    const cut =
      ["\n\n", "\n", " "]
        .map((separator) => window.lastIndexOf(separator))
        .find((index) => index > window.length / 2) ?? window.length;
    let part = rest.slice(0, cut).trimEnd();
    rest = rest.slice(cut).replace(/^\s*\n|^ /, "");
    const fences = part.match(/^```.*$/gm) ?? [];
    if (fences.length % 2 === 1) {
      part += "\n```";
      rest = `${fences[fences.length - 1].slice(0, 20)}\n${rest}`;
    }
    parts.push(part);
  }
  if (rest) parts.push(rest);
  return parts;
}
