import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { invalidateSiteCache, siteTags } from "../services/site-cache";
import { genId } from "../db/id";
import { canonicalizeSettings } from "@frontlit/page-builder/schema";
import type {
  CookieCategory,
  UpdateCookieConsentSettings,
} from "@frontlit/api-contract";
import {
  applyCookieBannerPatch,
  applyLocalizedBannerPatch,
  normalizeCodeCategories,
  refreshCookieConsentRevision,
} from "./cookie-consent";
import { withDbTransaction } from "../db/transaction";
import {
  DEFAULT_SHARED_WIDGETS,
  teamSettings,
  teams,
  themes,
  type SharedWidgetsRow,
} from "../db/schema";

const systemThemeIds = new Set([
  "classic",
  "studio",
  "midnight",
  "editorial",
  "neobrutalism",
  "terminal",
]);

export class InvalidSiteThemeReferenceError extends Error {}

async function validateSiteThemeReference(
  teamId: string,
  themeId: string | null | undefined,
) {
  if (!themeId || systemThemeIds.has(themeId)) return;

  const theme = await db.query.themes.findFirst({
    where: and(eq(themes.teamId, teamId), eq(themes.themeId, themeId)),
  });
  if (!theme) throw new InvalidSiteThemeReferenceError("Theme not found");
}

/** Header and footer a new team starts with: links to its standard pages,
 * not FrontLit's sample navigation. The renderer fills any key left unset
 * from the block's FrontLit defaults, so every field that has sample
 * content is set explicitly here. Logo text stays unset so both blocks
 * follow the Branding site title. */
function createTeamSharedWidgets(teamName: string): SharedWidgetsRow {
  const link = (label: string, href: string) => ({ id: genId(), label, href });
  const { header, footer } = DEFAULT_SHARED_WIDGETS;
  return {
    header: {
      ...header,
      settings: canonicalizeSettings("header", {
        ...header.settings,
        links: [link("Docs", "/docs"), link("Blog", "/blog")],
        // Every team has a help desk, so this always works.
        ctaLabel: "Contact us",
        ctaHref: "/help",
      }),
    },
    footer: {
      ...footer,
      settings: canonicalizeSettings("footer", {
        ...footer.settings,
        columns: [
          {
            id: genId(),
            title: "Resources",
            links: [
              link("Blog", "/blog"),
              link("Help center", "/help"),
              link("Docs", "/docs"),
            ],
          },
          {
            id: genId(),
            title: "Legal",
            links: [link("Terms of use", "/terms"), link("Privacy policy", "/privacy")],
          },
        ],
        copyrightText: `© ${teamName}. All rights reserved.`,
      }),
    },
  };
}

export async function getTeamSettings(teamId: string) {
  const existing = await db.query.teamSettings.findFirst({
    where: eq(teamSettings.teamId, teamId),
  });
  if (existing) return existing;

  // Lazily created on first read, same convention as chatbot settings —
  // no dashboard visit needed before a team can query its own defaults.
  const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId) });
  const sharedWidgets = team
    ? createTeamSharedWidgets(team.name)
    : DEFAULT_SHARED_WIDGETS;
  const [created] = await db
    .insert(teamSettings)
    .values({
      teamId,
      // Like CourseLit, a new site starts with the team name as its title.
      title: team?.name ?? null,
      // Do not rely on the Postgres column default — local DBs keep
      // the old SQL default until migrations are reset.
      draftSharedWidgets: sharedWidgets,
    })
    .returning();
  return created;
}

export async function updateTeamSettings(
  teamId: string,
  patch: Partial<{
    title: string | null;
    subtitle: string | null;
    logo: Record<string, unknown> | null;
    themeId: string | null;
    codeInjectionHead: string | null;
    codeInjectionBody: string | null;
    codeInjectionHeadCategories: CookieCategory[];
    codeInjectionBodyCategories: CookieCategory[];
    cookieConsent: UpdateCookieConsentSettings;
  }>,
) {
  await validateSiteThemeReference(teamId, patch.themeId);
  const existing = await getTeamSettings(teamId);
  const { cookieConsent, ...fields } = patch;
  let values: Partial<typeof teamSettings.$inferInsert> = { ...fields };
  if (fields.title !== undefined && !fields.title?.trim()) {
    // A cleared title falls back to the team name, same as a new site.
    const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId) });
    values = { ...values, title: team?.name ?? null };
  }
  if (fields.codeInjectionHeadCategories) {
    values.codeInjectionHeadCategories = normalizeCodeCategories(
      fields.codeInjectionHeadCategories,
    );
  }
  if (fields.codeInjectionBodyCategories) {
    values.codeInjectionBodyCategories = normalizeCodeCategories(
      fields.codeInjectionBodyCategories,
    );
  }
  if (cookieConsent) {
    values.cookieBanner = applyCookieBannerPatch(existing.cookieBanner, cookieConsent);
    if (cookieConsent.localized) {
      // Throws CookieConsentSettingsError for a language the site doesn't have.
      values.cookieBannerLocalized = applyLocalizedBannerPatch(
        existing.cookieBannerLocalized,
        cookieConsent.localized,
        existing,
      );
    }
    if (cookieConsent.enabled !== undefined) {
      values.cookieConsentEnabled = cookieConsent.enabled;
    }
  }
  const updated = await withDbTransaction(async (tx) => {
    await tx
      .update(teamSettings)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(teamSettings.id, existing.id));
    // Visitors are asked again when the code, its categories or the banner
    // text in any language change what the banner shows
    // (docs/cookie-consent.md §4, deviation 4).
    await refreshCookieConsentRevision(teamId, tx);
    const [row] = await tx
      .select()
      .from(teamSettings)
      .where(eq(teamSettings.id, existing.id));
    return row!;
  });
  await invalidateSiteCache(teamId, (publicTeamId) => [siteTags.shell(publicTeamId)]);
  return updated;
}
