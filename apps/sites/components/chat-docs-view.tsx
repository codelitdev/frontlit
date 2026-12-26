"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, ExternalLink, Search, Sparkles } from "lucide-react";
import type { TextEditorContent } from "@frontlit/text-editor";
import {
  Button,
  Caption,
  Header1,
  Input,
  Text2,
} from "@frontlit/page-builder/primitives/server";
import { loadRichText, renderRichText } from "@/lib/rich-text";
import { useSiteThemeStyle } from "@/lib/site-theme-context";
import {
  docsLinkTarget,
  docsPageHits,
  docsPageUrl,
  searchSnippet,
  type ChatDocsSection,
  type DocsSearchHit,
} from "@/lib/chat-docs";

/** The docs page the Docs tab is showing, and where Back goes. */
export type DocsPageRef = {
  slug: string;
  anchor: string | null;
  /** "chat" when it was opened from a citation: Back returns to the chat. */
  from: "docs" | "chat";
};

type LoadedPage = { title: string | null; content: TextEditorContent | null };

type SiteTheme = ReturnType<typeof useSiteThemeStyle>;

/** The site theme at a size that fits a ~400px panel: the theme's fonts,
 * with body text and headings scaled down like a compact article. */
function compactDocTheme(theme: SiteTheme): SiteTheme {
  const typography = theme.typography;
  const heading = (fontSize: string) => ({
    ...typography?.header4,
    fontSize,
    lineHeight: "leading-snug",
    fontWeight: "font-semibold",
  });
  return {
    ...theme,
    typography: {
      ...typography,
      text1: {
        ...typography?.text1,
        fontSize: "text-sm",
        lineHeight: "leading-relaxed",
      },
      link: { ...typography?.link, fontSize: "text-sm" },
      header1: heading("text-xl"),
      header2: heading("text-base"),
      header3: heading("text-sm"),
      header4: heading("text-sm"),
    },
  } as SiteTheme;
}

const MIN_QUERY = 2;

/**
 * The chat widget's Docs tab (docs/chat-widget-docs.md §4, §5.2): search,
 * the docs navigation, and docs pages read inside the widget. Its state
 * (query, open page) lives in `ChatPanel`, so it survives tab switches.
 */
export function ChatDocsView({
  apiBaseUrl,
  teamId,
  nav,
  siteOrigin,
  siteHosts,
  query,
  onQueryChange,
  page,
  onOpenPage,
  onBack,
  onAskAi,
}: {
  apiBaseUrl: string;
  teamId: string;
  nav: ChatDocsSection[];
  siteOrigin: string;
  siteHosts: string[];
  query: string;
  onQueryChange: (query: string) => void;
  page: DocsPageRef | null;
  onOpenPage: (page: DocsPageRef) => void;
  onBack: () => void;
  onAskAi: (query: string) => void;
}) {
  const sectionBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const section of nav) {
      for (const item of section.pages) map.set(item.slug, section.name);
    }
    return map;
  }, [nav]);

  /** Pages already loaded, so Back and forth doesn't refetch them. */
  const [pages] = useState(() => new Map<string, LoadedPage>());

  return (
    <>
      {/* Stays mounted under an open page, so its results and scroll
          position are still there on "All docs". */}
      <div hidden={page !== null} className="flex min-h-0 flex-1 flex-col">
        <DocsIndex
          apiBaseUrl={apiBaseUrl}
          teamId={teamId}
          nav={nav}
          sectionBySlug={sectionBySlug}
          query={query}
          onQueryChange={onQueryChange}
          onOpenPage={(slug, anchor) => onOpenPage({ slug, anchor, from: "docs" })}
          onAskAi={onAskAi}
        />
      </div>
      {page && (
        <DocsPage
          apiBaseUrl={apiBaseUrl}
          teamId={teamId}
          page={page}
          section={sectionBySlug.get(page.slug) ?? null}
          siteOrigin={siteOrigin}
          siteHosts={siteHosts}
          docsSlugs={sectionBySlug}
          cache={pages}
          onOpenPage={onOpenPage}
          onBack={onBack}
        />
      )}
    </>
  );
}

