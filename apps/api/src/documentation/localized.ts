/**
 * One language's view of the live docs for the public site (docs i18n PRD
 * D3–D5). Navigation always lists every default-language page: a published
 * translation replaces it, and an untranslated page falls back to the
 * default-language text, flagged so the site can show a notice and noindex.
 */
import { eq } from "drizzle-orm";
import { docsLocaleSegment } from "@frontlit/api-contract";
import { db } from "../db/client";
import { documentationSettings } from "../db/schema";
import { mapLinkHrefs } from "./file-links";
import { readDocumentation } from "./publications";

const DOCS_LINK = /^\/docs\/([^#?]+)(.*)$/;

export async function readLocalizedDocumentation(
  teamId: string,
  expected: { publicationId?: string | null; policyEpoch?: number } | undefined,
  requested?: string | null,
) {
  const [live, settings] = await Promise.all([
    readDocumentation(teamId, expected, { locale: "*" }),
    db.query.documentationSettings.findFirst({
      where: eq(documentationSettings.teamId, teamId),
    }),
  ]);
  const defaultLocale = settings?.defaultLocale ?? "en";
  const locales = settings?.locales ?? [];
  const locale = requested && requested !== defaultLocale ? requested : null;
  if (locale && !locales.includes(locale)) return null;

  const sources = live.items.filter((item) => !item.locale);
  const translations = live.items.filter(
    (item) => item.locale && locales.includes(item.locale),
  );
  const translationOf = (sourceId: string, code: string) =>
    translations.find((t) => t.translationOf === sourceId && t.locale === code);
  const sourceBySlug = new Map(sources.map((source) => [source.slug, source]));
  const prefix = locale ? `/${docsLocaleSegment(locale)}` : "";
  // Links to translated pages stay in this language (acceptance I10).
  const localizeLink = (href: string) => {
    const match = DOCS_LINK.exec(href);
    const target = match && sourceBySlug.get(decodeURIComponent(match[1]));
    const translated = target && locale && translationOf(target.documentId, locale);
    return translated ? `${prefix}/docs/${translated.slug}${match![2]}` : href;
  };

  const items = sources.map((source) => {
    const translation = locale ? translationOf(source.documentId, locale) : undefined;
    const shown = translation ?? source;
    return {
      ...shown,
      // Fallback text is read in this language too, so its links localize.
      content: locale ? mapLinkHrefs(shown.content, localizeLink) : shown.content,
      // Section and order belong to the source page (D5).
      meta: {
        ...shown.meta,
        sectionId: source.meta?.sectionId,
        order: source.meta?.order ?? 0,
      },
      locale,
      fallback: Boolean(locale && !translation),
      sourceSlug: source.slug,
      alternates: Object.fromEntries([
        [defaultLocale, source.slug],
        ...translations
          .filter((t) => t.translationOf === source.documentId)
          .map((t) => [t.locale, t.slug]),
      ]) as Record<string, string>,
      /** Each published language's title, for the sitemap and llms.txt. */
      titles: Object.fromEntries([
        [defaultLocale, source.title],
        ...translations
          .filter((t) => t.translationOf === source.documentId)
          .map((t) => [t.locale, t.title]),
      ]) as Record<string, string | null>,
    };
  });
  return {
    ...live,
    defaultLocale,
    locales,
    items,
    sections: live.sections.map((section: any) => ({
      ...section,
      name: (locale && section.labels?.[locale]?.trim()) || section.name,
    })),
  };
}
