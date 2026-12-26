"use client";

import type { ChatSource } from "@/lib/use-visitor-chat";
import { publicContentPath } from "@frontlit/api-contract/content-paths";
import { ChevronRight, ExternalLink } from "lucide-react";
import { Caption, PageCard, Text2 } from "@frontlit/page-builder/primitives/server";
import { useSiteThemeStyle } from "@/lib/site-theme-context";
import { opensInDocsTab } from "@/lib/chat-docs";

const KIND_LABEL: Record<NonNullable<ChatSource["kind"]>, string> = {
  doc: "Docs",
  blog: "Blog",
  changelog: "Changelog",
  page: "Page",
  "api-operation": "API reference",
};

/** The second line of a source card: where the source lives. */
function sourceWhere(source: ChatSource): string {
  if (source.url) {
    try {
      const url = new URL(source.url);
      return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
    } catch {
      return source.url;
    }
  }
  return KIND_LABEL[source.kind ?? "doc"];
}

export function CitationList({
  sources,
  onOpenDoc,
  siteOrigin = "",
}: {
  sources?: ChatSource[] | null;
  /** The team site's origin when shown in the embed, whose host only serves
   * the widget. Empty on the team's own site, where paths are relative. */
  siteOrigin?: string;
  /** Given in the chat widget when the team has docs: doc citations open
   * there instead of in a new tab. */
  onOpenDoc?: (slug: string, anchor: string | null) => void;
}) {
  const theme = useSiteThemeStyle();
  if (!sources?.length) return null;
  const unique = sources.filter(
    (source, index, list) =>
      list.findIndex((item) => item.documentId === source.documentId) === index,
  );
  return (
    <ol aria-label="Sources" className="mt-2 flex w-full flex-col gap-1.5">
      {unique.map((source, index) => {
        const inWidget = Boolean(onOpenDoc) && opensInDocsTab(source);
        const Icon = inWidget ? ChevronRight : ExternalLink;
        return (
          <li key={source.documentId}>
            <a
              href={
                source.url ??
                `${siteOrigin}${publicContentPath(source.kind, source.slug, source.anchor)}`
              }
              target="_blank"
              rel="noreferrer"
              className="block"
              onClick={
                inWidget && onOpenDoc
                  ? (event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                      event.preventDefault();
                      onOpenDoc(source.slug, source.anchor);
                    }
                  : undefined
              }
            >
              <PageCard
                theme={theme}
                className="flex items-center gap-3 border border-border bg-muted/50 px-3 py-2 shadow-none transition-colors hover:bg-muted"
              >
                <Caption
                  theme={theme}
                  className="w-3 shrink-0 font-medium text-foreground"
                >
                  {index + 1}
                </Caption>
                <span className="flex min-w-0 flex-1 flex-col">
                  <Text2
                    theme={theme}
                    component="span"
                    className="truncate font-medium"
                  >
                    {source.title ?? source.slug}
                  </Text2>
                  <Caption theme={theme} className="truncate leading-5">
                    {sourceWhere(source)}
                  </Caption>
                </span>
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </PageCard>
            </a>
          </li>
        );
      })}
    </ol>
  );
}
