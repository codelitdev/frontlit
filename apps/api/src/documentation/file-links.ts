import { posix } from "node:path";
import { docsLocaleSegment, publicContentPath } from "@frontlit/api-contract";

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

/**
 * Files a link from a page in `locale` may land on: the resolved path, then,
 * for a page in a language folder (`fr/guides/a.md` → `../b.md`), the
 * default-language file when that folder has no translation of it (D6, D13).
 */
export function fileLinkTargets(path: string, locale?: string | null): string[] {
  if (!locale) return [path];
  const folder = `/${docsLocaleSegment(locale)}/`;
  const at = path.indexOf(folder);
  return at < 0
    ? [path]
    : [path, path.slice(0, at) + path.slice(at + folder.length - 1)];
}

/** The repository path a docs row or snapshot was imported from, if Git-owned. */
export function docSourcePath(doc: any): string | undefined {
  const path =
    doc?.draftMeta?.sourcePath ??
    doc?.meta?.sourcePath ??
    doc?.draftGitSource?.sourcePath;
  return typeof path === "string" ? path : undefined;
}

/** Applies `map` to every link href (text links and cards) in TipTap content. */
export function mapLinkHrefs<T>(content: T, map: (href: string) => string): T {
  if (!content) return content;
  const resolve = (href: unknown) => (typeof href === "string" ? map(href) : href);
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

/**
 * Rewrites relative file links in TipTap content to public routes. Links whose
 * target is unknown stay as written; validation reports them before publishing.
 */
export function rewriteFileLinks<T>(
  content: T,
  fromPath: string | undefined,
  routeOf: (path: string) => string | undefined,
  locale?: string | null,
): T {
  if (!fromPath) return content;
  return mapLinkHrefs(content, (href) => {
    const link = resolveFileLink(href, fromPath);
    const slug =
      link &&
      fileLinkTargets(link.path, locale)
        .map(routeOf)
        .find((route) => route !== undefined && route !== null);
    return slug === undefined || slug === null
      ? href
      : publicContentPath("doc", slug) + link!.hash;
  });
}

/** The source path is internal; public projections don't expose repository layout. */
export function withoutSourcePath<T>(meta: T): T {
  if (!meta || typeof meta !== "object" || !("sourcePath" in meta)) return meta;
  const { sourcePath: _ignored, ...rest } = meta as Record<string, unknown>;
  return rest as T;
}
