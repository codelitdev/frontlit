import { docsLocaleName, docsLocaleSegment } from "@frontlit/api-contract";
import type { LanguageLink } from "@frontlit/page-builder";
import type { PublicSettings } from "@/lib/api";

/** The site's languages, default first (pages i18n PRD P1). */
export function siteLocales(settings: PublicSettings | null): {
  defaultLocale: string;
  all: string[];
} {
  const defaultLocale = settings?.defaultLocale ?? "en";
  return { defaultLocale, all: [defaultLocale, ...(settings?.locales ?? [])] };
}

/** `path` (from the site root, e.g. `/pricing` or `/`) in `locale`. */
export function localizedPath(
  locale: string | null,
  defaultLocale: string,
  path: string,
): string {
  if (!locale || locale === defaultLocale) return path;
  const segment = `/${docsLocaleSegment(locale)}`;
  return path === "/" ? segment : `${segment}${path}`;
}

/**
 * The footer language menu (P5): every site language, each linking to
 * `pathIn(locale)`. The default is the current path in each language;
 * routes that aren't localized (blog, changelog) link to each home page.
 */
export function siteLanguageLinks(
  settings: PublicSettings | null,
  current: string | null,
  pathIn: (locale: string) => string,
): LanguageLink[] {
  const { defaultLocale, all } = siteLocales(settings);
  if (all.length < 2) return [];
  return all.map((locale) => ({
    locale,
    label: docsLocaleName(locale),
    href: pathIn(locale),
    current: locale === (current ?? defaultLocale),
  }));
}

/** Links to the same page path in every language. */
export function samePathLinks(
  settings: PublicSettings | null,
  current: string | null,
  path: string,
): LanguageLink[] {
  const { defaultLocale } = siteLocales(settings);
  return siteLanguageLinks(settings, current, (locale) =>
    localizedPath(locale, defaultLocale, path),
  );
}
