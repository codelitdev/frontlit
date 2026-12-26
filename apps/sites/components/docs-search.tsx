"use client";

import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { SiteLink as Link } from "@/components/site-link";
import { Search } from "lucide-react";
import {
  Badge,
  Caption,
  Header4,
  Input,
  PageCard,
  PageCardContent,
  Text2,
} from "@frontlit/page-builder/primitives/server";
import { publicContentPath } from "@frontlit/api-contract/content-paths";
import { useSiteThemeStyle } from "@/lib/site-theme-context";

type Kind = "doc" | "page" | "blog" | "changelog" | "api-operation";

type SearchHit = {
  kind?: Kind;
  documentId: string;
  slug: string;
  title: string | null;
  heading: string | null;
  anchor: string | null;
  content: string;
  snippet?: string;
  matches?: string[];
};

type Group = { key: string; kind: Kind; title: string; hits: SearchHit[] };

const MIN_QUERY = 2;
const SECTIONS_PER_PAGE = 3;
const KIND_LABEL: Record<Kind, string> = {
  doc: "Docs",
  page: "Page",
  blog: "Blog",
  changelog: "Changelog",
  "api-operation": "API",
};

/** Results arrive best first, one per section; show them per page, in the
 * order each page first appears, with its best few sections. */
function groupByPage(hits: SearchHit[]): Group[] {
  const groups = new Map<string, Group>();
  for (const hit of hits) {
    const kind = hit.kind ?? "doc";
    const key = `${kind}:${hit.documentId}`;
    const group = groups.get(key) ?? {
      key,
      kind,
      title: hit.title ?? hit.slug,
      hits: [],
    };
    const anchorKey = hit.anchor ?? "";
    if (
      group.hits.length < SECTIONS_PER_PAGE &&
      !group.hits.some((h) => (h.anchor ?? "") === anchorKey)
    )
      group.hits.push(hit);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Wraps the matched words (at word starts) in <mark>. */
function highlight(text: string, matches: string[] | undefined): ReactNode {
  const words = (matches ?? []).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!words.length) return text;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(${words.map(escapeRegExp).join("|")})`,
    "giu",
  );
  return text.split(pattern).map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-sm bg-primary/20 px-0.5 text-inherit">
        {part}
      </mark>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

export function DocsSearch({
  teamId,
  publicApiBaseUrl,
  size = "lg",
  wideResults = false,
  locale = null,
  placeholder = "Search for articles…",
  label = "Search documentation",
  noMatches = "No matching articles.",
}: {
  teamId: string;
  publicApiBaseUrl: string;
  size?: "sm" | "lg";
  /** Lets results extend past a narrow input (the docs sidebar). */
  wideResults?: boolean;
  /** A translated docs area searches only its own language. */
  locale?: string | null;
  placeholder?: string;
  label?: string;
  noMatches?: string;
}) {
  const theme = useSiteThemeStyle();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "loading" | "empty">("idle");
  const [active, setActive] = useState(-1);
  const optionRefs = useRef<(HTMLAnchorElement | null)[]>([]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < MIN_QUERY) {
      setHits([]);
      setStatus("idle");
      return;
    }
    setStatus("loading");
    // A slower response for an earlier query must not replace this one.
    const controller = new AbortController();
    const handle = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `${publicApiBaseUrl}/public/${teamId}/content/documentation/search?q=${encodeURIComponent(q)}&k=20${locale ? `&locale=${encodeURIComponent(locale)}` : ""}`,
          { signal: controller.signal },
        );
        if (!res.ok) {
          setHits([]);
          setStatus("empty");
          return;
        }
        const body = (await res.json()) as { items: SearchHit[] };
        setHits(body.items);
        setActive(-1);
        setStatus(body.items.length === 0 ? "empty" : "idle");
        setOpen(true);
      } catch {
        if (controller.signal.aborted) return;
        setHits([]);
        setStatus("empty");
      }
    }, 150);
    return () => {
      controller.abort();
      window.clearTimeout(handle);
    };
  }, [publicApiBaseUrl, query, teamId, locale]);

  const groups = useMemo(() => groupByPage(hits), [hits]);
  const options = groups.flatMap((group) => group.hits);
  const hrefFor = (hit: SearchHit) =>
    `${locale && (hit.kind ?? "doc") === "doc" ? `/${locale.toLowerCase()}` : ""}${publicContentPath(hit.kind ?? "doc", hit.slug, hit.anchor)}`;
  const optionId = (index: number) => `${listId}-option-${index}`;

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!options.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (active + step + options.length) % options.length;
      setActive(next);
      optionRefs.current[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      optionRefs.current[active >= 0 ? active : 0]?.click();
    }
  }

  let optionIndex = -1;
  return (
    <div className="relative w-full">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          theme={theme}
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => hits.length > 0 && setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          placeholder={placeholder}
          aria-label={label}
          aria-controls={listId}
          aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          className={size === "lg" ? "h-12 pl-10 text-base shadow-sm" : "h-10 pl-10"}
        />
      </div>
      {open &&
        query.trim().length >= MIN_QUERY &&
        (groups.length > 0 || status === "empty") && (
          <PageCard
            theme={theme}
            className={`absolute z-20 mt-2 max-h-[70vh] w-full overflow-auto shadow-lg ${wideResults ? "@3xl:w-[28rem] @3xl:min-w-full" : ""}`}
          >
            <ul id={listId} role="listbox" aria-label={label}>
              {status === "empty" ? (
                <li>
                  <PageCardContent theme={theme}>
                    <Text2 theme={theme}>{noMatches}</Text2>
                  </PageCardContent>
                </li>
              ) : (
                groups.map((group) => (
                  <li
                    key={group.key}
                    role="presentation"
                    className="border-b last:border-b-0"
                  >
                    <PageCardContent
                      theme={theme}
                      className="flex items-center justify-between gap-2 pb-1"
                    >
                      <Header4 theme={theme}>
                        {highlight(group.title, group.hits[0].matches)}
                      </Header4>
                      <Badge theme={theme} variant="outline">
                        {KIND_LABEL[group.kind]}
                      </Badge>
                    </PageCardContent>
                    <ul role="presentation" className="pb-2">
                      {group.hits.map((hit) => {
                        const index = ++optionIndex;
                        return (
                          <li key={`${hit.anchor ?? ""}:${index}`} role="presentation">
                            <Link
                              ref={(element: HTMLAnchorElement | null) => {
                                optionRefs.current[index] = element;
                              }}
                              id={optionId(index)}
                              href={hrefFor(hit)}
                              role="option"
                              aria-selected={index === active}
                              onMouseEnter={() => setActive(index)}
                              className={`block ${index === active ? "bg-muted" : ""}`}
                            >
                              <PageCardContent
                                theme={theme}
                                className="flex flex-col gap-1 py-2"
                              >
                                {hit.heading && hit.heading !== group.title && (
                                  <Text2 theme={theme}>
                                    {highlight(hit.heading, hit.matches)}
                                  </Text2>
                                )}
                                {hit.snippet && (
                                  <Caption theme={theme} className="line-clamp-2">
                                    {highlight(hit.snippet, hit.matches)}
                                  </Caption>
                                )}
                              </PageCardContent>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))
              )}
            </ul>
          </PageCard>
        )}
    </div>
  );
}