function DocsIndex({
  apiBaseUrl,
  teamId,
  nav,
  sectionBySlug,
  query,
  onQueryChange,
  onOpenPage,
  onAskAi,
}: {
  apiBaseUrl: string;
  teamId: string;
  nav: ChatDocsSection[];
  sectionBySlug: Map<string, string>;
  query: string;
  onQueryChange: (query: string) => void;
  onOpenPage: (slug: string, anchor: string | null) => void;
  onAskAi: (query: string) => void;
}) {
  const theme = useSiteThemeStyle();
  const [hits, setHits] = useState<DocsSearchHit[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const q = query.trim();
  const searching = q.length >= MIN_QUERY;

  useEffect(() => {
    if (!searching) {
      setHits([]);
      setStatus("idle");
      return;
    }
    setStatus("loading");
    let cancelled = false;
    const handle = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `${apiBaseUrl}/public/${teamId}/content/documentation/search?q=${encodeURIComponent(q)}&k=12`,
        );
        if (!res.ok) throw new Error(`Search failed (${res.status})`);
        const body = (await res.json()) as { items: DocsSearchHit[] };
        if (cancelled) return;
        setHits(docsPageHits(body.items));
        setStatus("done");
      } catch {
        if (cancelled) return;
        setHits([]);
        setStatus("error");
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [apiBaseUrl, teamId, q, searching]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="search" className="shrink-0 px-3 pb-2 pt-3">
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            theme={theme}
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="Search docs"
            aria-label="Search docs"
            className="h-10 pl-9"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {q.length > 0 && (
          <Button
            theme={theme}
            type="button"
            variant="secondary"
            onClick={() => onAskAi(q)}
            className="mt-1 h-auto w-full justify-between shadow-none gap-2 whitespace-normal px-3 py-2.5 text-left"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Sparkles aria-hidden className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0 break-words">Ask AI about “{q}”</span>
            </span>
            <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-primary" />
          </Button>
        )}

        {searching ? (
          <div className="mt-3 flex flex-col">
            <div role="status" aria-live="polite" className="px-1 pb-1">
              <Caption theme={theme}>
                {status === "loading"
                  ? "Searching…"
                  : status === "error"
                    ? "Couldn't search the docs. Try again."
                    : hits.length === 0
                      ? "No pages match"
                      : hits.length === 1
                        ? "1 page matches"
                        : `${hits.length} pages match`}
              </Caption>
            </div>
            <ul className="flex flex-col divide-y divide-border">
              {hits.map((hit) => (
                <li key={hit.documentId}>
                  <Button
                    theme={theme}
                    type="button"
                    variant="ghost"
                    onClick={() => onOpenPage(hit.slug, hit.anchor)}
                    className="h-auto w-full shadow-none flex-col items-start gap-0.5 whitespace-normal px-1 py-3 text-left"
                  >
                    {sectionBySlug.get(hit.slug) && (
                      <Caption theme={theme}>{sectionBySlug.get(hit.slug)}</Caption>
                    )}
                    <Text2 theme={theme} className="font-semibold">
                      {hit.title ?? hit.slug}
                      {hit.heading && hit.heading !== hit.title
                        ? ` › ${hit.heading}`
                        : ""}
                    </Text2>
                    {hit.content && (
                      <Caption theme={theme}>{searchSnippet(hit.content)}</Caption>
                    )}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <nav aria-label="Docs" className="mt-2 flex flex-col gap-3">
            {nav.map((section) => (
              <div key={section.name} className="flex flex-col">
                <h3 className="px-1 pb-1 pt-1">
                  <Caption theme={theme} className="font-medium">
                    {section.name}
                  </Caption>
                </h3>
                <ul className="flex flex-col">
                  {section.pages.map((item) => (
                    <li key={item.slug}>
                      <Button
                        theme={theme}
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenPage(item.slug, null)}
                        className="h-auto w-full shadow-none justify-between gap-2 whitespace-normal px-1 py-2.5 text-left font-normal"
                      >
                        <Text2 theme={theme}>{item.title}</Text2>
                        <ChevronRight
                          aria-hidden
                          className="h-4 w-4 shrink-0 text-muted-foreground"
                        />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}

function DocsPage({
  apiBaseUrl,
  teamId,
  page,
  section,
  siteOrigin,
  siteHosts,
  docsSlugs,
  cache,
  onOpenPage,
  onBack,
}: {
  apiBaseUrl: string;
  teamId: string;
  page: DocsPageRef;
  section: string | null;
  siteOrigin: string;
  siteHosts: string[];
  docsSlugs: Map<string, string>;
  cache: Map<string, LoadedPage>;
  onOpenPage: (page: DocsPageRef) => void;
  onBack: () => void;
}) {
  const theme = useSiteThemeStyle();
  const docTheme = useMemo(() => compactDocTheme(theme), [theme]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<{
    slug: string;
    page: LoadedPage;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const slugSet = useMemo(() => new Set(docsSlugs.keys()), [docsSlugs]);

  useEffect(() => {
    const cached = cache.get(page.slug);
    if (cached) {
      setLoaded({ slug: page.slug, page: cached });
      setFailed(false);
      return;
    }
    let cancelled = false;
    setFailed(false);
    void (async () => {
      try {
        void loadRichText();
        const res = await fetch(
          `${apiBaseUrl}/public/${teamId}/content/documentation/by-slug?slug=${encodeURIComponent(page.slug)}`,
        );
        if (!res.ok) throw new Error(`Page failed (${res.status})`);
        const body = (await res.json()) as {
          title: string | null;
          content: TextEditorContent | null;
        };
        if (body.content && !(await loadRichText())) {
          throw new Error("Rich text failed to load");
        }
        const next = { title: body.title, content: body.content };
        cache.set(page.slug, next);
        if (!cancelled) setLoaded({ slug: page.slug, page: next });
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, teamId, page.slug, attempt, cache]);

  const current = loaded?.slug === page.slug ? loaded.page : null;

  // Start at the top, or at the anchor (a citation or a `#heading` link).
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !current) return;
    const target = page.anchor
      ? container.querySelector<HTMLElement>(`[id="${CSS.escape(page.anchor)}"]`)
      : null;
    if (target) target.scrollIntoView({ block: "start" });
    else container.scrollTop = 0;
  }, [current, page.anchor]);

  const onClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest("a");
    const href = anchor?.getAttribute("href");
    if (!anchor || !href) return;
    event.preventDefault();
    const target = docsLinkTarget(href, siteOrigin, slugSet);
    if (target.kind === "doc") {
      onOpenPage({ slug: target.slug, anchor: target.anchor, from: page.from });
    } else if (target.kind === "anchor") {
      scrollRef.current
        ?.querySelector<HTMLElement>(`[id="${CSS.escape(target.anchor)}"]`)
        ?.scrollIntoView({ block: "start", behavior: "smooth" });
    } else {
      window.open(target.href, "_blank", "noopener,noreferrer");
    }
  };

  const title = current?.title ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-2 py-1.5">
        <Button
          theme={theme}
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="gap-1.5 px-2 shadow-none"
        >
          <ArrowLeft aria-hidden className="h-4 w-4" />
          {page.from === "chat" ? "Back to chat" : "All docs"}
        </Button>
        <Button
          theme={theme}
          variant="ghost"
          size="icon"
          className="shadow-none"
          asChild
        >
          <a
            href={docsPageUrl(siteOrigin, page.slug, page.anchor)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${title ?? "this page"} in a new tab`}
            title="Open in new tab"
          >
            <ExternalLink aria-hidden className="h-4 w-4" />
          </a>
        </Button>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {failed ? (
          <div className="flex flex-col items-start gap-2">
            <Text2 theme={theme}>Couldn&apos;t load this page.</Text2>
            <Button
              theme={theme}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAttempt((n) => n + 1)}
            >
              Try again
            </Button>
          </div>
        ) : !current ? (
          <div role="status">
            <Caption theme={theme}>Loading…</Caption>
          </div>
        ) : (
          <article className="flex flex-col gap-3" onClickCapture={onClickCapture}>
            {section && <Caption theme={theme}>{section}</Caption>}
            <Header1 theme={docTheme}>{title ?? page.slug}</Header1>
            {current.content && (
              <div className="min-w-0 break-words [&_pre]:overflow-x-auto">
                {renderRichText({
                  json: current.content,
                  theme: docTheme,
                  profile: "documentation",
                  siteHosts,
                })}
              </div>
            )}
          </article>
        )}
      </div>
    </div>
  );
}
