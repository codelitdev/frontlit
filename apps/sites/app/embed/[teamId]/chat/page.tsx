import { Suspense } from "react";
import { notFound } from "next/navigation";
import {
  getCanonicalHost,
  getChatbotSettings,
  getDocumentationSnapshot,
} from "@/lib/api";
import { API_PUBLIC_URL, EMBED_ORIGIN } from "@/lib/config";
import { buildDocsTree } from "@/lib/docs-tree";
import { chatDocsNav, siteOriginFor } from "@/lib/chat-docs";
import { loadSiteTheme } from "@/lib/load-site-theme";
import { ChatPanel } from "@/components/chat-panel";

interface Props {
  params: Promise<{ teamId: string }>;
  searchParams: Promise<{ layout?: string }>;
}

/** The chat UI the embed loader iframes, at `embed.<domain>/<teamId>/chat`
 * (proxy.ts). `?layout=` is read per request; the settings behind it are
 * cached. */
export default function EmbedChatPage(props: Props) {
  return (
    <Suspense fallback={null}>
      <EmbedChat {...props} />
    </Suspense>
  );
}

async function EmbedChat({ params, searchParams }: Props) {
  const [{ teamId }, { layout: layoutParam }] = await Promise.all([
    params,
    searchParams,
  ]);
  const [settings, siteTheme, docs, canonicalHost] = await Promise.all([
    getChatbotSettings(teamId),
    loadSiteTheme(teamId),
    getDocumentationSnapshot(teamId),
    getCanonicalHost(teamId),
  ]);
  if (!settings?.enabled) notFound();
  const layout = layoutParam === "docked" ? "docked" : "panel";
  const style = settings?.widgetStyle;
  // The Docs tab's navigation comes from the same publication snapshot as
  // the docs site sidebar (docs/chat-widget-docs.md §5.2).
  const docsNav = chatDocsNav(buildDocsTree(docs.sections, docs.items));

  return (
    <>
      {layout === "docked" && (
        // Parent page should show through around the docked composer/sheet.

        <style
          dangerouslySetInnerHTML={{
            __html: "html,body{background:transparent!important;}",
          }}
        />
      )}
      <div
        className={
          layout === "docked"
            ? "flex h-dvh min-h-0 flex-col overflow-hidden bg-transparent"
            : "flex h-dvh min-h-0 flex-col overflow-hidden bg-background"
        }
      >
        <ChatPanel
          apiBaseUrl={API_PUBLIC_URL}
          teamId={teamId}
          name={settings?.name || "Assistant"}
          greeting={settings?.greeting ?? null}
          accentColor={settings?.accentColor ?? null}
          themeId={siteTheme.themeId}
          themeStyle={siteTheme.themeStyle}
          layout={layout}
          placeholder={style?.inputPlaceholder || "Ask a question…"}
          inputRadius={style?.inputRadius ?? "full"}
          inputWidth={style?.inputWidth ?? "md"}
          docsNav={docsNav}
          siteOrigin={siteOriginFor(canonicalHost, EMBED_ORIGIN)}
          siteHosts={[canonicalHost]}
          starterQuestions={settings?.starterQuestions ?? []}
          aiAnswers={settings?.aiAnswers ?? false}
        />
      </div>
    </>
  );
}
