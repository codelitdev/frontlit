import { canonicalDocsLocale, docsLocaleName } from "@frontlit/api-contract";
import { getDocumentationSnapshot, type PublicDocumentation } from "@/lib/api";
import { docsLang, docsPath, type DocsLang } from "@/lib/docs-locale";
import type { LanguageLink } from "@frontlit/page-builder";

export interface DocsLocaleContext {
  /** A translation locale, or null on the default-language routes. */
  locale: string | null;
  defaultLocale: string;
  locales: string[];
  lang: DocsLang;
}

/**
 * The docs language for a route: the default language at `/docs`, or the
 * `/<locale>/docs` segment when this team publishes in it. Null means the
 * segment isn't one of the team's languages (404).
 */
export async function resolveDocsLocale(
  teamId: string,
  segment?: string,
): Promise<DocsLocaleContext | null> {
  const { defaultLocale, locales } = await getDocumentationSnapshot(teamId);
  if (!segment)
    return {
      locale: null,
      defaultLocale,
      locales,
      lang: docsLang(null, defaultLocale),
    };
  const locale = canonicalDocsLocale(segment);
  if (!locale || !locales.includes(locale) || segment !== segment.toLowerCase())
    return null;
  return { locale, defaultLocale, locales, lang: docsLang(locale, defaultLocale) };
}

/** This page in every docs language, for the footer language menu (pages
 * i18n PRD P5); untranslated ones link to their fallback. */
export function languageOptions(
  context: DocsLocaleContext,
  doc: PublicDocumentation,
): LanguageLink[] {
  const sourceSlug = doc.sourceSlug ?? doc.slug;
  return [context.defaultLocale, ...context.locales].map((code) => ({
    locale: code,
    label: docsLocaleName(code),
    href: docsPath(code, context.defaultLocale, doc.alternates?.[code] ?? sourceSlug),
    current: code === (context.locale ?? context.defaultLocale),
  }));
}

/** hreflang alternates for published language versions, plus x-default. */
export function hreflangAlternates(
  host: string,
  context: DocsLocaleContext,
  doc: PublicDocumentation,
): Record<string, string> | undefined {
  const entries = Object.entries(doc.alternates ?? {});
  if (entries.length < 2) return undefined;
  const url = (code: string, slug: string) =>
    `https://${host}${docsPath(code, context.defaultLocale, slug)}`;
  return Object.fromEntries([
    ...entries.map(([code, slug]) => [code, url(code, slug)]),
    ["x-default", url(context.defaultLocale, doc.alternates![context.defaultLocale]!)],
  ]);
}
