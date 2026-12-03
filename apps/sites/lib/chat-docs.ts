/**
 * Data helpers for the chat widget's Docs tab (docs/chat-widget-docs.md
 * §5.2). Kept free of React so they can be unit-tested.
 */
import type { DocsCollection } from "@/lib/docs-tree";
import type { ChatSource } from "@/lib/use-visitor-chat";

/** One docs Section in the widget's navigation: just what the list shows. */
export type ChatDocsSection = {
  name: string;
  pages: { slug: string; title: string }[];
};

/** The docs site sidebar, slimmed down for the widget. The API reference
 * isn't part of it: only docs pages open inside the widget. */
export function chatDocsNav(collections: DocsCollection[]): ChatDocsSection[] {
  return collections
    .filter((collection) => !collection.api)
    .map((collection) => ({
      name: collection.name,
      pages: collection.items.map((item) => ({
        slug: item.slug,
        title: item.title ?? item.slug,
      })),
    }))
    .filter((section) => section.pages.length > 0);
}

export type DocsSearchHit = {
  kind?: "doc" | "page" | "blog" | "changelog" | "api-operation";
  documentId: string;
  slug: string;
  title: string | null;
  heading: string | null;
  anchor: string | null;
  content: string;
};

/** Search results the Docs tab can open: docs pages only, one per page. */
export function docsPageHits(items: DocsSearchHit[]): DocsSearchHit[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if ((item.kind ?? "doc") !== "doc" || seen.has(item.documentId)) return false;
    seen.add(item.documentId);
    return true;
  });
}

/** A short plain-text snippet of a search hit's matching text. */
export function searchSnippet(content: string, max = 140): string {
  const text = content.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Where a docs page lives on the team's site. */
export function docsPageUrl(siteOrigin: string, slug: string, anchor?: string | null) {
  const path = slug.split("/").map(encodeURIComponent).join("/");
  return `${siteOrigin}/docs/${path}${anchor ? `#${encodeURIComponent(anchor)}` : ""}`;
}

export type DocsLinkTarget =
  | { kind: "doc"; slug: string; anchor: string | null }
  | { kind: "anchor"; anchor: string }
  | { kind: "external"; href: string };

/**
 * What a click on a link inside a docs page shown in the widget should do:
 * another docs page opens in the widget, a `#heading` link scrolls within
 * the page, and everything else opens in a new tab.
 */
export function docsLinkTarget(
  href: string,
  siteOrigin: string,
  docsSlugs: ReadonlySet<string>,
): DocsLinkTarget {
  if (href.startsWith("#")) {
    return { kind: "anchor", anchor: decodeURIComponent(href.slice(1)) };
  }
  let url: URL;
  try {
    url = new URL(href, siteOrigin);
  } catch {
    return { kind: "external", href };
  }
  const site = new URL(siteOrigin);
  if (url.host === site.host && url.pathname.startsWith("/docs/")) {
    const slug = url.pathname
      .slice("/docs/".length)
      .replace(/\/+$/, "")
      .split("/")
      .map(decodeURIComponent)
      .join("/");
    if (docsSlugs.has(slug)) {
      return {
        kind: "doc",
        slug,
        anchor: url.hash ? decodeURIComponent(url.hash.slice(1)) : null,
      };
    }
  }
  return { kind: "external", href: url.toString() };
}

/**
 * The team site's origin, given its canonical host. The site is served the
 * same way as the embed host: plain HTTP with a port in local development,
 * HTTPS in production.
 */
export function siteOriginFor(canonicalHost: string, embedOrigin: string): string {
  const embed = new URL(embedOrigin);
  return `${embed.protocol}//${canonicalHost}${embed.port ? `:${embed.port}` : ""}`;
}

/** Whether an AI answer's citation is a docs page the widget can show in its
 * Docs tab. Web sources (with a `url`) and other kinds open in a new tab. */
export function opensInDocsTab(source: Pick<ChatSource, "url" | "kind">): boolean {
  return !source.url && (source.kind ?? "doc") === "doc";
}
