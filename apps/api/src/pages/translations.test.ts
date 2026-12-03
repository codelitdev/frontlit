import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));

import { db as testDb } from "../db/client";
import {
  createPage,
  createPageTranslation,
  deletePage,
  discardPageDraft,
  getPageByPageId,
  getPublishedPageBySlug,
  listPages,
  listPublishedPages,
  PageTranslationError,
  publishPage,
  updatePage,
} from "./queries";
import { getActiveRelease } from "./releases";
import { getSiteLanguages, updateSiteLanguages } from "../site/languages";
import { getDocsSettings } from "../documentation/authoring";

const text = (value: string) => ({
  widgetId: "body-1",
  name: "hero",
  deletable: true,
  moveable: true,
  shared: false,
  settings: { title: value },
});

function layout(body: string, footer: Record<string, unknown> = {}) {
  return [
    {
      widgetId: "header-1",
      name: "header",
      deletable: false,
      moveable: false,
      shared: true,
      settings: {},
    },
    text(body),
    {
      widgetId: "footer-1",
      name: "footer",
      deletable: false,
      moveable: false,
      shared: true,
      settings: footer,
    },
  ];
}

const bodyText = (page: { layout: any[] }) =>
  page.layout.find((block) => block.name === "hero")?.settings?.title;
const footerOf = (page: { layout: any[] }) =>
  page.layout.find((block) => block.name === "footer")?.settings;

