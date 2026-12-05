import {
  canonicalDocsLocale,
  COOKIE_CATEGORIES,
  type CookieBannerLanguage,
  type CookieBannerText,
  type CookieCategory,
  type CookieConsentSettings,
  type CookieConsentSnapshot,
  OPTIONAL_COOKIE_CATEGORIES,
  type OptionalCookieCategory,
  type PublicCookieConsent,
  type UpdateCookieBannerText,
  type UpdateCookieConsentSettings,
} from "@frontlit/api-contract";
import { categoriesInUse } from "@frontlit/page-builder/consent/core";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import {
  cookieConsentRevisions,
  type StoredCookieBanner,
  type StoredCookieBannerText,
  teamSettings,
} from "../db/schema";
import { type DbExecutor, supportsRowLocks } from "../db/transaction";

/**
 * The public site's cookie banner (docs/cookie-consent.md §10): the
 * categories each code injection field waits for, the banner text in every
 * site language, and a revision the server bumps whenever what the banner
 * shows changes, so visitors are asked again. Each revision's wording is
 * kept in `cookie_consent_revisions`, which consent log entries point at
 * (cookie-consent-log.ts).
 */

/** The banner links the site's privacy policy page when the owner sets no link. */
export const DEFAULT_COOKIE_POLICY_URL = "/privacy";
export const DEFAULT_CODE_CATEGORIES: CookieCategory[] = ["analytics", "marketing"];

/** The cookie consent columns of a `team_settings` row, with the site languages. */
export type CookieConsentState = {
  defaultLocale: string;
  locales: string[];
  codeInjectionHead: string | null;
  codeInjectionBody: string | null;
  codeInjectionHeadCategories: CookieCategory[];
  codeInjectionBodyCategories: CookieCategory[];
  cookieConsentEnabled: boolean;
  cookieBanner: StoredCookieBanner;
  cookieBannerLocalized: Record<string, StoredCookieBannerText>;
  cookieConsentRevision: number;
};

/** A cookie banner change that can't be saved (an unknown language). */
export class CookieConsentSettingsError extends Error {
  readonly code = "INVALID_COOKIE_BANNER_LOCALE";
}

/**
 * A field's categories in a canonical form: de-duplicated, in banner order,
 * and without `necessary` next to optional ones (a list means all of them
 * must be accepted, and `necessary` always is).
 */
export function normalizeCodeCategories(
  categories: readonly CookieCategory[] | null | undefined,
): CookieCategory[] {
  const list = COOKIE_CATEGORIES.filter((id) => categories?.includes(id));
  const optional = list.filter((id) => id !== "necessary");
  if (optional.length > 0) return optional;
  return list.length > 0 ? list : [...DEFAULT_CODE_CATEGORIES];
}

/** The optional categories the banner lists, by the rules the site's
 * `InjectedCode` gates with (from the shared consent package). */
export function stateCategoriesInUse(
  state: CookieConsentState,
): OptionalCookieCategory[] {
  return categoriesInUse([
    {
      html: state.codeInjectionHead,
      category: normalizeCodeCategories(state.codeInjectionHeadCategories),
    },
    {
      html: state.codeInjectionBody,
      category: normalizeCodeCategories(state.codeInjectionBodyCategories),
    },
  ]);
}

/** The site's languages, default first. Removed languages are not listed,
 * so their stored text is ignored (as with per-language headers). */
export function bannerLocales(
  state: Pick<CookieConsentState, "defaultLocale" | "locales">,
) {
  const defaultLocale = state.defaultLocale || "en";
  return [
    defaultLocale,
    ...(state.locales ?? []).filter(
      (locale, index, all) => locale !== defaultLocale && all.indexOf(locale) === index,
    ),
  ];
}

/** The owner's stored text for `locale`: the default language's is the
 * top-level banner; a translation language has its own entry or nothing,
 * never the default language's custom text. */
function storedText(state: CookieConsentState, locale: string): StoredCookieBannerText {
  if (locale === (state.defaultLocale || "en")) return state.cookieBanner ?? {};
  return state.cookieBannerLocalized?.[locale] ?? {};
}

/** What the banner shows in `locale`, for the categories in use. */
export function bannerLanguage(
  state: CookieConsentState,
  locale: string,
  inUse: readonly OptionalCookieCategory[] = stateCategoriesInUse(state),
): CookieBannerLanguage {
  const text = storedText(state, locale);
  return {
    locale,
    title: text.title ?? null,
    description: text.description ?? null,
    categories: inUse.map((id) => ({
      id,
      description: text.categories?.[id]?.description ?? null,
      services: text.categories?.[id]?.services ?? null,
    })),
  };
}

