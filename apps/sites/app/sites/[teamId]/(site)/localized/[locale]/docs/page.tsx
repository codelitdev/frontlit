import { samePathLinks } from "@/lib/site-languages";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCanonicalHost, getSettings } from "@/lib/api";
import { API_PUBLIC_URL } from "@/lib/config";
import { SiteChrome } from "@/components/site-chrome";
import { Section } from "@frontlit/page-builder/primitives/server";
import { ThemedDocumentationFeed } from "@/components/themed-docs";
import { DocsLangScope } from "@/components/docs-lang-scope";
import { loadDocsTree } from "@/lib/docs-tree";
import { resolveDocsLocale } from "@/lib/docs-page";
import { getTeamThemeStyle } from "@/lib/team-theme";

/**
 * `/<locale>/docs` (docs i18n PRD D3). The default-language `/docs` is a
 * builder page; a translated docs area shows the docs feed in its language.
 */
interface Props {
  params: Promise<{ teamId: string; locale: string }>;
}

export function generateStaticParams() {
  return [{ locale: "fr" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { teamId, locale: segment } = await params;
  const context = await resolveDocsLocale(teamId, segment);
  if (!context) return {};
  const [settings, host] = await Promise.all([
    getSettings(teamId),
    getCanonicalHost(teamId),
  ]);
  const index = !settings?.hideFromSearch;
  return {
    title: context.lang.strings.helpCenter,
    alternates: { canonical: `https://${host}${context.lang.base}` },
    robots: { index, follow: index },
  };
}

export default async function LocalizedDocsIndexPage({ params }: Props) {
  const { teamId, locale: segment } = await params;
  const context = await resolveDocsLocale(teamId, segment);
  if (!context) notFound();
  const [collections, theme] = await Promise.all([
    loadDocsTree(teamId, context.locale),
    getTeamThemeStyle(teamId),
  ]);
  return (
    <SiteChrome
      teamId={teamId}
      locale={context.locale}
      languageLinks={samePathLinks(await getSettings(teamId), context.locale, "/docs")}
    >
      <DocsLangScope lang={context.lang.lang}>
        <Section theme={theme}>
          <ThemedDocumentationFeed
            title={context.lang.strings.helpCenter}
            subtitle={null}
            collections={collections}
            teamId={teamId}
            publicApiBaseUrl={API_PUBLIC_URL}
            lang={context.lang}
          />
        </Section>
      </DocsLangScope>
    </SiteChrome>
  );
}
