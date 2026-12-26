import { createHmac } from "node:crypto";
import { cacheLife, cacheTag } from "next/cache";
import { initClient, tsRestFetchApi } from "@ts-rest/core";
import {
  contract,
  type ApiOperationSlice,
  type ApiReferenceInfo,
  type CodeSnippet,
  type PublicCookieConsent,
} from "@frontlit/api-contract";
import type { TextEditorContent } from "@frontlit/text-editor";
import type { WidgetInstance } from "@frontlit/page-builder/models";
import { API_URL } from "./config";

/** No read here streams or uploads, so a slower API counts as down. */
const API_TIMEOUT_MS = 10_000;

/** A fresh signal per call: a shared one would fail every read after it
 * fired once. It covers the response body too. */
function timeoutSignal(signal?: AbortSignal | null): AbortSignal {
  const timeout = AbortSignal.timeout(API_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Tells the API that this app is calling, so it limits reads per team and not
 * by this server's address, which all teams share. A digest, never the
 * secret itself. Server to server only: don't log it or pass it to a page. */
function callerHeaders(): Record<string, string> {
  const secret = process.env.REVALIDATE_WEBHOOK_SECRET;
  if (!secret) return {};
  return {
    "x-frontlit-sites-read": createHmac("sha256", secret)
      .update("sites-read")
      .digest("hex"),
  };
}

/**
 * Server-only client over the API's unauthenticated `/public/*` surface
 * (architecture.md §5.4/§12). Unlike apps/web's browser-facing BFF proxy,
 * apps/sites has no session to forward — every request goes straight to
 * `apps/api`, since these reads are published-only and safe to expose.
 */
const client = initClient(contract.public, {
  baseUrl: API_URL,
  baseHeaders: {},
  api: (args) =>
    tsRestFetchApi({
      ...args,
      headers: { ...args.headers, ...callerHeaders() },
      fetchOptions: {
        ...args.fetchOptions,
        signal: timeoutSignal(args.fetchOptions?.signal),
      },
    }),
});

/**
 * Published-content reads are cached (docs/site-delivery.md §4): each one
 * is a `"use cache"` function tagged with the families below, and the
 * signed revalidate webhook expires those tags when content changes. The
 * `site` cacheLife profile (next.config.mjs) is only a safety net for a
 * lost invalidation. Pages inherit the tags of the reads they make.
 */
export const siteTags = {
  team: (teamId: string) => `team:${teamId}`,
  shell: (teamId: string) => `shell:${teamId}`,
  page: (teamId: string, slug: string) => `page:${teamId}:${slug}`,
  docs: (teamId: string) => `docs:${teamId}`,
  blog: (teamId: string) => `blog:${teamId}`,
  changelog: (teamId: string) => `changelog:${teamId}`,
  sitemap: (teamId: string) => `sitemap:${teamId}`,
};

function cached(teamId: string, ...tags: string[]) {
  // Without the webhook secret nothing invalidates the cache, so entries
  // refresh every minute instead.
  if (process.env.REVALIDATE_WEBHOOK_SECRET) cacheLife("site");
  else cacheLife("siteUnmanaged");
  cacheTag(siteTags.team(teamId), ...tags);
}

/**
 * Routes under `/sites/[teamId]` prerender this placeholder at build time
 * (`generateStaticParams` needs one value). It never reaches the API, so a
 * build needs no running backend; real teams render on first request.
 */
export const BUILD_TEAM_ID = "_build";

/** Build-time placeholders (`_build`, and the `-` Next uses for route
 * handlers it prerenders) are never real teams: public team IDs always look
 * like `team_…`. Cached reads skip the API for them, so `next build` works
 * without a backend. */
function isPlaceholderTeam(teamId: string): boolean {
  return !/^team_[a-z0-9]+$/.test(teamId);
}

async function unwrapOrNull<T>(
  promise: Promise<{ status: number; body: unknown }>,
): Promise<T | null> {
  const result = await promise;
  if (result.status >= 200 && result.status < 300) return result.body as T;
  if (result.status === 404) return null;
  throw new Error(
    `Public API request failed (${result.status}): ${JSON.stringify(result.body)}`,
  );
}

export interface ResolvedHost {
  teamId: string;
  canonicalHost: string;
  /** True when this host should 301 to `canonicalHost`. */
  redirect: boolean;
  hideFromSearch: boolean;
  /** Set for a redirect domain: where its paths go on `canonicalHost`. */
  redirectTo?: { pathPrefix: string; rules: { from: string; to: string }[] };
}

export function resolveHost(host: string): Promise<ResolvedHost | null> {
  return unwrapOrNull(client.resolveHost({ query: { host } }));
}

export interface PublicSettings {
  title: string | null;
  subtitle: string | null;
  logo: Record<string, unknown> | null;
  themeId: string | null;
  theme: Record<string, unknown> | null;
  /** Custom code, in injection order; each waits for its cookie category. */
  codeSnippets?: CodeSnippet[];
  /** The cookie banner; no categories means none. */
  cookieConsent?: PublicCookieConsent;
  redirects?: { from: string; to: string; permanent?: boolean }[];
  /** site.json's Markdown for AI agents, shown in `/llms.txt`. */
  agentInstructions?: string | null;
  /** Host links, canonical URLs and feeds point at. */
  canonicalHost: string | null;
  /** Pre-launch: noindex everywhere, robots disallow all. */
  hideFromSearch: boolean;
  /** robots.txt disallows AI training crawlers. */
  blockAiTraining: boolean;
  /** The site's languages (pages i18n PRD P1). */
  defaultLocale?: string;
  locales?: string[];
}

export async function getSettings(teamId: string): Promise<PublicSettings | null> {
  "use cache";
  cached(teamId, siteTags.shell(teamId));
  if (isPlaceholderTeam(teamId)) return null;
  return unwrapOrNull(client.getSettings({ params: { teamId } }));
}

/** A signed preview release's settings (its own theme). Never cached. */
export function getPreviewSettings(
  teamId: string,
  preview: { release: string; token: string },
): Promise<PublicSettings | null> {
  return unwrapOrNull(
    client.getSettings({
      params: { teamId },
      query: preview,
      fetchOptions: { cache: "no-store" },
    }),
  );
}

/** The host canonical URLs use. Falls back to `localhost` only for a site
 * that has no public host (it can't be reached anyway). */
export async function getCanonicalHost(teamId: string): Promise<string> {
  return (await getSettings(teamId))?.canonicalHost ?? "localhost";
}

/** Hosts rich-text links count as the site's own: absolute links to them
 * render like relative ones (same tab, no `rel`). Other site hosts 301 to
 * the canonical one, so it is the one authors link to. */
export async function getSiteHosts(teamId: string): Promise<string[]> {
  return [await getCanonicalHost(teamId)];
}

export interface PublicPage {
  pageId: string;
  name: string;
  slug: string;
  layout: WidgetInstance[];
  title: string | null;
  description: string | null;
  socialImage: Record<string, unknown> | null;
  robotsAllowed: boolean | null;
  publishedAt: string | null;
  updatedAt: string | null;
  /** The language shown; null for the default one (pages i18n PRD P4). */
  locale?: string | null;
  /** No live translation: the default-language page in localized chrome. */
  fallback?: boolean;
  /** Languages this page is live in, default first. */
  translatedLocales?: string[];
}

/** Pass `""` (or omit) to resolve the homepage. Pages carry the shell tag
 * too: the API hydrates the published header and footer into each one. */
export async function getPageBySlug(
  teamId: string,
  slug: string = "",
  /** A site language; the default one when omitted. */
  locale?: string | null,
): Promise<PublicPage | null> {
  "use cache";
  cached(teamId, siteTags.page(teamId, slug), siteTags.shell(teamId));
  if (isPlaceholderTeam(teamId)) return null;
  return unwrapOrNull(
    client.getPageBySlug({
      params: { teamId },
      query: locale ? { slug, locale } : { slug },
    }),
  );
}

/** The shared header and footer, for routes that wrap their own content
 * (docs articles, blog posts). Read from the homepage, which always carries
 * them, but cached under the shell tag only: publishing the homepage's own
 * content doesn't touch these routes. */
export async function getSiteChrome(
  teamId: string,
  /** A language's own header and footer (pages i18n PRD P3). */
  locale?: string | null,
): Promise<WidgetInstance[]> {
  "use cache";
  cached(teamId, siteTags.shell(teamId));
  if (isPlaceholderTeam(teamId)) return [];
  const home = await unwrapOrNull<PublicPage>(
    client.getPageBySlug({
      params: { teamId },
      query: locale ? { slug: "", locale } : { slug: "" },
    }),
  );
  return (home?.layout ?? []).filter(
    (widget) => widget.name === "header" || widget.name === "footer",
  );
}

/** A page from a signed pull request preview release (never cached). */
export function getPreviewPage(
  teamId: string,
  release: string,
  token: string,
  slug: string = "",
): Promise<PublicPage | null> {
  return unwrapOrNull(
    client.getPageBySlug({
      params: { teamId },
      query: { slug, release, token },
      fetchOptions: { cache: "no-store" },
    }),
  );
}

export interface SitemapEntry {
  kind: "page" | "blog" | "doc" | "changelog";
  path: string;
  title?: string | null;
  /** Meta description or excerpt, shown in `/llms.txt`. */
  description?: string | null;
  lastmod: string | null;
  /** Docs translations: this URL's language (docs i18n PRD D8). */
  locale?: string | null;
  /** hreflang → path of each language version, plus x-default. */
  alternates?: Record<string, string>;
}

export async function getSitemap(teamId: string): Promise<SitemapEntry[]> {
  "use cache";
  cached(teamId, siteTags.sitemap(teamId));
  if (isPlaceholderTeam(teamId)) return [];
  const result = await unwrapOrNull<{ items: SitemapEntry[] }>(
    client.getSitemap({ params: { teamId } }),
  );
  return result?.items ?? [];
}

export type ChatbotWidgetVariant = "bubble" | "text_input";
export type ChatbotWidgetStyle = {
  bubbleShape: "circle" | "rounded" | "square";
  bubbleIcon: "chat" | "message" | "sparkles" | "bot" | "help";
  bubbleSize: "sm" | "md" | "lg";
  inputRadius: "none" | "sm" | "md" | "lg" | "full";
  inputPlaceholder: string | null;
  inputWidth: "sm" | "md" | "lg";
};

export interface PublicChatbotSettings {
  enabled: boolean;
  name: string;
  greeting: string | null;
  accentColor: string | null;
  variant: ChatbotWidgetVariant;
  widgetStyle: ChatbotWidgetStyle;
  starterQuestions: string[];
  aiAnswers: boolean;
}

export async function getChatbotSettings(
  teamId: string,
): Promise<PublicChatbotSettings | null> {
  "use cache";
  cached(teamId, siteTags.shell(teamId));
  if (isPlaceholderTeam(teamId)) return null;
  return unwrapOrNull(client.getChatbotSettings({ params: { teamId } }));
}

export interface PublicDocument<M> {
  documentId: string;
  slug: string;
  title: string | null;
  content: TextEditorContent | null;
  excerpt: string | null;
  featuredImage: Record<string, unknown> | null;
  meta: M;
  publishedAt: string | null;
  updatedAt: string | null;
}

export interface ArticleMeta {
  tags: string[];
  seo?: { title?: string; description?: string };
}

export async function listArticles(
  teamId: string,
  params: { offset?: number; itemsPerPage?: number } = {},
): Promise<{ items: PublicDocument<ArticleMeta>[]; total: number }> {
  "use cache";
  cached(teamId, siteTags.blog(teamId));
  if (isPlaceholderTeam(teamId)) return { items: [], total: 0 };
  const result = await unwrapOrNull<{
    items: PublicDocument<ArticleMeta>[];
    total: number;
  }>(client.listArticles({ params: { teamId }, query: params }));
  return result ?? { items: [], total: 0 };
}

export async function getArticleBySlug(
  teamId: string,
  slug: string,
): Promise<PublicDocument<ArticleMeta> | null> {
  "use cache";
  cached(teamId, siteTags.blog(teamId));
  if (isPlaceholderTeam(teamId)) return null;
  return unwrapOrNull(client.getArticleBySlug({ params: { teamId, slug } }));
}

export interface DocumentationMeta {
  frontmatter?: Record<string, unknown>;
  sectionId?: string;
  order: number;
  seo?: { title?: string; description?: string };
}

export interface DocumentationSection {
  sectionId: string;
  name: string;
  slug: string;
  order: number;
}

/** A docs page as shown in one language (docs i18n PRD D3–D5). */
export type PublicDocumentation = PublicDocument<DocumentationMeta> & {
  locale?: string | null;
  /** Default-language text shown because the page isn't translated yet. */
  fallback?: boolean;
  /** The default-language route; differs when a translation has its own slug. */
  sourceSlug?: string;
  /** Route per published language, by locale. */
  alternates?: Record<string, string>;
};

export interface DocumentationSnapshot {
  publicationId: string | null;
  policyEpoch: number;
  items: PublicDocumentation[];
  sections: DocumentationSection[];
  defaultLocale: string;
  locales: string[];
}
const EMPTY_DOCS: DocumentationSnapshot = {
  publicationId: null,
  policyEpoch: 0,
  items: [],
  sections: [],
  defaultLocale: "en",
  locales: [],
};

/** One publication snapshot per render, so a docs page's body, navigation
 * and collections always agree (docs-management.md §23.3). */
export async function getDocumentationSnapshot(
  teamId: string,
  /** A translation locale: that language's view, with fallbacks. Null when
   * the language isn't enabled. */
  locale?: string | null,
): Promise<DocumentationSnapshot> {
  "use cache";
  cached(teamId, siteTags.docs(teamId));
  if (isPlaceholderTeam(teamId)) return EMPTY_DOCS;
  const result = await unwrapOrNull<DocumentationSnapshot>(
    client.getDocumentationSnapshot({
      params: { teamId },
      query: locale ? { locale } : {},
    }),
  );
  return result ?? (locale ? { ...EMPTY_DOCS, locales: [] } : EMPTY_DOCS);
}

/** Whether `locale` is a docs language this team publishes in. */
export async function hasDocsLocale(teamId: string, locale: string) {
  return (await getDocumentationSnapshot(teamId)).locales.includes(locale);
}
export async function listDocumentationSections(
  teamId: string,
): Promise<DocumentationSection[]> {
  return (await getDocumentationSnapshot(teamId)).sections;
}
export async function listDocumentation(
  teamId: string,
  params: { offset?: number; itemsPerPage?: number } = {},
): Promise<{ items: PublicDocument<DocumentationMeta>[]; total: number }> {
  const live = await getDocumentationSnapshot(teamId);
  const start = ((params.offset ?? 1) - 1) * (params.itemsPerPage ?? 20);
  return {
    items: live.items.slice(start, start + (params.itemsPerPage ?? 20)),
    total: live.items.length,
  };
}
export async function getDocumentationBySlug(
  teamId: string,
  slug: string,
  locale?: string | null,
): Promise<PublicDocumentation | null> {
  return (
    (await getDocumentationSnapshot(teamId, locale)).items.find(
      (doc) => doc.slug === slug,
    ) ?? null
  );
}

export type PublicApiReference = {
  mount: string;
  commitSha: string;
  info: ApiReferenceInfo;
  groups: {
    name: string;
    operations: {
      route: string;
      title: string;
      method: string;
      path: string;
      deprecated: boolean;
    }[];
  }[];
};
/** The live API reference (docs/openapi-support.md). Cached like docs under
 * `docs:<team>`; the API's activation event expires the tag. */
export async function getApiReference(
  teamId: string,
): Promise<PublicApiReference | null> {
  "use cache";
  cached(teamId, siteTags.docs(teamId));
  if (isPlaceholderTeam(teamId)) return null;
  return unwrapOrNull<PublicApiReference>(
    client.getApiReference({ params: { teamId } }),
  );
}
export async function getApiOperation(
  teamId: string,
  route: string,
): Promise<{ route: string; mount: string; operation: ApiOperationSlice } | null> {
  "use cache";
  cached(teamId, siteTags.docs(teamId));
  if (isPlaceholderTeam(teamId)) return null;
  return unwrapOrNull(client.getApiOperation({ params: { teamId }, query: { route } }));
}
/** The live spec text served at `/openapi.json`, with its content hash. */
export async function getApiSpec(
  teamId: string,
): Promise<{ spec: string; etag: string } | null> {
  "use cache";
  cached(teamId, siteTags.docs(teamId));
  if (isPlaceholderTeam(teamId)) return null;
  const response = await fetch(
    `${API_URL}/public/${encodeURIComponent(teamId)}/content/api-reference/openapi.json`,
    { headers: callerHeaders(), signal: timeoutSignal() },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Public API request failed (${response.status})`);
  return { spec: await response.text(), etag: response.headers.get("etag") ?? "" };
}

export interface ProductUpdateMeta {
  releaseDate?: string;
  seo?: { title?: string; description?: string };
}

/** The public API's max page size; the changelog renders its full history on
 * one page, so this is also the most entries a changelog shows. */
export const CHANGELOG_PAGE_SIZE = 1000;

export async function listProductUpdates(
  teamId: string,
  params: { offset?: number; itemsPerPage?: number } = {},
): Promise<{ items: PublicDocument<ProductUpdateMeta>[]; total: number }> {
  "use cache";
  cached(teamId, siteTags.changelog(teamId));
  if (isPlaceholderTeam(teamId)) return { items: [], total: 0 };
  const result = await unwrapOrNull<{
    items: PublicDocument<ProductUpdateMeta>[];
    total: number;
  }>(client.listProductUpdates({ params: { teamId }, query: params }));
  return result ?? { items: [], total: 0 };
}

export interface TicketMessageSource {
  documentId: string;
  slug: string;
  title: string | null;
  anchor: string | null;
}

export interface TicketMessage {
  messageId: string;
  author: "requester" | "agent" | "bot" | "system";
  content: TextEditorContent;
  sources?: TicketMessageSource[];
  createdAt: string | null;
}

export interface TicketThread {
  ticketId: string;
  subject: string;
  status: "open" | "pending" | "resolved" | "closed";
  messages: TicketMessage[];
}

export async function getTicketThread(
  teamId: string,
  ticketId: string,
  token: string,
): Promise<TicketThread | null> {
  // Never cached — a live, token-guarded conversation containing visitor
  // PII (architecture.md §13.4), the opposite of the published-content
  // reads above. 401 is a bad/rotated magic token, not a server failure.
  const result = await client.getTicketThread({
    params: { teamId, ticketId },
    query: { token },
    fetchOptions: { cache: "no-store" },
  });
  if (result.status >= 200 && result.status < 300) {
    return result.body as TicketThread;
  }
  if (result.status === 401 || result.status === 404) return null;
  throw new Error(
    `Public API request failed (${result.status}): ${JSON.stringify(result.body)}`,
  );
}