describe("page translations (pages i18n PRD P1–P4)", () => {
  const db = testDb as unknown as TestDb;
  let teamId: string;

  beforeEach(async () => {
    teamId = (await seedTeam(db)).team.id;
    await updateSiteLanguages(teamId, { locales: ["fr"] });
  });

  async function pricing() {
    const page = await createPage({ teamId, name: "Pricing" });
    await updatePage(teamId, page.pageId, { layout: layout("Plans") });
    return page;
  }

  it("shares one language list between the site and docs", async () => {
    expect(await getSiteLanguages(teamId)).toEqual({
      defaultLocale: "en",
      locales: ["fr"],
    });
    expect(await getDocsSettings(teamId)).toMatchObject({ locales: ["fr"] });
    await expect(
      updateSiteLanguages(teamId, { locales: ["xx"] }),
    ).rejects.toMatchObject({
      code: "INVALID_LOCALE",
    });
  });

  it("creates a translation as a copy of the source with the source's slug", async () => {
    const source = await pricing();
    await publishPage(teamId, source.pageId);
    const fr = (await createPageTranslation({
      teamId,
      sourcePageId: source.pageId,
      locale: "FR",
    }))!;
    expect(fr).toMatchObject({
      slug: "pricing",
      name: "Pricing",
      locale: "fr",
      translationOf: source.pageId,
      status: "draft",
      outdated: false,
    });
    expect(bodyText({ layout: fr.draftLayout })).toBe("Plans");
    await expect(
      createPageTranslation({ teamId, sourcePageId: source.pageId, locale: "fr" }),
    ).rejects.toMatchObject({ code: "TRANSLATION_EXISTS" });
    await expect(
      createPageTranslation({ teamId, sourcePageId: source.pageId, locale: "de" }),
    ).rejects.toMatchObject({ code: "INVALID_LOCALE" });
    await expect(
      updatePage(teamId, fr.pageId, { slug: "tarifs" }),
    ).rejects.toMatchObject({ code: "SOURCE_OWNED_FIELD" });

    // Lists show sources, each with its translations.
    const listed = await listPages({ teamId });
    expect(listed.map((page) => page.pageId)).not.toContain(fr.pageId);
    expect(listed.find((page) => page.pageId === source.pageId)?.translations).toEqual([
      { locale: "fr", pageId: fr.pageId, status: "draft", outdated: false },
    ]);
  });

  it("publishes a translation only after its source (A4)", async () => {
    const source = await pricing();
    const fr = (await createPageTranslation({
      teamId,
      sourcePageId: source.pageId,
      locale: "fr",
    }))!;
    const refused = await publishPage(teamId, fr.pageId).catch((error) => error);
    expect(refused).toBeInstanceOf(PageTranslationError);
    expect(refused.code).toBe("TRANSLATION_SOURCE_NOT_PUBLISHED");
    expect(await getActiveRelease(teamId)).toBeNull();

    await publishPage(teamId, source.pageId);
    await updatePage(teamId, fr.pageId, { layout: layout("Tarifs") });
    expect((await publishPage(teamId, fr.pageId))?.status).toBe("published");
    const release = await getActiveRelease(teamId);
    expect(release?.pages.map((page) => [page.slug, page.locale])).toEqual(
      expect.arrayContaining([
        ["pricing", null],
        ["pricing", "fr"],
      ]),
    );
  });

  it("serves the translation, or the source in localized chrome (A1, A2, A6)", async () => {
    const source = await pricing();
    const about = await createPage({ teamId, name: "About" });
    await updatePage(teamId, about.pageId, { layout: layout("Who we are") });
    await publishPage(teamId, about.pageId);
    await publishPage(teamId, source.pageId);
    const fr = (await createPageTranslation({
      teamId,
      sourcePageId: source.pageId,
      locale: "fr",
    }))!;
    // Editing the footer on a French page edits the French footer only.
    await updatePage(teamId, fr.pageId, {
      layout: layout("Tarifs", { copyrightText: "Tous droits réservés" }),
    });
    await publishPage(teamId, fr.pageId);

    const french = (await getPublishedPageBySlug(teamId, "pricing", null, "fr"))!;
    expect(bodyText(french)).toBe("Tarifs");
    expect(footerOf(french).copyrightText).toBe("Tous droits réservés");
    expect(french).toMatchObject({
      locale: "fr",
      fallback: false,
      translatedLocales: ["en", "fr"],
    });

    const english = (await getPublishedPageBySlug(teamId, "pricing"))!;
    expect(bodyText(english)).toBe("Plans");
    expect(footerOf(english).copyrightText).not.toBe("Tous droits réservés");
    expect(english).toMatchObject({ locale: null, fallback: false });

    const fallback = (await getPublishedPageBySlug(teamId, "about", null, "fr"))!;
    expect(bodyText(fallback)).toBe("Who we are");
    expect(footerOf(fallback).copyrightText).toBe("Tous droits réservés");
    expect(fallback).toMatchObject({
      locale: "fr",
      fallback: true,
      translatedLocales: ["en"],
    });
    expect(await getPublishedPageBySlug(teamId, "pricing", null, "de")).toBeNull();

    expect(
      (await listPublishedPages(teamId))
        .filter((page) => page.slug === "pricing")
        .map((page) => page.locale),
    ).toEqual(expect.arrayContaining([null, "fr"]));

    // Back to the default footer.
    await updatePage(teamId, fr.pageId, { resetSharedWidgets: true });
    expect((await getPageByPageId(fr.pageId))?.hasLocalizedSharedWidgets).toBe(false);
    await discardPageDraft(teamId, fr.pageId);
    expect((await getPageByPageId(fr.pageId))?.hasLocalizedSharedWidgets).toBe(true);
  });

  it("flags a translation outdated when its source is republished (A5)", async () => {
    const source = await pricing();
    await publishPage(teamId, source.pageId);
    const fr = (await createPageTranslation({
      teamId,
      sourcePageId: source.pageId,
      locale: "fr",
    }))!;
    await publishPage(teamId, fr.pageId);
    expect((await getPageByPageId(fr.pageId))?.outdated).toBe(false);

    await updatePage(teamId, source.pageId, { layout: layout("New plans") });
    await publishPage(teamId, source.pageId);
    expect((await getPageByPageId(fr.pageId))?.outdated).toBe(true);
    expect((await getPageByPageId(source.pageId))?.translations?.[0].outdated).toBe(
      true,
    );
    await updatePage(teamId, fr.pageId, { markCurrent: true });
    expect((await getPageByPageId(fr.pageId))?.outdated).toBe(false);
  });

  it("moves and deletes translations with their source", async () => {
    const source = await pricing();
    await publishPage(teamId, source.pageId);
    const fr = (await createPageTranslation({
      teamId,
      sourcePageId: source.pageId,
      locale: "fr",
    }))!;
    await publishPage(teamId, fr.pageId);

    await updatePage(teamId, source.pageId, { slug: "plans" });
    expect((await getPageByPageId(fr.pageId))?.slug).toBe("plans");
    expect(bodyText((await getPublishedPageBySlug(teamId, "plans", null, "fr"))!)).toBe(
      "Plans",
    );

    await deletePage(teamId, source.pageId);
    expect(await getPageByPageId(fr.pageId)).toBeUndefined();
    expect((await getActiveRelease(teamId))?.pages).toEqual([]);
  });

  it("drops a removed language from the live site and keeps its drafts (A8)", async () => {
    const source = await pricing();
    await publishPage(teamId, source.pageId);
    const fr = (await createPageTranslation({
      teamId,
      sourcePageId: source.pageId,
      locale: "fr",
    }))!;
    await publishPage(teamId, fr.pageId);

    await expect(
      updateSiteLanguages(teamId, { defaultLocale: "de" }),
    ).rejects.toMatchObject({ code: "DEFAULT_LOCALE_LOCKED" });
    await updateSiteLanguages(teamId, { locales: [] });
    expect(await getPublishedPageBySlug(teamId, "pricing", null, "fr")).toBeNull();
    expect((await listPublishedPages(teamId)).map((page) => page.locale)).toEqual([
      null,
    ]);
    expect(await getPageByPageId(fr.pageId)).toBeDefined();
    await expect(publishPage(teamId, fr.pageId)).rejects.toMatchObject({
      code: "INVALID_LOCALE",
    });
  });
});
