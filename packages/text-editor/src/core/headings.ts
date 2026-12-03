export const DOCS_HEADING_POLICY_VERSION = 2;

/** An explicit heading ID, written `## Title {#id}` in Markdown (Docusaurus, Hugo, MkDocs). */
export const HEADING_ID_PATTERN = /^[\p{L}\p{N}_-]+$/u;
export const HEADING_ID_SUFFIX = /[ \t]*\{#([\p{L}\p{N}_-]+)\}[ \t]*$/u;

export interface HeadingNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: HeadingNode[];
}

export function docsNodeText(node: HeadingNode): string {
  if (typeof node.text === "string") return node.text;
  if (node.type === "hardBreak") return "\n";
  return (node.content ?? []).map(docsNodeText).join("");
}

/** The explicit `{#id}` of a heading node, if it has a valid one. */
export function headingExplicitId(node: HeadingNode): string | undefined {
  const id = node.attrs?.id;
  return typeof id === "string" && HEADING_ID_PATTERN.test(id) ? id : undefined;
}

/**
 * DM-CONVERT: deterministic Unicode anchors, including duplicate-base collisions.
 * An explicit ID replaces the text-derived base; duplicates still get a suffix.
 */
export function createHeadingIdGenerator(): (
  text: string,
  explicit?: string,
) => string {
  const used = new Set<string>();
  return (text, explicit) => {
    const base =
      (typeof explicit === "string" && explicit) ||
      text
        .normalize("NFKC")
        .toLowerCase()
        .trim()
        .replace(/[^\p{L}\p{N}\s_-]/gu, "")
        .replace(/\s+/g, "-") ||
      "section";
    let id = base;
    let suffix = 2;
    while (used.has(id)) id = `${base}-${suffix++}`;
    used.add(id);
    return id;
  };
}

export function extractDocsHeadings(json: HeadingNode | null | undefined) {
  const nextId = createHeadingIdGenerator();
  const headings: { level: number; text: string; id: string }[] = [];
  function walk(node: HeadingNode) {
    if (node.type === "heading") {
      const text = docsNodeText(node);
      headings.push({
        level: Number(node.attrs?.level ?? 1),
        text,
        id: nextId(text, headingExplicitId(node)),
      });
    }
    for (const child of node.content ?? []) walk(child);
  }
  if (json) walk(json);
  return headings;
}
