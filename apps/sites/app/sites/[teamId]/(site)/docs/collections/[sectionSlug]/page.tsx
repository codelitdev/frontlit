import { samePathLinks } from "@/lib/site-languages";
import type { Metadata, ResolvingMetadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BUILD_TEAM_ID, getCanonicalHost, getSettings } from "@/lib/api";
import { resolveSeo } from "@/lib/seo";
import { API_PUBLIC_URL } from "@/lib/config";
import { SiteChrome } from "@/components/site-chrome";
import { ThemedDocCollection } from "@/components/themed-docs";
import { loadDocsTree } from "@/lib/docs-tree";
import { resolveDocsLocale } from "@/lib/docs-page";
import { DocsLangScope } from "@/components/docs-lang-scope";

interface Props {
  /** `locale` is set on `/<locale>/docs/collections/…` (docs i18n PRD D3). */
  params: Promise<{ teamId: string; sectionSlug: string; locale?: string }>;
}

export function generateStaticParams() {
  return [{ sectionSlug: BUILD_TEAM_ID }];
}

export async function generateMetadata(
  { params }: Props,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { teamId, sectionSlug, locale: segment } = await params;
  const context = await resolveDocsLocale(teamId, segment);
  if (!context) return {};
  const [collections, settings, previous] = await Promise.all([
    loadDocsTree(teamId, context.locale),
    getSettings(teamId),
    parent,
  ]);
  const collection = collections.find((item) => item.slug === sectionSlug);
  if (!collection) return {};

  const seo = resolveSeo(
    { title: collection.name, fallbackName: collection.name },
    settings,
    previous.title?.absolute || "Website",
  );

  return {
    title: seo.title,
    description: seo.description ?? undefined,
    alternates: {
      canonical: `https://${await getCanonicalHost(teamId)}${context.lang.base}/collections/${sectionSlug}`,
    },
  };
}

export default async function DocCollectionPage({ params }: Props) {
  const { teamId, sectionSlug, locale: segment } = await params;
  const context = await resolveDocsLocale(teamId, segment);
  if (!context) notFound();
  const collections = await loadDocsTree(teamId, context.locale);
  const collection = collections.find((item) => item.slug === sectionSlug);
  if (!collection) notFound();
  if (collection.api) redirect(collection.api.href);

  return (
    <SiteChrome
      teamId={teamId}
      locale={context.locale}
      languageLinks={samePathLinks(
        await getSettings(teamId),
        context.locale,
        `/docs/collections/${sectionSlug}`,
      )}
    >
      <DocsLangScope lang={context.lang.lang}>
        <ThemedDocCollection
          collection={collection}
          teamId={teamId}
          publicApiBaseUrl={API_PUBLIC_URL}
          lang={context.lang}
        />
      </DocsLangScope>
    </SiteChrome>
  );
}
