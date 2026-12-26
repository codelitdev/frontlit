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
import * as releases from "./releases";
import { getActiveRelease, type LoadedRelease } from "./releases";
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

  describe("single page view", () => {
    /** Two pages with French and German versions, and an unrelated draft. */
    async function site() {
      await updateSiteLanguages(teamId, { locales: ["fr", "de"] });
      const translated = async (name: string) => {
        const source = await createPage({ teamId, name });
        await updatePage(teamId, source.pageId, { layout: layout(name) });
        const translations = [];
        for (const locale of ["fr", "de"])
          translations.push(
            (await createPageTranslation({
              teamId,
              sourcePageId: source.pageId,
              locale,
            }))!,
          );
        return { source, fr: translations[0], de: translations[1] };
      };
      const about = await translated("About");
      const pricing = await translated("Pricing");
      await createPage({ teamId, name: "Unrelated draft" });
      return { about, pricing };
    }

    async function expectSameAsList(pageId: string) {
      const { git: _git, ...view } = (await getPageByPageId(pageId))!;
      const listed = (await listPages({ teamId })).find(
        (row) => row.pageId === pageId,
      )!;
      // The live header and footer get a new random widget id on every read.
      const comparable = <T extends { layout: { widgetId: string }[] }>(page: T) => ({
        ...page,
        layout: page.layout.map(({ widgetId: _id, ...block }) => block),
      });
      expect(comparable(view)).toEqual(comparable(listed));
      return view;
    }

    it("equals the page's list entry as a draft, published and changed", async () => {
      const { about, pricing } = await site();
      const draft = await expectSameAsList(pricing.source.pageId);
      expect(draft.status).toBe("draft");
      expect(draft.translations).toHaveLength(2);

      // Another page is live, this one isn't: the release holds none of its
      // pages, and the site's header and footer are still compared with it.
      await publishPage(teamId, about.source.pageId);
      expect((await expectSameAsList(pricing.source.pageId)).status).toBe("draft");

      await publishPage(teamId, pricing.source.pageId);
      await publishPage(teamId, pricing.fr.pageId);
      const live = await expectSameAsList(pricing.source.pageId);
      expect(live.status).toBe("published");
      expect(live.translations.map((row) => [row.locale, row.status]).sort()).toEqual([
        ["de", "draft"],
        ["fr", "published"],
      ]);

      await updatePage(teamId, pricing.source.pageId, { layout: layout("New plans") });
      const changed = await expectSameAsList(pricing.source.pageId);
      expect(changed.status).toBe("published_with_changes");
      expect(bodyText(changed)).toBe("Pricing");
    });

    it("shows a translation its source, siblings and outdated flag", async () => {
      const { about, pricing } = await site();
      for (const page of [about.source, pricing.source, pricing.fr, pricing.de])
        await publishPage(teamId, page.pageId);
      await updatePage(teamId, pricing.source.pageId, { layout: layout("New plans") });
      await publishPage(teamId, pricing.source.pageId);
      await updatePage(teamId, pricing.de.pageId, { markCurrent: true });

      const view = (await getPageByPageId(pricing.fr.pageId))!;
      expect(view).toMatchObject({
        translationOf: pricing.source.pageId,
        status: "published",
        outdated: true,
      });
      expect(view.translations).toHaveLength(2);
      expect(view.translations).toEqual(
        expect.arrayContaining([
          {
            locale: "fr",
            pageId: pricing.fr.pageId,
            status: "published",
            outdated: true,
          },
          {
            locale: "de",
            pageId: pricing.de.pageId,
            status: "published",
            outdated: false,
          },
        ]),
      );
    });

    it("reads only the page's own family, never the other pages", async () => {
      const { about, pricing } = await site();
      for (const page of [about.source, pricing.source, pricing.fr])
        await publishPage(teamId, page.pageId);
      const release = vi.spyOn(releases, "getActiveRelease");
      const drafts = vi.spyOn(db.query.pages, "findMany");
      try {
        for (const page of [pricing.source, pricing.fr]) {
          release.mockClear();
          drafts.mockClear();
          await getPageByPageId(page.pageId);
          const rows = (await Promise.all(
            drafts.mock.results.map((call) => call.value),
          )) as { id: string }[][];
          expect(rows.map((found) => found.map((row) => row.id).sort())).toEqual([
            [pricing.source.id, pricing.fr.id, pricing.de.id].sort(),
          ]);
          const loaded = (await release.mock.results[0].value) as LoadedRelease;
          expect(loaded.pages.map((entry) => entry.pageId).sort()).toEqual(
            [pricing.source.id, pricing.fr.id].sort(),
          );
        }
      } finally {
        release.mockRestore();
        drafts.mockRestore();
      }
    });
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
