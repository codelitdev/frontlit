import type { Metadata, ResolvingMetadata } from "next";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { docsLocaleName } from "@frontlit/api-contract";
import {
  hreflangAlternates,
  languageOptions,
  resolveDocsLocale,
} from "@/lib/docs-page";
import { docsPath } from "@/lib/docs-locale";
import { extractDocHeadings } from "@/lib/extract-doc-headings";
import {
  BUILD_TEAM_ID,
  getApiOperation,
  getApiReference,
  getCanonicalHost,
  getDocumentationBySlug,
  getSettings,
} from "@/lib/api";
import { resolveSeo, siteImageUrl } from "@/lib/seo";
import { serializeJsonLd, techArticleJsonLd } from "@frontlit/site-seo";
import { API_PUBLIC_URL } from "@/lib/config";
import { SiteChrome } from "@/components/site-chrome";
import { ThemedDocArticle } from "@/components/themed-docs";
import { DocsLangScope } from "@/components/docs-lang-scope";
import {
  ThemedApiLanding,
  ThemedApiOperation,
} from "@/components/api-reference/api-reference";
import { API_REFERENCE_LABEL, collectionHref, loadDocsTree } from "@/lib/docs-tree";

interface Props {
  /** `locale` is set on `/<locale>/docs/…` (docs i18n PRD D3). */
  params: Promise<{ teamId: string; slug: string[]; locale?: string }>;
}

export function generateStaticParams() {
  return [{ slug: [BUILD_TEAM_ID] }];
}

/** Paths under the API reference's mount belong to it, not to docs pages. */
async function apiTarget(teamId: string, slug: string) {
  const reference = await getApiReference(teamId);
  if (!reference) return null;
  if (slug === reference.mount) return { reference, operation: null };
  if (!slug.startsWith(`${reference.mount}/`)) return null;
  const found = await getApiOperation(teamId, slug);
  return { reference, operation: found?.operation ?? null, missing: !found };
}

async function apiMetadata(
  teamId: string,
  slug: string,
  title: string,
  description: string | undefined,
): Promise<Metadata> {
  const settings = await getSettings(teamId);
  const url = `https://${await getCanonicalHost(teamId)}/docs/${slug}`;
  const index = !settings?.hideFromSearch;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      url,
      type: "article",
      title,
      description,
      images: [{ url: siteImageUrl(settings) }],
    },
    robots: { index, follow: index },
  };
}

export async function generateMetadata(
  { params }: Props,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { teamId, slug: segments, locale: segment } = await params;
  const slug = segments.join("/");
  const context = await resolveDocsLocale(teamId, segment);
  if (!context) return {};
  const api = context.locale ? null : await apiTarget(teamId, slug);
  if (api) {
    if (!api.operation)
      return api.missing
        ? {}
        : apiMetadata(
            teamId,
            slug,
            `${API_REFERENCE_LABEL} – ${api.reference.info.title}`,
            api.reference.info.description?.kind === "text"
              ? api.reference.info.description.text.slice(0, 200)
              : `${api.reference.info.title}: ${api.reference.groups.reduce((n, g) => n + g.operations.length, 0)} endpoints.`,
          );
    const text =
      api.operation.description?.kind === "text"
        ? api.operation.description.text
        : undefined;
    return apiMetadata(
      teamId,
      slug,
      // A bare-path title needs its method to tell GET and POST /x apart.
      `${api.operation.title === api.operation.path ? `${api.operation.method.toUpperCase()} ` : ""}${api.operation.title} – ${API_REFERENCE_LABEL}`,
      text?.slice(0, 200) ??
        `${api.operation.method.toUpperCase()} ${api.operation.path}`,
    );
  }
  const [doc, settings, previous] = await Promise.all([
    getDocumentationBySlug(teamId, slug, context.locale),
    getSettings(teamId),
    parent,
  ]);
  if (!doc) return {};
  const host = await getCanonicalHost(teamId);

  const seo = resolveSeo(
    {
      title: doc.title,
      description: doc.excerpt,
      image: doc.featuredImage,
    },
    settings,
    previous.title?.absolute || "Website",
  );

  // A fallback page points at the default-language original and stays out
  // of search (D4).
  const url = `https://${host}${docsPath(
    doc.fallback ? null : context.locale,
    context.defaultLocale,
    doc.fallback ? (doc.sourceSlug ?? slug) : slug,
  )}`;
  const index = seo.robotsIndex && !settings?.hideFromSearch && !doc.fallback;
  return {
    title: seo.title,
    description: seo.description ?? undefined,
    alternates: {
      canonical: url,
      languages: doc.fallback ? undefined : hreflangAlternates(host, context, doc),
    },
    openGraph: {
      url,
      type: "article",
      title: seo.title,
      description: seo.description ?? undefined,
      images: [{ url: seo.imageUrl }],
    },
    robots: { index, follow: index },
  };
}

