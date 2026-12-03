"use client";

import type { ChatSource } from "@/lib/use-visitor-chat";
import { publicContentPath } from "@frontlit/api-contract";
import { Caption, Text2 } from "@frontlit/page-builder/primitives/server";
import { useSiteThemeStyle } from "@/lib/site-theme-context";
import { opensInDocsTab } from "@/lib/chat-docs";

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
    <div className="mt-1.5 px-1">
      <Caption theme={theme}>Sources</Caption>
      <ol className="mt-0.5 flex flex-col gap-0.5">
        {unique.map((source, index) => (
          <li key={source.documentId}>
            <a
              href={
                source.url ??
                `${siteOrigin}${publicContentPath(source.kind, source.slug, source.anchor)}`
              }
              target="_blank"
              rel="noreferrer"
              onClick={
                onOpenDoc && opensInDocsTab(source)
                  ? (event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                      event.preventDefault();
                      onOpenDoc(source.slug, source.anchor);
                    }
                  : undefined
              }
            >
              <Text2 theme={theme} className="underline">
                [{index + 1}] {source.title ?? source.slug}
              </Text2>
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}
