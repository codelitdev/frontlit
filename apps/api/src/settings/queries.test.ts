import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));

import { db as testDb } from "../db/client";
import { createTheme } from "../themes/queries";
import { eq } from "drizzle-orm";
import { cookieConsentRevisions, teamSettings } from "../db/schema";
import { updateSiteLanguages } from "../site/languages";
import { CookieConsentSettingsError } from "./cookie-consent";
import {
  getTeamSettings,
  InvalidSiteThemeReferenceError,
  updateTeamSettings,
} from "./queries";
import { withInitialCookieConsentRevision } from "./cookie-consent";

const GA = '<script src="https://www.googletagmanager.com/gtag/js"></script>';
const gaSnippet = {
  name: "Google Analytics",
  code: GA,
  location: "head" as const,
  category: "analytics" as const,
};

describe("team settings", () => {
  const db = testDb as unknown as TestDb;
  let teamId: string;

  beforeEach(async () => {
    const seeded = await seedTeam(db);
    teamId = seeded.team.id;
  });

  it("lazily creates default settings on first read", async () => {
    const settings = await getTeamSettings(teamId);

    expect(settings.title).toBe("Test Team");
    expect(settings.codeSnippets).toEqual([]);
    expect(settings.themeId).toBeNull();
    expect(settings.activeReleaseId).toBeNull();
    expect(settings.draftSharedWidgets.header).toMatchObject({
      name: "header",
      shared: true,
      deletable: false,
      moveable: false,
    });
    expect(settings.draftSharedWidgets.footer).toMatchObject({
      name: "footer",
      shared: true,
      deletable: false,
      moveable: false,
    });
  });

  it("starts with the team's own header and footer, not FrontLit's sample chrome", async () => {
    const { draftSharedWidgets: sharedWidgets } = await getTeamSettings(teamId);
    const headerSettings = sharedWidgets.header.settings as Record<string, unknown>;
    const footerSettings = sharedWidgets.footer.settings as Record<string, unknown>;

    // Logo text is left unset so header and footer follow Branding.
    expect(headerSettings.logoText).toBeUndefined();
    expect(headerSettings.ctaLabel).toBe("Contact us");
    // "/help" is also the header block's default, so canonical settings omit it.
    expect(headerSettings.ctaHref).toBeUndefined();
    expect(footerSettings.logoText).toBeUndefined();
    expect(footerSettings.copyrightText).toBe("© Test Team. All rights reserved.");
    expect(JSON.stringify(sharedWidgets)).not.toContain("FrontLit");
  });

  it("is idempotent — a second read returns the same row", async () => {
    const first = await getTeamSettings(teamId);
    const second = await getTeamSettings(teamId);
    expect(second.id).toBe(first.id);
  });

  it("updates branding and code snippets", async () => {
    const updated = await updateTeamSettings(teamId, {
      title: "Acme",
      subtitle: "The best widgets",
      codeSnippets: [
        { ...gaSnippet, name: "Hello", code: "<script>console.log('hi')</script>" },
      ],
    });

    expect(updated.title).toBe("Acme");
    expect(updated.subtitle).toBe("The best widgets");
    expect(updated.codeSnippets).toHaveLength(1);
    expect(updated.codeSnippets[0]).toMatchObject({
      name: "Hello",
      location: "head",
      category: "analytics",
    });
    expect(updated.codeSnippets[0]!.code).toContain("console.log");
    expect(updated.codeSnippets[0]!.id).toMatch(/^snip_/);
  });

  it("replaces the whole list, keeping ids it is sent and assigning new ones", async () => {
    const first = await updateTeamSettings(teamId, {
      codeSnippets: [gaSnippet, { ...gaSnippet, name: "Chat", location: "body" }],
    });
    const [ga, chat] = first.codeSnippets;
    expect(ga!.id).not.toBe(chat!.id);

    // Reordered, one removed, one added, one repeating an id.
    const next = await updateTeamSettings(teamId, {
      codeSnippets: [
        { ...gaSnippet, id: chat!.id, name: "Chat", location: "body" },
        { ...gaSnippet, name: "Pixel", category: "marketing" },
        { ...gaSnippet, id: chat!.id, name: "Copy" },
      ],
    });
    expect(next.codeSnippets.map((s) => s.name)).toEqual(["Chat", "Pixel", "Copy"]);
    expect(next.codeSnippets[0]!.id).toBe(chat!.id);
    expect(new Set(next.codeSnippets.map((s) => s.id)).size).toBe(3);
    expect(next.codeSnippets.map((s) => s.id)).not.toContain(ga!.id);

    // Other updates leave the snippets alone; an empty list removes them.
    expect(
      (await updateTeamSettings(teamId, { title: "X" })).codeSnippets,
    ).toHaveLength(3);
    expect(
      (await updateTeamSettings(teamId, { codeSnippets: [] })).codeSnippets,
    ).toEqual([]);
  });

  it("starts with no snippets and the banner on", async () => {
    const settings = await getTeamSettings(teamId);
    expect(settings.codeSnippets).toEqual([]);
    expect(settings.cookieConsentEnabled).toBe(true);
    expect(settings.cookieBanner).toEqual({});
    expect(settings.cookieConsentRevision).toBe(0);
  });

  it("stores snippets and banner text and bumps the revision when the banner changes", async () => {
    let updated = await updateTeamSettings(teamId, { codeSnippets: [gaSnippet] });
    expect(updated.cookieConsentRevision).toBe(1);
    const id = updated.codeSnippets[0]!.id;

    // New code in the same category, under the same name, shows the same banner.
    updated = await updateTeamSettings(teamId, {
      codeSnippets: [{ ...gaSnippet, id, code: `${GA}<!-- v2 -->`, location: "body" }],
    });
    expect(updated.cookieConsentRevision).toBe(1);

    // A rename changes the services the banner lists.
    updated = await updateTeamSettings(teamId, {
      codeSnippets: [{ ...gaSnippet, id, name: "GA4" }],
    });
    expect(updated.cookieConsentRevision).toBe(2);

    updated = await updateTeamSettings(teamId, {
      codeSnippets: [{ ...gaSnippet, id, name: "GA4", category: "marketing" }],
      cookieConsent: {
        title: "Cookies",
        categories: { marketing: { description: "Ads" } },
      },
    });
    expect(updated.cookieBanner).toEqual({
      title: "Cookies",
      categories: { marketing: { description: "Ads" } },
    });
    expect(updated.cookieConsentRevision).toBe(3);
    const [latest] = await db
      .select()
      .from(cookieConsentRevisions)
      .where(eq(cookieConsentRevisions.teamId, teamId))
      .orderBy(cookieConsentRevisions.revision)
      .offset(2);
    expect(latest!.snapshot.languages[0]!.categories).toEqual([
      { id: "marketing", description: "Ads", services: "GA4" },
    ]);

    // Turning the banner off changes nothing it shows.
    updated = await updateTeamSettings(teamId, { cookieConsent: { enabled: false } });
    expect(updated.cookieConsentEnabled).toBe(false);
    expect(updated.cookieConsentRevision).toBe(3);
    expect(updated.cookieBanner.title).toBe("Cookies");

    // Necessary code needs no banner, so the revision stays.
    updated = await updateTeamSettings(teamId, {
      codeSnippets: [{ ...gaSnippet, id, category: "necessary" }],
    });
    expect(updated.codeSnippets[0]!.category).toBe("necessary");
    expect(updated.cookieConsentRevision).toBe(3);
  });

  it("gives a site with code from before the banner its first revision on first public read", async () => {
    // As migration 0027 leaves a site with old code: snippets, revision 0.
    const settings = await getTeamSettings(teamId);
    await db
      .update(teamSettings)
      .set({
        codeSnippets: [{ ...gaSnippet, id: "snip_old", category: "marketing" }],
      })
      .where(eq(teamSettings.id, settings.id));
    const before = await getTeamSettings(teamId);
    expect(before.cookieConsentRevision).toBe(0);

    const ready = await withInitialCookieConsentRevision(teamId, before);
    expect(ready.cookieConsentRevision).toBe(1);
    expect((await getTeamSettings(teamId)).cookieConsentRevision).toBe(1);
    // Once it has one, nothing changes.
    expect(await withInitialCookieConsentRevision(teamId, ready)).toBe(ready);
    // Nothing to gate: no revision.
    const { team: other } = await seedTeam(db, { name: "Other" });
    const empty = await getTeamSettings(other.id);
    expect(await withInitialCookieConsentRevision(other.id, empty)).toBe(empty);
  });

  it("stores banner text per language, bumps the revision and keeps each revision's wording", async () => {
    await updateSiteLanguages(teamId, { locales: ["fr"] });
    let updated = await updateTeamSettings(teamId, { codeSnippets: [gaSnippet] });
    expect(updated.cookieConsentRevision).toBe(1);

    updated = await updateTeamSettings(teamId, {
      cookieConsent: {
        localized: {
          fr: { title: "Témoins", categories: { analytics: { description: "Stats" } } },
        },
      },
    });
    expect(updated.cookieBannerLocalized).toEqual({
      fr: { title: "Témoins", categories: { analytics: { description: "Stats" } } },
    });
    // The default language keeps its built-in text.
    expect(updated.cookieBanner).toEqual({});
    expect(updated.cookieConsentRevision).toBe(2);

    // The same text again shows the same banner.
    updated = await updateTeamSettings(teamId, {
      cookieConsent: { localized: { fr: { title: "Témoins" } } },
    });
    expect(updated.cookieConsentRevision).toBe(2);

    // A new language is a new revision: the banner now shows in it too.
    await updateSiteLanguages(teamId, { locales: ["fr", "de"] });
    expect((await getTeamSettings(teamId)).cookieConsentRevision).toBe(3);

    const revisions = await db
      .select()
      .from(cookieConsentRevisions)
      .where(eq(cookieConsentRevisions.teamId, teamId))
      .orderBy(cookieConsentRevisions.revision);
    expect(revisions.map((row) => row.revision)).toEqual([1, 2, 3]);
    expect(revisions[0]!.snapshot.languages.map((l) => [l.locale, l.title])).toEqual([
      ["en", null],
      ["fr", null],
    ]);
    expect(revisions[2]!.snapshot.languages.map((l) => [l.locale, l.title])).toEqual([
      ["en", null],
      ["fr", "Témoins"],
      ["de", null],
    ]);

    await expect(
      updateTeamSettings(teamId, {
        cookieConsent: { localized: { es: { title: "Galletas" } } },
      }),
    ).rejects.toBeInstanceOf(CookieConsentSettingsError);
  });

  it("falls back to the team name when the title is cleared", async () => {
    await updateTeamSettings(teamId, { title: "Acme" });
    expect((await updateTeamSettings(teamId, { title: "" })).title).toBe("Test Team");
    expect((await updateTeamSettings(teamId, { title: null })).title).toBe("Test Team");
  });

  it("stores one system theme for the entire public site", async () => {
    const updated = await updateTeamSettings(teamId, {
      themeId: "midnight",
    });

    expect(updated.themeId).toBe("midnight");
    expect((await getTeamSettings(teamId)).themeId).toBe("midnight");
  });

  it("rejects a custom site theme owned by another team", async () => {
    const { team: other } = await seedTeam(db, { name: "Other" });
    const theme = await createTheme({
      teamId: other.id,
      name: "Private",
      style: { colors: {} },
    });

    await expect(
      updateTeamSettings(teamId, { themeId: theme.themeId }),
    ).rejects.toBeInstanceOf(InvalidSiteThemeReferenceError);
    expect((await getTeamSettings(teamId)).themeId).toBeNull();
  });

  it("updates are team-scoped", async () => {
    await updateTeamSettings(teamId, { title: "Acme" });
    const { team: other } = await seedTeam(db, { name: "Other" });

    const otherSettings = await getTeamSettings(other.id);
    expect(otherSettings.title).toBe("Other");
  });
});
