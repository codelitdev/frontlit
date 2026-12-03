import { and, eq, isNotNull } from "drizzle-orm";
import { canonicalDocsLocale } from "@frontlit/api-contract";
import { db } from "../db/client";
import { documentationSettings, documents, pages, teamSettings } from "../db/schema";
import { getTeamSettings } from "../settings/queries";
import { invalidateSiteCache, siteTags } from "../services/site-cache";

/**
 * The site's languages (pages i18n PRD P1). Docs and pages share one list,
 * stored on `team_settings`.
 */
export type SiteLanguages = { defaultLocale: string; locales: string[] };

export class SiteLanguagesError extends Error {
  constructor(
    public code: "INVALID_LOCALE" | "DEFAULT_LOCALE_LOCKED" | "LANGUAGES_OWNED_BY_GIT",
    message: string,
    public fieldPath: string,
  ) {
    super(message);
  }
}

type Executor = Pick<typeof db, "query">;

export async function getSiteLanguages(
  teamId: string,
  executor: Executor = db,
): Promise<SiteLanguages> {
  const row = await executor.query.teamSettings.findFirst({
    where: eq(teamSettings.teamId, teamId),
    columns: { defaultLocale: true, locales: true },
  });
  return { defaultLocale: row?.defaultLocale ?? "en", locales: row?.locales ?? [] };
}

/** Validates a languages change against the current list. Returns null when
 * the input names no language field. */
export async function resolveSiteLanguages(
  tx: Executor,
  teamId: string,
  input: { defaultLocale?: string; locales?: string[] },
): Promise<SiteLanguages | null> {
  if (input.defaultLocale === undefined && input.locales === undefined) return null;
  const current = await getSiteLanguages(teamId, tx);
  const canonical = (value: string, fieldPath: string) => {
    const locale = canonicalDocsLocale(value);
    if (!locale)
      throw new SiteLanguagesError(
        "INVALID_LOCALE",
        `"${value}" is not a supported language.`,
        fieldPath,
      );
    return locale as string;
  };
  const defaultLocale =
    input.defaultLocale === undefined
      ? current.defaultLocale
      : canonical(input.defaultLocale, "defaultLocale");
  const locales = [
    ...new Set(
      (input.locales ?? current.locales).map((value) => canonical(value, "locales")),
    ),
  ].filter((locale) => locale !== defaultLocale);
  if (defaultLocale !== current.defaultLocale) {
    const translatedDoc = await tx.query.documents.findFirst({
      where: and(eq(documents.teamId, teamId), isNotNull(documents.translationOf)),
      columns: { documentId: true },
    });
    const translatedPage = await tx.query.pages.findFirst({
      where: and(eq(pages.teamId, teamId), isNotNull(pages.translationOf)),
      columns: { id: true },
    });
    if (translatedDoc || translatedPage)
      throw new SiteLanguagesError(
        "DEFAULT_LOCALE_LOCKED",
        "The default language can change only while no translations exist.",
        "defaultLocale",
      );
  }
  return { defaultLocale, locales };
}

/** Changes the site's languages from the admin (Website → Languages). Git-owned
 * docs declare languages in `_sections.json`, so the list is read-only then. */
export async function updateSiteLanguages(
  teamId: string,
  input: { defaultLocale?: string; locales?: string[] },
): Promise<SiteLanguages | null> {
  await getTeamSettings(teamId);
  const docs = await db.query.documentationSettings.findFirst({
    where: eq(documentationSettings.teamId, teamId),
    columns: { source: true },
  });
  if (
    docs?.source === "git" &&
    (input.defaultLocale !== undefined || input.locales !== undefined)
  )
    throw new SiteLanguagesError(
      "LANGUAGES_OWNED_BY_GIT",
      "Docs are owned by Git, so the repository declares the languages in _sections.json.",
      "locales",
    );
  return db.transaction(async (tx) => {
    const languages = await resolveSiteLanguages(tx, teamId, input);
    if (!languages) return null;
    await writeSiteLanguages(tx, teamId, languages);
    return languages;
  });
}

/** Saves the languages. Every public page can change with them (routes,
 * the footer switcher, hreflang), so the whole site cache is invalidated. */
export async function writeSiteLanguages(
  tx: Pick<typeof db, "insert" | "query">,
  teamId: string,
  languages: SiteLanguages,
) {
  const current = await getSiteLanguages(teamId, tx);
  if (JSON.stringify(current) === JSON.stringify(languages)) return;
  await invalidateSiteCache(teamId, (publicTeamId) => [siteTags.team(publicTeamId)], {
    executor: tx,
  });
  await tx
    .insert(teamSettings)
    .values({ teamId, ...languages })
    .onConflictDoUpdate({
      target: teamSettings.teamId,
      set: { ...languages, updatedAt: new Date() },
    });
}