export default async function DocPage({ params }: Props) {
  const { teamId, slug: segments, locale: segment } = await params;
  const slug = segments.join("/");
  const context = await resolveDocsLocale(teamId, segment);
  if (!context) notFound();
  const { locale, lang } = context;
  const api = await apiTarget(teamId, slug);
  // The API reference isn't translated; it lives at /docs only.
  if (api && locale) redirect(`/docs/${slug}`);
  if (api) {
    if (api.missing) notFound();
    const collections = await loadDocsTree(teamId);
    return (
      <SiteChrome teamId={teamId}>
        {api.operation ? (
          <ThemedApiOperation
            reference={api.reference}
            operation={api.operation}
            route={slug}
            collections={collections}
            teamId={teamId}
            publicApiBaseUrl={API_PUBLIC_URL}
          />
        ) : (
          <ThemedApiLanding
            reference={api.reference}
            collections={collections}
            teamId={teamId}
            publicApiBaseUrl={API_PUBLIC_URL}
          />
        )}
      </SiteChrome>
    );
  }
  const [doc, collections] = await Promise.all([
    getDocumentationBySlug(teamId, slug, locale),
    loadDocsTree(teamId, locale),
  ]);
  if (!doc) {
    // A translation with its own slug owns the source route in its language (D3).
    const moved =
      locale &&
      (await loadDocsTree(teamId, locale))
        .flatMap((c) => c.items)
        .find((item) => item.sourceSlug === slug);
    if (moved) permanentRedirect(`${lang.base}/${moved.slug}`);
    notFound();
  }

  const canonicalHost = await getCanonicalHost(teamId);
  const headings = doc.content ? extractDocHeadings(doc.content) : [];
  const collection =
    collections.find((item) => item.items.some((entry) => entry.slug === slug)) ?? null;
  const collectionUrl = collection ? collectionHref(collection) : null;

  return (
    <SiteChrome
      teamId={teamId}
      locale={locale}
      languageLinks={languageOptions(context, doc)}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(
            techArticleJsonLd({
              title: doc.title ?? slug,
              excerpt: doc.excerpt,
              imageUrl: (doc.featuredImage?.url as string | undefined) ?? null,
              publishedAt: doc.publishedAt,
              updatedAt: doc.updatedAt,
              url: `https://${canonicalHost}${lang.base}/${slug}`,
              breadcrumb: [
                {
                  name: lang.strings.helpCenter,
                  url: `https://${canonicalHost}${lang.base}`,
                },
                ...(collection && collectionUrl
                  ? [
                      {
                        name: collection.name,
                        url: `https://${canonicalHost}${collectionUrl}`,
                      },
                    ]
                  : []),
                {
                  name: doc.title ?? slug,
                  url: `https://${canonicalHost}${lang.base}/${slug}`,
                },
              ],
            }),
          ),
        }}
      />
      <DocsLangScope lang={lang.lang}>
        <ThemedDocArticle
          title={doc.title}
          content={doc.content}
          featuredImage={doc.featuredImage}
          headings={headings}
          collections={collections}
          currentSlug={slug}
          collection={collection}
          teamId={teamId}
          publicApiBaseUrl={API_PUBLIC_URL}
          lang={lang}
          notice={
            doc.fallback && locale
              ? lang.strings.notTranslated(docsLocaleName(locale))
              : null
          }
        />
      </DocsLangScope>
    </SiteChrome>
  );
}