/** Exactly what the banner shows, in every site language. Key order is
 * fixed, so equal banners serialize identically. */
export function cookieConsentSnapshot(
  state: CookieConsentState,
): CookieConsentSnapshot {
  const inUse = stateCategoriesInUse(state);
  return {
    defaultLocale: state.defaultLocale || "en",
    policyUrl: state.cookieBanner?.policyUrl ?? null,
    categories: inUse,
    languages: bannerLocales(state).map((locale) =>
      bannerLanguage(state, locale, inUse),
    ),
  };
}

export function sameCookieConsentSnapshot(
  a: CookieConsentSnapshot | null | undefined,
  b: CookieConsentSnapshot | null | undefined,
): boolean {
  if (!a || !b) return false;
  const canonical = (s: CookieConsentSnapshot) =>
    JSON.stringify([
      s.defaultLocale,
      s.policyUrl,
      s.categories,
      (s.languages ?? []).map((language) => [
        language.locale,
        language.title,
        language.description,
        language.categories.map((c) => [c.id, c.description, c.services]),
      ]),
    ]);
  return canonical(a) === canonical(b);
}

/**
 * The revision the banner should be at: a new one when there is something
 * to gate and the snapshot differs from the current revision's. Editing code
 * within the same categories, or turning the banner on or off, changes
 * nothing it shows, so the revision stays. Pure, for tests;
 * `refreshCookieConsentRevision` applies it.
 */
export function nextCookieConsentRevision(input: {
  current: number;
  currentSnapshot: CookieConsentSnapshot | null;
  snapshot: CookieConsentSnapshot;
}): number {
  if (input.snapshot.categories.length === 0) return input.current;
  if (sameCookieConsentSnapshot(input.currentSnapshot, input.snapshot)) {
    return input.current;
  }
  return input.current + 1;
}

const stateColumns = {
  defaultLocale: teamSettings.defaultLocale,
  locales: teamSettings.locales,
  codeInjectionHead: teamSettings.codeInjectionHead,
  codeInjectionBody: teamSettings.codeInjectionBody,
  codeInjectionHeadCategories: teamSettings.codeInjectionHeadCategories,
  codeInjectionBodyCategories: teamSettings.codeInjectionBodyCategories,
  cookieConsentEnabled: teamSettings.cookieConsentEnabled,
  cookieBanner: teamSettings.cookieBanner,
  cookieBannerLocalized: teamSettings.cookieBannerLocalized,
  cookieConsentRevision: teamSettings.cookieConsentRevision,
};

/**
 * Bumps the team's banner revision when what the banner shows changed, and
 * keeps the new revision's snapshot. Call it after (or inside the
 * transaction of) any change to the code, its categories, the banner or the
 * site languages.
 */
export async function refreshCookieConsentRevision(
  teamId: string,
  executor: Pick<DbExecutor, "select" | "insert" | "update"> = db,
): Promise<number> {
  const query = executor
    .select(stateColumns)
    .from(teamSettings)
    .where(eq(teamSettings.teamId, teamId))
    .limit(1);
  const [state] = await (supportsRowLocks(executor as DbExecutor)
    ? query.for("update")
    : query);
  if (!state) return 0;
  const snapshot = cookieConsentSnapshot(state);
  const [current] = state.cookieConsentRevision
    ? await executor
        .select({ snapshot: cookieConsentRevisions.snapshot })
        .from(cookieConsentRevisions)
        .where(
          and(
            eq(cookieConsentRevisions.teamId, teamId),
            eq(cookieConsentRevisions.revision, state.cookieConsentRevision),
          ),
        )
        .limit(1)
    : [];
  const next = nextCookieConsentRevision({
    current: state.cookieConsentRevision,
    currentSnapshot: current?.snapshot ?? null,
    snapshot,
  });
  if (next === state.cookieConsentRevision) return next;
  await executor
    .insert(cookieConsentRevisions)
    .values({ teamId, revision: next, snapshot });
  await executor
    .update(teamSettings)
    .set({ cookieConsentRevision: next })
    .where(eq(teamSettings.teamId, teamId));
  return next;
}

const blankToNull = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() ? value.trim() : null;

/** One language's stored text with `patch` applied; null or blank restores
 * a field's built-in text. */
