import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

// Hoisted by vitest above all imports below, so every module that imports
// `db` from `db/client` (including `./queries` and this file) shares one
// PGlite instance with real migrations applied.
vi.mock("../db/client", async () => ({ db: await makeTestDb() }));
vi.mock("../media/service", async (original) => ({
  ...(await original<typeof import("../media/service")>()),
  mediaLitBindsSignedGroups: async () => false,
}));

import { db as testDb } from "../db/client";
import { pages } from "../db/schema";
import {
  createPage,
  deletePage,
  derivePageStatus,
  discardPageDraft,
  draftPageFile,
  editPageDraft,
  replacePageDraftLayout,
  getPageByPageId,
  getPublishedPageBySlug,
  publishPage,
  sharedWidgetsHaveChanges,
  updatePage,
} from "./queries";
import { activateRelease, getActiveRelease, listReleases } from "./releases";
import { getTeamSettings } from "../settings/queries";
import { ScriptEmbedForbiddenError } from "./script-embeds";
import { InvalidPageLayoutError } from "./shared-widgets";
import { InvalidSlugError, SlugConflictError } from "../utils/slug";
import { StaleDraftError } from "../utils/draft-version";
import { listMedia } from "../media/queries";

function pageLayout(
  body: Array<{
    widgetId: string;
    name: string;
    deletable: boolean;
    moveable: boolean;
    shared: boolean;
  }> = [],
  headerSettings: Record<string, unknown> = {},
  footerSettings: Record<string, unknown> = {},
) {
  return [
    {
      widgetId: "header-1",
      name: "header",
      deletable: false,
      moveable: false,
      shared: true,
      settings: headerSettings,
    },
    ...body,
    {
      widgetId: "footer-1",
      name: "footer",
      deletable: false,
      moveable: false,
      shared: true,
      settings: footerSettings,
    },
  ];
}

