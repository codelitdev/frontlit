import { posix } from "node:path";
import { publicContentPath } from "@frontlit/api-contract";

/**
 * Relative file links (docs i18n PRD D13): `[Inbox](./inbox.md#setup)` in a
 * Git-owned page points at another Markdown file, as in Docusaurus, Fumadocs,
 * Starlight, VitePress, Hugo and MkDocs. Content keeps the link as authored;
 * validation and the public read path resolve it to the target's route.
 */
export function resolveFileLink(
  href: string,
  fromPath: string,
): { path: string; hash: string } | null {
  if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(href)) return null;
  const hashAt = href.indexOf("#");
  const raw = hashAt < 0 ? href : href.slice(0, hashAt);
  const pathname = raw.split("?")[0];
  if (!pathname.endsWith(".md")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  return {
    path: posix.normalize(posix.join(posix.dirname(fromPath), decoded)),
    hash: hashAt < 0 ? "" : href.slice(hashAt),
  };
}

/** The repository path a docs row or snapshot was imported from, if Git-owned. */
export function docSourcePath(doc: any): string | undefined {
  const path =
    doc?.draftMeta?.sourcePath ??
    doc?.meta?.sourcePath ??
    doc?.draftGitSource?.sourcePath;
  return typeof path === "string" ? path : undefined;
}

/**
 * Rewrites relative file links in TipTap content to public routes. Links whose
 * target is unknown stay as written; validation reports them before publishing.
 */
export function rewriteFileLinks<T>(
  content: T,
  fromPath: string | undefined,
  routeOf: (path: string) => string | undefined,
): T {
  if (!fromPath || !content) return content;
  const resolve = (href: unknown) => {
    if (typeof href !== "string") return href;
    const link = resolveFileLink(href, fromPath);
    const slug = link && routeOf(link.path);
    return slug === undefined || slug === null
      ? href
      : publicContentPath("doc", slug) + link!.hash;
  };
  const walk = (node: any): any => {
    let next = node;
    if (node.marks?.some((m: any) => m.type === "link"))
      next = {
        ...next,
        marks: node.marks.map((m: any) =>
          m.type === "link"
            ? { ...m, attrs: { ...m.attrs, href: resolve(m.attrs?.href) } }
            : m,
        ),
      };
    if (node.type === "card" && node.attrs?.href)
      next = { ...next, attrs: { ...node.attrs, href: resolve(node.attrs.href) } };
    if (node.content) next = { ...next, content: node.content.map(walk) };
    return next;
  };
  return walk(content);
}

/** The source path is internal; public projections don't expose repository layout. */
export function withoutSourcePath<T>(meta: T): T {
  if (!meta || typeof meta !== "object" || !("sourcePath" in meta)) return meta;
  const { sourcePath: _ignored, ...rest } = meta as Record<string, unknown>;
  return rest as T;
}