function applyTextPatch<T extends StoredCookieBannerText>(
  stored: T | null | undefined,
  patch: UpdateCookieBannerText | undefined,
): T {
  const next = {
    ...(stored ?? {}),
    categories: { ...(stored?.categories ?? {}) },
  } as T;
  for (const key of ["title", "description"] as const) {
    const value = blankToNull(patch?.[key]);
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  for (const id of OPTIONAL_COOKIE_CATEGORIES) {
    const categoryPatch = patch?.categories?.[id];
    if (!categoryPatch) continue;
    const current = { ...(next.categories?.[id] ?? {}) };
    for (const key of ["description", "services"] as const) {
      const value = blankToNull(categoryPatch[key]);
      if (value === undefined) continue;
      if (value === null) delete current[key];
      else current[key] = value;
    }
    if (Object.keys(current).length > 0) next.categories![id] = current;
    else delete next.categories![id];
  }
  if (Object.keys(next.categories ?? {}).length === 0) delete next.categories;
  return next;
}

/** The stored default-language banner with `patch` applied. */
export function applyCookieBannerPatch(
  stored: StoredCookieBanner | null | undefined,
  patch: UpdateCookieConsentSettings | undefined,
): StoredCookieBanner {
  const next = applyTextPatch<StoredCookieBanner>(stored, patch);
  const policyUrl = blankToNull(patch?.policyUrl);
  if (policyUrl === null) delete next.policyUrl;
  else if (policyUrl !== undefined) next.policyUrl = policyUrl;
  return next;
}

/**
 * The stored per-language text with `patch` applied. Keys are the site's
 * translation languages (any accepted spelling); null removes a language's
 * own text. Throws `CookieConsentSettingsError` for any other language,
 * including the default one (its text is the top-level banner).
 */
export function applyLocalizedBannerPatch(
  stored: Record<string, StoredCookieBannerText> | null | undefined,
  patch: UpdateCookieConsentSettings["localized"],
  languages: { defaultLocale: string; locales: string[] },
): Record<string, StoredCookieBannerText> {
  const next = { ...(stored ?? {}) };
  for (const [key, value] of Object.entries(patch ?? {})) {
    const locale = canonicalDocsLocale(key);
    if (
      !locale ||
      locale === languages.defaultLocale ||
      !languages.locales.includes(locale)
    ) {
      throw new CookieConsentSettingsError(
        locale === languages.defaultLocale
          ? `${key} is the site's default language: set its banner text at the top level of cookieConsent.`
          : `${key} is not one of the site's translation languages (${languages.locales.join(", ") || "none"}).`,
      );
    }
    const text = value === null ? {} : applyTextPatch(next[locale], value);
    if (Object.keys(text).length > 0) next[locale] = text;
    else delete next[locale];
  }
  return next;
}

function ownerText(text: StoredCookieBannerText | undefined): CookieBannerText {
  const category = (id: OptionalCookieCategory) => ({
    description: text?.categories?.[id]?.description ?? null,
    services: text?.categories?.[id]?.services ?? null,
  });
  return {
    title: text?.title ?? null,
    description: text?.description ?? null,
    categories: {
      preferences: category("preferences"),
      analytics: category("analytics"),
      marketing: category("marketing"),
    },
  };
}

/** The owner's view of the banner, for the settings API and MCP. */
export function cookieConsentSettingsDto(
  state: CookieConsentState,
): CookieConsentSettings {
  const [, ...translations] = bannerLocales(state);
  return {
    enabled: state.cookieConsentEnabled,
    revision: state.cookieConsentRevision,
    ...ownerText(state.cookieBanner),
    policyUrl: state.cookieBanner?.policyUrl ?? null,
    localized: Object.fromEntries(
      translations.map((locale) => [
        locale,
        ownerText(state.cookieBannerLocalized?.[locale]),
      ]),
    ),
    categoriesInUse: stateCategoriesInUse(state),
  };
}

/**
 * What the public site needs to show the banner, in every site language.
 * With no link set, the banner links `/privacy` only while the site has
 * that page published.
 */
export function publicCookieConsent(
  state: CookieConsentState,
  options: { privacyPagePublished: boolean },
): PublicCookieConsent {
  const snapshot = cookieConsentSnapshot(state);
  return {
    enabled: state.cookieConsentEnabled,
    revision: state.cookieConsentRevision,
    categories: snapshot.categories,
    policyUrl:
      snapshot.policyUrl ??
      (options.privacyPagePublished ? DEFAULT_COOKIE_POLICY_URL : null),
    languages: snapshot.languages,
  };
}