describe("pages draft/publish", () => {
  const db = testDb as unknown as TestDb;
  let teamId: string;

  beforeEach(async () => {
    const seeded = await seedTeam(db);
    teamId = seeded.team.id;
  });

  it("creates a page with locked shared blocks and no published state", async () => {
    const page = await createPage({
      teamId,
      name: "About Us",
    });

    expect(page.slug).toBe("about-us");
    expect(page.deletable).toBe(true);
    expect(page.publishedAt).toBeNull();
    expect(page.layout).toEqual([]);
    expect(page.draftLayout.map((widget) => widget.name)).toEqual(["header", "footer"]);
    expect(page.draftLayout.every((widget) => widget.shared && !widget.deletable)).toBe(
      true,
    );
    expect(page.status).toBe("draft");
    expect(derivePageStatus(page, null)).toBe("draft");
  });

  it("uniquifies slugs within a team", async () => {
    const first = await createPage({
      teamId,
      name: "Pricing",
    });
    const second = await createPage({
      teamId,
      name: "Pricing",
    });

    expect(first.slug).toBe("pricing");
    expect(second.slug).toBe("pricing-2");
  });

  it("normalizes an explicitly edited slug", async () => {
    const page = await createPage({
      teamId,
      name: "Pricing",
    });

    const updated = await updatePage(teamId, page.pageId, {
      slug: "  Enterprise Pricing  ",
    });

    expect(updated?.slug).toBe("enterprise-pricing");
  });

  it("rejects an edited slug already used by another page in the team", async () => {
    const pricing = await createPage({
      teamId,
      name: "Pricing",
    });
    const about = await createPage({
      teamId,
      name: "About",
    });

    await expect(
      updatePage(teamId, about.pageId, { slug: pricing.slug }),
    ).rejects.toBeInstanceOf(SlugConflictError);
  });

  it("keeps the homepage at the root URL", async () => {
    const homepage = await createPage({
      teamId,
      name: "Homepage",
    });
    await db.update(pages).set({ slug: "" }).where(eq(pages.id, homepage.id));

    await expect(
      updatePage(teamId, homepage.pageId, { slug: "new-home" }),
    ).rejects.toBeInstanceOf(InvalidSlugError);
  });

  it("keeps every standard page at its reserved URL", async () => {
    const page = await createPage({
      teamId,
      name: "Docs",
    });
    await db
      .update(pages)
      .set({ slug: "docs", deletable: false })
      .where(eq(pages.id, page.id));

    await expect(
      updatePage(teamId, page.pageId, { slug: "guides" }),
    ).rejects.toBeInstanceOf(InvalidSlugError);
  });

  it("update writes only the draft columns, leaving published fields untouched", async () => {
    const created = await createPage({
      teamId,
      name: "Home",
    });

    const updated = await updatePage(teamId, created.pageId, {
      layout: pageLayout([
        {
          widgetId: "w1",
          name: "hero",
          deletable: true,
          moveable: true,
          shared: false,
        },
      ]),
      title: "Welcome",
    });

    expect(updated?.draftLayout).toHaveLength(3);
    expect(updated?.draftTitle).toBe("Welcome");
    expect(updated?.layout).toEqual([]);
    expect(updated?.title).toBeNull();
    expect(updated?.publishedAt).toBeNull();
    expect(updated?.status).toBe("draft");
    expect(await getActiveRelease(teamId)).toBeNull();
  });

  it("publish puts the draft in a new active release and stamps publishedAt", async () => {
    const created = await createPage({
      teamId,
      name: "Home",
    });
    await updatePage(teamId, created.pageId, {
      layout: pageLayout([
        {
          widgetId: "w1",
          name: "hero",
          deletable: true,
          moveable: true,
          shared: false,
        },
      ]),
      title: "Welcome",
    });

    const published = await publishPage(teamId, created.pageId);

    const release = await getActiveRelease(teamId);
    expect(release).not.toBeNull();
    expect(published?.publishedAt).toEqual(release!.createdAt);
    // Published widget ids are positional; names and order match the draft.
    expect(published?.layout.map((widget) => widget.name)).toEqual(
      published?.draftLayout.map((widget) => widget.name),
    );
    expect(published?.layout.map((widget) => widget.widgetId)).toContain("home-1");
    expect(published?.title).toBe("Welcome");
    expect(published?.status).toBe("published");

    const live = await getPublishedPageBySlug(teamId, "home");
    expect(live?.title).toBe("Welcome");
    expect(live?.pageId).toBe(created.pageId);
  });

  it("further draft edits after publish show published_with_changes", async () => {
    const created = await createPage({
      teamId,
      name: "Home",
    });
    await publishPage(teamId, created.pageId);
    const edited = await updatePage(teamId, created.pageId, {
      title: "New title",
    });

    expect(edited?.status).toBe("published_with_changes");
  });

  it("increments draftVersion on draft writes and refuses stale saves", async () => {
    const created = await createPage({ teamId, name: "Pricing" });
    const row = await getPageByPageId(created.pageId);
    expect(row?.draftVersion).toBe(1);

    const saved = await updatePage(teamId, created.pageId, {
      title: "Agent title",
      expectedDraftVersion: 1,
    });
    expect(saved?.draftVersion).toBe(2);

    const renamed = await updatePage(teamId, created.pageId, { name: "Plans" });
    expect(renamed?.draftVersion).toBe(2);

    const stale = updatePage(teamId, created.pageId, {
      title: "Builder autosave",
      slug: "plans",
      expectedDraftVersion: 1,
    });
    await expect(stale).rejects.toBeInstanceOf(StaleDraftError);
    await expect(stale).rejects.toMatchObject({ draftVersion: 2 });
    const unchanged = await getPageByPageId(created.pageId);
    expect(unchanged?.draftTitle).toBe("Agent title");
    expect(unchanged?.slug).toBe(created.slug);

    await publishPage(teamId, created.pageId);
    expect((await getPageByPageId(created.pageId))?.draftVersion).toBe(2);
    await updatePage(teamId, created.pageId, { title: "Unpublished" });
    const discarded = await discardPageDraft(teamId, created.pageId);
    expect(discarded?.draftVersion).toBe(4);
  });

  it("lets only one of two concurrent page saves from the same version win", async () => {
    const created = await createPage({ teamId, name: "Race" });
    const results = await Promise.allSettled(
      ["A", "B"].map((title) =>
        updatePage(teamId, created.pageId, { title, expectedDraftVersion: 1 }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason,
    ).toBeInstanceOf(StaleDraftError);
  });

  it("discard-draft resets the draft back to the published state", async () => {
    const created = await createPage({
      teamId,
      name: "Home",
    });
    await updatePage(teamId, created.pageId, { title: "V1" });
    await publishPage(teamId, created.pageId);
    await updatePage(teamId, created.pageId, { title: "V2 (unpublished)" });

    const discarded = await discardPageDraft(teamId, created.pageId);

    expect(discarded?.draftTitle).toBe("V1");
    expect(discarded?.status).toBe("published");
  });

  it("reports a header/footer-only edit once for the site, not as page changes", async () => {
    const first = await createPage({ teamId, name: "First" });
    const second = await createPage({ teamId, name: "Second" });
    const unpublished = await createPage({ teamId, name: "Unpublished" });
    await publishPage(teamId, first.pageId);
    await publishPage(teamId, second.pageId);
    const clean = await getPageByPageId(first.pageId);
    expect(clean?.status).toBe("published");
    expect(clean?.sharedWidgetsHaveChanges).toBe(false);
    expect(await sharedWidgetsHaveChanges(teamId)).toBe(false);

    const edited = await updatePage(teamId, first.pageId, {
      layout: pageLayout([], {}, { copyrightText: "© Acme" }),
    });
    // Each page's status stays about its own content (#109)...
    expect(edited?.status).toBe("published");
    expect((await getPageByPageId(second.pageId))?.status).toBe("published");
    expect((await getPageByPageId(unpublished.pageId))?.status).toBe("draft");
    // ...and the pending header/footer edit is a site-wide flag (#131).
    expect(edited?.sharedWidgetsHaveChanges).toBe(true);
    expect((await getPageByPageId(unpublished.pageId))?.sharedWidgetsHaveChanges).toBe(
      true,
    );
    expect(await sharedWidgetsHaveChanges(teamId)).toBe(true);

    // Publishing any page takes the footer live.
    const published = await publishPage(teamId, second.pageId);
    expect(published?.sharedWidgetsHaveChanges).toBe(false);
    expect(await sharedWidgetsHaveChanges(teamId)).toBe(false);
  });

  it("reports header/footer changes on a draft page of a live site", async () => {
    const live = await createPage({ teamId, name: "First" });
    await publishPage(teamId, live.pageId);
    const draft = await createPage({ teamId, name: "Second" });
    expect(await getPageByPageId(draft.pageId)).toMatchObject({
      status: "draft",
      sharedWidgetsHaveChanges: false,
    });

    const saved = await updatePage(teamId, draft.pageId, {
      layout: pageLayout([], {}, { copyrightText: "New footer" }),
    });
    expect(saved).toMatchObject({ status: "draft", sharedWidgetsHaveChanges: true });
  });

  it("discard-draft resets a header/footer-only edit", async () => {
    const created = await createPage({ teamId, name: "Home" });
    await publishPage(teamId, created.pageId);
    await updatePage(teamId, created.pageId, {
      layout: pageLayout([], { ctaLabel: "Draft CTA" }, {}),
    });

    const discarded = await discardPageDraft(teamId, created.pageId);

    expect(discarded?.status).toBe("published");
    expect(discarded?.sharedWidgetsHaveChanges).toBe(false);
    expect(discarded?.draftLayout[0].settings).not.toMatchObject({
      ctaLabel: "Draft CTA",
    });
  });

  it("shares draft and published header/footer settings across every team page", async () => {
    const first = await createPage({ teamId, name: "First" });
    const second = await createPage({
      teamId,
      name: "Second",
    });
    await publishPage(teamId, first.pageId);
    await publishPage(teamId, second.pageId);

    await updatePage(teamId, first.pageId, {
      layout: pageLayout(
        [],
        { ctaLabel: "Acme navigation" },
        { copyrightText: "© Acme" },
      ),
    });

    const secondDraft = await getPageByPageId(second.pageId);
    expect(secondDraft?.draftLayout[0].settings).toMatchObject({
      ctaLabel: "Acme navigation",
    });
    expect(secondDraft?.draftLayout.at(-1)?.settings).toMatchObject({
      copyrightText: "© Acme",
    });
    expect(secondDraft?.layout[0].settings).not.toMatchObject({
      ctaLabel: "Acme navigation",
    });

    await publishPage(teamId, first.pageId);
    const secondPublished = await getPageByPageId(second.pageId);
    expect(secondPublished?.layout[0].settings).toMatchObject({
      ctaLabel: "Acme navigation",
    });
    expect(secondPublished?.layout.at(-1)?.settings).toMatchObject({
      copyrightText: "© Acme",
    });

    const storedSecond = await db.query.pages.findFirst({
      where: eq(pages.id, second.id),
    });
    // Chrome lives on team settings / the release, not on page rows.
    expect(storedSecond?.draftLayout[0].settings).toBeUndefined();
    expect(storedSecond?.draftLayout.at(-1)?.settings).toBeUndefined();
    const release = await getActiveRelease(teamId);
    expect(release?.site.header).toMatchObject({ ctaLabel: "Acme navigation" });
    expect(release?.site.footer).toMatchObject({ copyrightText: "© Acme" });
  });

  it("rejects layouts that remove or duplicate mandatory shared blocks", async () => {
    const page = await createPage({
      teamId,
      name: "Guarded",
    });
    const bodyOnly = [
      {
        widgetId: "hero-1",
        name: "hero",
        deletable: true,
        moveable: true,
        shared: false,
      },
    ];

    await expect(
      updatePage(teamId, page.pageId, { layout: bodyOnly }),
    ).rejects.toBeInstanceOf(InvalidPageLayoutError);
    await expect(
      updatePage(teamId, page.pageId, {
        layout: [pageLayout()[0], pageLayout()[0], pageLayout()[1]],
      }),
    ).rejects.toBeInstanceOf(InvalidPageLayoutError);
  });

  it("edits the draft through its page file, leaving the shared header/footer alone", async () => {
    const created = await createPage({ teamId, name: "Pricing" });
    await updatePage(teamId, created.pageId, {
      layout: pageLayout([
        {
          widgetId: "w1",
          name: "hero",
          deletable: true,
          moveable: true,
          shared: false,
        },
        {
          widgetId: "w2",
          name: "faq",
          deletable: true,
          moveable: true,
          shared: false,
        },
      ]),
      title: "Pricing",
    });
    const before = (await getPageByPageId(created.pageId))!;
    const file = draftPageFile(before);
    expect(file).toContain('"name": "hero"');
    expect(file).not.toContain("header");

    const edited = await editPageDraft(teamId, created.pageId, [
      { old_str: '"title": "Pricing"', new_str: '"title": "Plans"' },
      { old_str: '      "name": "faq"', new_str: '      "name": "banner"' },
    ]);
    expect(edited?.draftTitle).toBe("Plans");
    expect(edited?.draftVersion).toBe(before.draftVersion + 1);
    expect(edited?.draftLayout.map((widget) => widget.name)).toEqual([
      "header",
      "hero",
      "banner",
      "footer",
    ]);
    expect(edited?.draftLayout[0].settings).toEqual(before.draftLayout[0].settings);
    expect(draftPageFile(edited!)).toBe(
      file
        .replace('"title": "Pricing"', '"title": "Plans"')
        .replace('"name": "faq"', '"name": "banner"'),
    );
  });

  it("keeps a dynamic standard page's content feed when its page file is edited", async () => {
    const created = await createPage({ teamId, name: "Docs" });
    await db
      .update(pages)
      .set({ slug: "docs", deletable: false })
      .where(eq(pages.id, created.id));
    const before = (await getPageByPageId(created.pageId))!;
    const slot = before.draftLayout.find((widget) => widget.name === "data-slot")!;
    const edited = await editPageDraft(teamId, created.pageId, [
      { old_str: '"layout": [', new_str: '"title": "Docs home",\n  "layout": [' },
    ]);
    const after = edited!.draftLayout.find((widget) => widget.name === "data-slot");
    expect(after).toMatchObject({ settings: slot.settings, deletable: false });
  });

  it("re-applies a page edit to a draft another save changed first", async () => {
    const created = await createPage({ teamId, name: "Race" });
    await editPageDraft(teamId, created.pageId, [
      {
        old_str: '"layout": []',
        new_str: '"title": "T",\n  "description": "D",\n  "layout": []',
      },
    ]);
    const [a, b] = await Promise.all([
      editPageDraft(teamId, created.pageId, [{ old_str: '"T"', new_str: '"Title"' }]),
      editPageDraft(teamId, created.pageId, [
        { old_str: '"D"', new_str: '"Description"' },
      ]),
    ]);
    expect([a?.draftVersion, b?.draftVersion].sort()).toEqual([3, 4]);
    const after = (await getPageByPageId(created.pageId))!;
    expect(after).toMatchObject({
      draftTitle: "Title",
      draftDescription: "Description",
    });
    // An edit whose text the other save changed fails instead of guessing.
    await expect(
      editPageDraft(teamId, created.pageId, [{ old_str: '"T"', new_str: '"X"' }]),
    ).rejects.toMatchObject({ code: "EDIT_NOT_FOUND" });
  });

  it("replaces a draft layout from page file form, keeping the shared header and footer", async () => {
    const created = await createPage({ teamId, name: "Replace" });
    const before = (await getPageByPageId(created.pageId))!;
    const settingsBefore = await getTeamSettings(teamId);
    const replaced = await replacePageDraftLayout(teamId, created.pageId, {
      layout: [
        { name: "hero", settings: { title: "New", description: "Some *text*." } },
      ],
      title: "SEO title",
    });
    expect(replaced?.draftLayout.map((widget) => widget.name)).toEqual([
      "header",
      "hero",
      "footer",
    ]);
    expect(replaced).toMatchObject({
      draftTitle: "SEO title",
      draftVersion: before.draftVersion + 1,
    });
    expect((await getTeamSettings(teamId))?.draftSharedWidgets).toEqual(
      settingsBefore?.draftSharedWidgets,
    );
    // A second replace keeps SEO fields it doesn't set.
    const again = await replacePageDraftLayout(teamId, created.pageId, { layout: [] });
    expect(again).toMatchObject({ draftTitle: "SEO title" });
    await expect(
      replacePageDraftLayout(
        teamId,
        created.pageId,
        { layout: [] },
        before.draftVersion,
      ),
    ).rejects.toBeInstanceOf(StaleDraftError);
  });

  it("requires one moveable, non-deletable FrontLit data slot on dynamic standard pages", async () => {
    const created = await createPage({
      teamId,
      name: "Docs",
    });
    await db
      .update(pages)
      .set({ slug: "docs", deletable: false })
      .where(eq(pages.id, created.id));

    const standardPage = await getPageByPageId(created.pageId);
    const content = standardPage!.draftLayout.find(
      (widget) => widget.name === "data-slot",
    )!;
    const [header, footer] = pageLayout();
    const pricing = {
      widgetId: "pricing-1",
      name: "pricing",
      deletable: true,
      moveable: true,
      shared: false,
    };

    const updated = await updatePage(teamId, created.pageId, {
      layout: [
        header,
        pricing,
        { ...content, deletable: true, moveable: false },
        footer,
      ],
    });
    expect(updated?.draftLayout.map((widget) => widget.name)).toEqual([
      "header",
      "pricing",
      "data-slot",
      "footer",
    ]);
    expect(
      updated?.draftLayout.find((widget) => widget.name === "data-slot"),
    ).toMatchObject({
      deletable: false,
      moveable: true,
      shared: false,
      settings: {
        slot: "content-feed",
        source: "documentation",
      },
    });

    await expect(
      updatePage(teamId, created.pageId, {
        layout: [header, pricing, footer],
      }),
    ).rejects.toBeInstanceOf(InvalidPageLayoutError);
    await expect(
      updatePage(teamId, created.pageId, {
        layout: [header, content, content, footer],
      }),
    ).rejects.toBeInstanceOf(InvalidPageLayoutError);
  });

  it("publish/update/discard are team-scoped and no-op for another team", async () => {
    const created = await createPage({
      teamId,
      name: "Home",
    });
    const { team: otherTeam } = await seedTeam(db, { name: "Other" });

    expect(
      await updatePage(otherTeam.id, created.pageId, {
        title: "hijacked",
      }),
    ).toBeNull();
    expect(await publishPage(otherTeam.id, created.pageId)).toBeNull();
    expect(await discardPageDraft(otherTeam.id, created.pageId)).toBeNull();

    const untouched = await getPageByPageId(created.pageId);
    expect(untouched?.draftTitle).toBeNull();
  });

  it("deletes a deletable page", async () => {
    const created = await createPage({
      teamId,
      name: "Scratch",
    });
    const result = await deletePage(teamId, created.pageId);

    expect(result.ok).toBe(true);
    expect(await getPageByPageId(created.pageId)).toBeUndefined();
  });

  it("refuses to delete a non-deletable (standard) page", async () => {
    const created = await createPage({
      teamId,
      name: "Homepage",
    });
    await db.update(pages).set({ deletable: false }).where(eq(pages.id, created.id));

    const result = await deletePage(teamId, created.pageId);

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("not_deletable");
    expect(await getPageByPageId(created.pageId)).not.toBeUndefined();
  });

  describe("site releases", () => {
    it("each publish activates a new release; unchanged content reuses its revision", async () => {
      const page = await createPage({ teamId, name: "Pricing" });
      await updatePage(teamId, page.pageId, { title: "Plans" });

      await publishPage(teamId, page.pageId);
      const first = await getActiveRelease(teamId);
      await publishPage(teamId, page.pageId);
      const second = await getActiveRelease(teamId);

      expect(first).not.toBeNull();
      expect(second).not.toBeNull();
      expect(second!.id).not.toBe(first!.id);
      expect((await getTeamSettings(teamId)).activeReleaseId).toBe(second!.id);

      const firstEntry = first!.pages.find((entry) => entry.slug === "pricing");
      const secondEntry = second!.pages.find((entry) => entry.slug === "pricing");
      expect(secondEntry?.revisionId).toBe(firstEntry?.revisionId);
      expect(secondEntry?.revision.hash).toBe(firstEntry?.revision.hash);
      expect(await listReleases(teamId)).toHaveLength(2);
    });

    it("reads only the requested pages of a release, with its site intact", async () => {
      const first = await createPage({ teamId, name: "First" });
      const second = await createPage({ teamId, name: "Second" });
      const draft = await createPage({ teamId, name: "Draft" });
      await publishPage(teamId, first.pageId);
      await publishPage(teamId, second.pageId);
      const full = (await getActiveRelease(teamId))!;
      expect(full.pages).toHaveLength(2);

      expect(await getActiveRelease(teamId, db as never, [first.id])).toEqual({
        ...full,
        pages: full.pages.filter((entry) => entry.pageId === first.id),
      });
      // No match is still a live site, not "nothing published".
      for (const ids of [[draft.id], []])
        expect(await getActiveRelease(teamId, db as never, ids)).toEqual({
          ...full,
          pages: [],
        });
    });

    it("activating an older release rolls the public page back", async () => {
      const page = await createPage({ teamId, name: "Pricing" });
      await updatePage(teamId, page.pageId, { title: "V1" });
      await publishPage(teamId, page.pageId);
      const v1 = await getActiveRelease(teamId);
      await updatePage(teamId, page.pageId, { title: "V2" });
      await publishPage(teamId, page.pageId);

      expect((await getPublishedPageBySlug(teamId, "pricing"))?.title).toBe("V2");

      await activateRelease(testDb, v1!);

      expect((await getPublishedPageBySlug(teamId, "pricing"))?.title).toBe("V1");
      const view = await getPageByPageId(page.pageId);
      expect(view?.title).toBe("V1");
      expect(view?.draftTitle).toBe("V2");
      expect(view?.status).toBe("published_with_changes");
      const releases = await listReleases(teamId);
      expect(releases.find((release) => release.active)?.releaseId).toBe(v1!.releaseId);
    });

    it("deleting a published page removes it from the active release", async () => {
      const keep = await createPage({ teamId, name: "Keep" });
      const scratch = await createPage({ teamId, name: "Scratch" });
      await publishPage(teamId, keep.pageId);
      await publishPage(teamId, scratch.pageId);
      expect(await getPublishedPageBySlug(teamId, "scratch")).not.toBeNull();
      const before = await getActiveRelease(teamId);

      expect((await deletePage(teamId, scratch.pageId)).ok).toBe(true);

      const after = await getActiveRelease(teamId);
      expect(after!.id).not.toBe(before!.id);
      expect(after!.pages.map((entry) => entry.slug)).toEqual(["keep"]);
      expect(await getPublishedPageBySlug(teamId, "scratch")).toBeNull();
      expect(await getPublishedPageBySlug(teamId, "keep")).not.toBeNull();
    });

    it("changing a published page's slug moves it in the active release", async () => {
      const page = await createPage({ teamId, name: "Pricing" });
      await updatePage(teamId, page.pageId, { title: "Live" });
      await publishPage(teamId, page.pageId);
      // An unpublished draft edit must not be published by the move.
      await updatePage(teamId, page.pageId, { title: "Draft only" });

      const moved = await updatePage(teamId, page.pageId, { slug: "plans" });

      expect(moved?.slug).toBe("plans");
      expect(await getPublishedPageBySlug(teamId, "pricing")).toBeNull();
      const live = await getPublishedPageBySlug(teamId, "plans");
      expect(live?.title).toBe("Live");
      expect(live?.pageId).toBe(page.pageId);
      expect(moved?.status).toBe("published_with_changes");
    });

    it("rejects reserved slugs", async () => {
      const page = await createPage({ teamId, name: "Widget" });

      await expect(
        updatePage(teamId, page.pageId, { slug: "embed" }),
      ).rejects.toBeInstanceOf(InvalidSlugError);
      expect((await getPageByPageId(page.pageId))?.slug).toBe("widget");
    });
  });

  describe("script embeds", () => {
    const embed = (content: string, contentType = "script") => ({
      widgetId: `embed-${content.length}`,
      name: "embed",
      deletable: true,
      moveable: true,
      settings: { contentType, content },
    });
    const script = "<script>steal()</script>";
    const owner = { allowScripts: true };

    async function pageWith(...blocks: ReturnType<typeof embed>[]) {
      const page = await createPage({ teamId, name: "Embeds" });
      const [header, footer] = page.draftLayout;
      return { page, layout: [header, ...blocks, footer] as typeof page.draftLayout };
    }

    it("refuses a new or changed script from someone who may not run site code", async () => {
      const { page, layout } = await pageWith(embed(script));
      await expect(updatePage(teamId, page.pageId, { layout })).rejects.toBeInstanceOf(
        ScriptEmbedForbiddenError,
      );
      await expect(
        replacePageDraftLayout(teamId, page.pageId, {
          layout: [
            { name: "embed", settings: { contentType: "script", content: script } },
          ],
        }),
      ).rejects.toBeInstanceOf(ScriptEmbedForbiddenError);

      await updatePage(teamId, page.pageId, { layout }, owner);
      await expect(
        editPageDraft(teamId, page.pageId, [{ old_str: "steal()", new_str: "more()" }]),
      ).rejects.toBeInstanceOf(ScriptEmbedForbiddenError);
      const [header, , footer] = layout;
      await expect(
        updatePage(teamId, page.pageId, {
          layout: [header, embed("<script>more()</script>"), footer] as typeof layout,
        }),
      ).rejects.toBeInstanceOf(ScriptEmbedForbiddenError);
    });

    it("refuses turning a saved URL embed's content into a script", async () => {
      const { page, layout } = await pageWith(embed(script, "url"));
      await updatePage(teamId, page.pageId, { layout });
      const [header, , footer] = layout;
      await expect(
        updatePage(teamId, page.pageId, {
          layout: [header, embed(script), footer] as typeof layout,
        }),
      ).rejects.toBeInstanceOf(ScriptEmbedForbiddenError);
    });

    it("keeps a page with the owner's script editable by others", async () => {
      const { page, layout } = await pageWith(embed(script));
      await updatePage(teamId, page.pageId, { layout }, owner);
      await publishPage(teamId, page.pageId);
      const [header, , footer] = layout;
      // Removed, then put back: it is still in the live version.
      await updatePage(teamId, page.pageId, { layout: [header, footer] });
      const restored = await updatePage(teamId, page.pageId, {
        layout: [
          header,
          embed("https://example.com", "url"),
          embed(script),
          footer,
        ] as typeof layout,
      });
      expect(
        restored!.draftLayout.filter((block) => block.name === "embed"),
      ).toHaveLength(2);
    });

    it("lets others keep a script that is only live, but not add one", async () => {
      const { page, layout } = await pageWith(embed(script));
      const { page: other, layout: otherLayout } = await pageWith(
        embed("<script>other()</script>"),
      );
      for (const [row, blocks] of [
        [page, layout],
        [other, otherLayout],
      ] as const) {
        await updatePage(teamId, row.pageId, { layout: blocks }, owner);
        await publishPage(teamId, row.pageId);
      }
      const [header, , footer] = layout;
      await updatePage(teamId, page.pageId, { layout: [header, footer] });

      const kept = await updatePage(teamId, page.pageId, { layout });
      expect(kept!.draftLayout.map((block) => block.name)).toContain("embed");
      await updatePage(teamId, page.pageId, { layout: [header, footer] });
      // Neither a new script nor one that is live on another page.
      for (const content of ["<script>more()</script>", "<script>other()</script>"])
        await expect(
          updatePage(teamId, page.pageId, {
            layout: [header, embed(content), footer] as typeof layout,
          }),
        ).rejects.toBeInstanceOf(ScriptEmbedForbiddenError);
    });
  });

  describe("social images and media library reflection", () => {
    it("updates page with Unsplash social image and never adds it to media library", async () => {
      const page = await createPage({ teamId, name: "Features" });
      const updated = await updatePage(teamId, page.pageId, {
        socialImage:
          "https://images.unsplash.com/photo-1579783902614-a3fb3927b675?auto=format",
      });

      expect(updated?.draftSocialImage).toMatchObject({
        url: "https://images.unsplash.com/photo-1579783902614-a3fb3927b675?auto=format",
      });

      const media = await listMedia({ teamId });
      expect(media).toHaveLength(0);
    });

    it("promotes an external page social image without accepting its supplied metadata as verified library media", async () => {
      const page = await createPage({ teamId, name: "Pricing" });
      const updated = await updatePage(teamId, page.pageId, {
        socialImage: {
          file: "https://medialit.example/card.png",
          thumbnail: "https://medialit.example/thumb.png",
          mediaId: "ml_page_123",
          alt: "Pricing Social Card",
        },
      });

      expect(updated?.draftSocialImage).toMatchObject({
        url: "https://medialit.example/card.png",
        alt: "Pricing Social Card",
      });
      // A supplied mediaId is never copied into mediaLitId.
      expect(updated?.draftSocialImage).not.toHaveProperty("mediaLitId");

      const published = await publishPage(teamId, page.pageId);
      // Revision content is canonical: only url and alt are published.
      expect(published?.socialImage).toEqual({
        url: "https://medialit.example/card.png",
        alt: "Pricing Social Card",
      });

      const media = await listMedia({ teamId });
      const found = media.find((m) => m.url === "https://medialit.example/card.png");
      expect(found).toBeUndefined();
    });
  });
});
