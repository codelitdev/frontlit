import { and, eq, isNotNull } from "drizzle-orm";
import { canonicalDocsLocale } from "@frontlit/api-contract";
import { refreshCookieConsentRevision } from "../settings/cookie-consent";
import { db } from "../db/client";
import {
  documentationGitBindings,
  documentationSettings,
  documents,
  pages,
  teamSettings,
} from "../db/schema";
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

/**
 * The repository file that declares the languages, or null when they're
 * managed in the admin. Git-owned pages declare them in `site.json`, which
 * wins over Git-owned docs' `_sections.json` (PRD P1).
 */
export async function languagesFile(teamId: string): Promise<string | null> {
  const binding = await db.query.documentationGitBindings.findFirst({
    where: eq(documentationGitBindings.teamId, teamId),
    columns: { status: true, directory: true, pagesDirectory: true },
  });
  if (binding?.status === "connected" && binding.pagesDirectory) {
    const parent = binding.pagesDirectory.split("/").slice(0, -1).join("/");
    return parent ? `${parent}/site.json` : "site.json";
  }
  const docs = await db.query.documentationSettings.findFirst({
    where: eq(documentationSettings.teamId, teamId),
    columns: { source: true },
  });
  if (docs?.source !== "git") return null;
  return binding?.directory ? `${binding.directory}/_sections.json` : "_sections.json";
}

/** Changes the site's languages from the admin (Website → Languages). A
 * repository that declares them makes the list read-only. */
export async function updateSiteLanguages(
  teamId: string,
  input: { defaultLocale?: string; locales?: string[] },
): Promise<SiteLanguages | null> {
  await getTeamSettings(teamId);
  const file =
    input.defaultLocale !== undefined || input.locales !== undefined
      ? await languagesFile(teamId)
      : null;
  if (file)
    throw new SiteLanguagesError(
      "LANGUAGES_OWNED_BY_GIT",
      `Your repository declares the languages in ${file}.`,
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
  tx: Pick<typeof db, "insert" | "query" | "select" | "update">,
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
  // The cookie banner shows its text in every site language, so a language
  // change is a new banner revision (docs/cookie-consent.md §10).
  await refreshCookieConsentRevision(teamId, tx);
}
