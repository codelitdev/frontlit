import {
  type CookieBannerText,
  type CookieCategory,
  type CookieConsentSettings,
  isCookiePolicyUrl,
  type OptionalCookieCategory,
  type UpdateCookieBannerText,
  type UpdateCookieConsentSettings,
} from "@frontlit/api-contract";
import { defaultPageBuilderLabels } from "@frontlit/page-builder/components";

export const CATEGORY_LABELS: Record<CookieCategory, string> = {
  necessary: "Necessary",
  preferences: "Preferences",
  analytics: "Analytics",
  marketing: "Marketing",
};

const OPTIONAL: OptionalCookieCategory[] = ["preferences", "analytics", "marketing"];

/** The banner's built-in English text, from the shared consent package.
 * Shown as placeholders while editing English; an empty field uses the
 * built-in text of the language being edited on the site. */
export const DEFAULT_BANNER_TEXT = {
  title: defaultPageBuilderLabels.cookieBannerTitle,
  description: defaultPageBuilderLabels.cookieBannerDescription,
  categories: {
    preferences: defaultPageBuilderLabels.categoryPreferencesDescription,
    analytics: defaultPageBuilderLabels.categoryAnalyticsDescription,
    marketing: defaultPageBuilderLabels.categoryMarketingDescription,
  } satisfies Record<OptionalCookieCategory, string>,
};

/** Placeholders for the text fields in `locale`: the built-in English text
 * for English. The other languages' built-in text lives with the public
 * site, so their fields explain the fallback instead. */
export function bannerPlaceholders(locale: string) {
  return locale === "en" ? DEFAULT_BANNER_TEXT : null;
}

/** One language's editable text. Empty means the built-in text in that language. */
export type BannerTextDraft = {
  title: string;
  description: string;
  categories: Record<OptionalCookieCategory, { description: string }>;
};

/** The banner form's editable values: one policy link, and the text of
 * every site language keyed by locale (the default language included). */
export type CookieBannerDraft = {
  enabled: boolean;
  policyUrl: string;
  defaultLocale: string;
  texts: Record<string, BannerTextDraft>;
};

function textDraft(text: CookieBannerText | undefined): BannerTextDraft {
  const category = (id: OptionalCookieCategory) => ({
    description: text?.categories[id].description ?? "",
  });
  return {
    title: text?.title ?? "",
    description: text?.description ?? "",
    categories: {
      preferences: category("preferences"),
      analytics: category("analytics"),
      marketing: category("marketing"),
    },
  };
}

export function draftFromSettings(
  settings: CookieConsentSettings,
  languages: { defaultLocale: string; locales: string[] },
): CookieBannerDraft {
  return {
    enabled: settings.enabled,
    policyUrl: settings.policyUrl ?? "",
    defaultLocale: languages.defaultLocale,
    texts: {
      [languages.defaultLocale]: textDraft(settings),
      ...Object.fromEntries(
        languages.locales
          .filter((locale) => locale !== languages.defaultLocale)
          .map((locale) => [locale, textDraft(settings.localized?.[locale])]),
      ),
    },
  };
}

/** The draft with one language's text changed. */
export function withBannerText(
  draft: CookieBannerDraft,
  locale: string,
  change: (text: BannerTextDraft) => BannerTextDraft,
): CookieBannerDraft {
  return {
    ...draft,
    texts: {
      ...draft.texts,
      [locale]: change(draft.texts[locale] ?? textDraft(undefined)),
    },
  };
}

const orNull = (value: string) => (value.trim() ? value.trim() : null);

/** Only what changed in one language's text; null when nothing did. */
function textPatch(
  saved: BannerTextDraft | undefined,
  draft: BannerTextDraft,
): UpdateCookieBannerText | null {
  const before = saved ?? textDraft(undefined);
  const patch: UpdateCookieBannerText = {};
  for (const key of ["title", "description"] as const) {
    if (orNull(before[key]) !== orNull(draft[key])) patch[key] = orNull(draft[key]);
  }
  for (const id of OPTIONAL) {
    const description = orNull(draft.categories[id].description);
    if (orNull(before.categories[id].description) === description) continue;
    patch.categories ??= {};
    patch.categories[id] = { description };
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Only what changed between the saved banner and the form, in every
 * language; null when nothing did. The default language's text goes at the
 * top level, the others under `localized`. */
export function cookieBannerPatch(
  saved: CookieBannerDraft,
  draft: CookieBannerDraft,
): UpdateCookieConsentSettings | null {
  const patch: UpdateCookieConsentSettings = {};
  if (saved.enabled !== draft.enabled) patch.enabled = draft.enabled;
  if (orNull(saved.policyUrl) !== orNull(draft.policyUrl)) {
    patch.policyUrl = orNull(draft.policyUrl);
  }
  for (const [locale, text] of Object.entries(draft.texts)) {
    const changed = textPatch(saved.texts[locale], text);
    if (!changed) continue;
    if (locale === draft.defaultLocale) Object.assign(patch, changed);
    else patch.localized = { ...patch.localized, [locale]: changed };
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Whether a language has any text of its own (else it shows the built-in text). */
export function hasOwnBannerText(text: BannerTextDraft | undefined): boolean {
  if (!text) return false;
  return Boolean(
    orNull(text.title) ||
      orNull(text.description) ||
      OPTIONAL.some((id) => orNull(text.categories[id].description)),
  );
}

/** A path on the site (`/privacy`) or an http(s) link, as the API accepts. */
export const isValidPolicyUrl = isCookiePolicyUrl;
