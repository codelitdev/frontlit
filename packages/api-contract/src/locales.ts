/**
 * Languages docs can be written in (docs i18n PRD D1). Codes are BCP 47 tags
 * in their usual casing; URLs, folders and file suffixes use the lowercase
 * form. Matching is case-insensitive and accepts `_` for `-`.
 */
export const DOCS_LOCALES = [
  { code: "en", name: "English" },
  { code: "fr", name: "Français" },
  { code: "de", name: "Deutsch" },
  { code: "es", name: "Español" },
  { code: "pt-BR", name: "Português (Brasil)" },
  { code: "ja", name: "日本語" },
  { code: "zh-CN", name: "简体中文" },
] as const;

export type DocsLocale = (typeof DOCS_LOCALES)[number]["code"];

/** Codes other tools use for the same language. */
const ALIASES: Record<string, DocsLocale> = {
  "zh-hans": "zh-CN",
  zh: "zh-CN",
  pt: "pt-BR",
};

/** The canonical code for any accepted spelling, or null if not supported. */
export function canonicalDocsLocale(value: unknown): DocsLocale | null {
  if (typeof value !== "string") return null;
  const key = value.trim().replace(/_/g, "-").toLowerCase();
  return (
    DOCS_LOCALES.find((locale) => locale.code.toLowerCase() === key)?.code ??
    ALIASES[key] ??
    null
  );
}

/** The lowercase form used in URLs, folder names and file suffixes. */
export function docsLocaleSegment(locale: string): string {
  return locale.toLowerCase();
}

export function docsLocaleName(locale: string): string {
  return DOCS_LOCALES.find((item) => item.code === locale)?.name ?? locale;
}

/** Every allowlisted code is a reserved first URL segment (D3). */
export function isDocsLocaleSegment(segment: string): boolean {
  return DOCS_LOCALES.some((locale) => docsLocaleSegment(locale.code) === segment);
}
