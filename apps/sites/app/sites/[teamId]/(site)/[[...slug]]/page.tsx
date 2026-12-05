import type { Metadata, ResolvingMetadata } from "next";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { getCanonicalHost, getPageBySlug, getSettings } from "@/lib/api";
import { pageMetadata } from "@/lib/seo";
import { organizationAndWebsiteJsonLd, serializeJsonLd } from "@frontlit/site-seo";
import { API_PUBLIC_URL } from "@/lib/config";
import { loadSiteTheme } from "@/lib/load-site-theme";
import { SitePageRenderer } from "@/components/site-page-renderer";
import { DocsLangScope } from "@/components/docs-lang-scope";
import { canonicalDocsLocale, toSiteBranding } from "@frontlit/api-contract";
import { localizedPath, samePathLinks, siteLocales } from "@/lib/site-languages";
import { cookieConsentActive } from "@/lib/cookie-consent";

interface Props {
  /** `locale` is set on `/<locale>/…`, which the proxy rewrites to
   * `localized/[locale]` (pages i18n PRD P4). */
  params: Promise<{ teamId: string; slug?: string[]; locale?: string }>;
}

export function generateStaticParams() {
  return [{ slug: [] }];
}

async function loadPage(params: Props["params"]) {
  const { teamId, slug, locale: segment } = await params;
  const path = (slug ?? []).join("/");
  const settings = await getSettings(teamId);
  const { defaultLocale } = siteLocales(settings);
  let locale: string | null = null;
  if (segment) {
    // Only the site's translation languages are served under a prefix;
    // anything else goes to the default-language URL.
    locale = canonicalDocsLocale(segment);
    if (
      !locale ||
      locale === defaultLocale ||
      !settings?.locales?.includes(locale) ||
      segment !== segment.toLowerCase()
    )
      redirect(`/${path}`);
  }
  const page = await getPageBySlug(teamId, path, locale);
  return { teamId, page, path, locale, settings, defaultLocale };
}

export async function generateMetadata(
  { params }: Props,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { teamId, page, locale, settings, defaultLocale } = await loadPage(params);
  if (!page) return {};

  const [previous, host] = await Promise.all([parent, getCanonicalHost(teamId)]);
  const url = (code: string | null) =>
    `https://${host}${localizedPath(code, defaultLocale, `/${page.slug}`)}`;
  const metadata = pageMetadata({
    page,
    settings,
    siteName: previous.title?.absolute || "Website",
    // A fallback page points at the default-language original and stays
    // out of search (P4).
    url: url(page.fallback ? null : locale),
  });
  const translated = page.translatedLocales ?? [];
  return {
    ...metadata,
    alternates: {
      ...metadata.alternates,
      languages:
        !page.fallback && translated.length > 1
          ? Object.fromEntries([
              ...translated.map((code) => [code, url(code)]),
              ["x-default", url(null)],
            ])
          : undefined,
    },
    ...(page.fallback ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function SitePage({ params }: Props) {
  const {
    teamId,
    page,
    path: slugPath,
    locale,
    settings,
    defaultLocale,
  } = await loadPage(params);
  if (!page) {
    // Redirects from site.json only apply to default-language paths where
    // no page exists.
    if (locale) notFound();
    const path = `/${slugPath}`;
    const match = settings?.redirects?.find(
      (redirect) => (redirect.from.replace(/\/+$/, "") || "/") === path,
    );
    if (match) (match.permanent === false ? redirect : permanentRedirect)(match.to);
    notFound();
  }

  const canonicalHost = await getCanonicalHost(teamId);
  const siteTheme = await loadSiteTheme(teamId);
  const renderer = (
    <SitePageRenderer
      layout={page.layout}
      themeId={siteTheme.themeId}
      themeStyle={siteTheme.themeStyle}
      cookieSettingsLink={cookieConsentActive(
        settings?.cookieConsent,
        settings?.codeSnippets,
      )}
      locale={locale ?? defaultLocale}
      pageData={{
        teamId,
        pageSlug: page.slug,
        publicApiBaseUrl: API_PUBLIC_URL,
        ...toSiteBranding(settings),
        languageLinks: samePathLinks(settings, locale, `/${page.slug}`),
      }}
    />
  );

  return (
    <>
      {page.slug === "" && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: serializeJsonLd(
              organizationAndWebsiteJsonLd({
                siteName: settings?.title || page.title || "Website",
                description: settings?.subtitle || page.description || null,
                logoUrl: (settings?.logo?.url as string | undefined) ?? null,
                canonicalHost,
              }),
            ),
          }}
        />
      )}
      {locale ? <DocsLangScope lang={locale}>{renderer}</DocsLangScope> : renderer}
    </>
  );
}
