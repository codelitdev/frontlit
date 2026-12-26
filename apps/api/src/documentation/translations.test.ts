import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";
vi.mock("../media/service", () => ({ deleteMedia: vi.fn() }));
vi.mock("../db/client", async () => ({ db: await makeTestDb() }));
import { db as appDb } from "../db/client";
import {
  docSections,
  documentationPublications,
  documentationRevisions,
  documentationSettings,
  documents,
} from "../db/schema";
import { eq, sql } from "drizzle-orm";
import {
  changeDocumentation,
  getDocsSettings,
  saveDocumentation,
  updateDocsSettings,
  validateDocumentation,
} from "./authoring";
import {
  commitPurge,
  preflightPurge,
  processPublication,
  queuePublication,
  readDocumentation,
  readDocumentationIndex,
} from "./publications";
import { attachOneDocumentIndex, isDocIndexable } from "./index-status";
import { attachTranslationState } from "./translations";
import { readLocalizedDocumentation } from "./localized";
import { retryDocumentationPublication } from "./experience";
import { documentationMemberships } from "../db/schema";
import { listDocuments } from "../documents/queries";

const db = appDb as unknown as TestDb;

describe("docs translations (docs i18n PRD D2, D3, D9.1)", () => {
  let teamId: string;
  let ownerId: string;
  beforeEach(async () => {
    const seeded = await seedTeam(db);
    teamId = seeded.team.id;
    ownerId = seeded.account.id;
  });
  const codes = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error: any) {
      return (error.diagnostics ?? []).map((d: any) => d.code);
    }
    throw new Error("Expected failure");
  };
  async function enable(locales: string[], defaultLocale?: string) {
    const s = await getDocsSettings(teamId);
    return updateDocsSettings(teamId, {
      expectedDocsDraftVersion: s.draftVersion,
      locales,
      ...(defaultLocale ? { defaultLocale } : {}),
    });
  }
  async function publish(selected: any[], removals: string[] = []) {
    const s = await getDocsSettings(teamId);
    const job = await queuePublication(teamId, {
      selected: selected.map((d) => ({
        documentId: d.documentId,
        expectedDraftVersion: d.draftVersion,
      })),
      removals,
      expectedPublicationId: s.activePublicationId,
      expectedDocsDraftVersion: s.draftVersion,
      idempotencyKey: crypto.randomUUID(),
    });
    return processPublication(teamId, job.publicationId);
  }
  const source = () =>
    saveDocumentation(teamId, null, {
      title: "Getting started",
      slug: "getting-started",
      markdown: "## Set up email\n\nOpen settings.\n",
    });
  const translate = (sourceId: string, extra: any = {}) =>
    saveDocumentation(teamId, null, {
      title: "Démarrage",
      translationOf: sourceId,
      locale: "fr",
      ...extra,
    });

  it("normalizes languages and locks the default once translations exist", async () => {
    expect(await enable(["FR", "pt_br", "en"])).toMatchObject({
      defaultLocale: "en",
      locales: ["fr", "pt-BR"],
    });
    expect(await codes(() => enable(["xx"]))).toEqual(["INVALID_LOCALE"]);
    const s = (await source())!;
    await translate(s.documentId);
    expect(await codes(() => enable(["fr"], "de"))).toEqual(["DEFAULT_LOCALE_LOCKED"]);
  });

  it("creates a translation as a copy of its source and refuses duplicates and source-owned fields", async () => {
    const s = (await source())!;
    expect(await codes(() => translate(s.documentId))).toEqual(["LOCALE_NOT_ENABLED"]);
    await enable(["fr"]);
    const fr = (await translate(s.documentId))!;
    expect(fr).toMatchObject({ locale: "fr", translationOf: s.documentId });
    // Headings keep their anchors when translated.
    expect(fr.draftMarkdown).toContain("## Set up email {#set-up-email}");
    const again = await translate(s.documentId).catch((e) => e);
    expect(again.diagnostics[0]).toMatchObject({
      code: "TRANSLATION_EXISTS",
      documentId: fr.documentId,
    });
    expect(
      await codes(() =>
        saveDocumentation(teamId, fr.documentId, {
          expectedDraftVersion: fr.draftVersion,
          meta: { sectionId: null },
        }),
      ),
    ).toEqual(["TRANSLATION_FIELD_OWNED_BY_SOURCE"]);
    expect(await codes(() => translate(fr.documentId, { locale: "fr" }))).toEqual([
      "INVALID_REFERENCE",
    ]);
    // Default-language lists don't show translations; `locale` does.
    expect((await listDocuments("doc", { teamId })).map((d) => d.documentId)).toEqual([
      s.documentId,
    ]);
    expect(
      (await listDocuments("doc", { teamId, locale: "fr" })).map((d) => d.documentId),
    ).toEqual([fr.documentId]);
  });

  it("publishes a translation at its source's route per locale, with its own slug when set", async () => {
    await enable(["fr"]);
    const s = (await source())!;
    const fr = (await translate(s.documentId, {
      markdown: "## Configurer {#set-up-email}\n",
    }))!;
    expect(await codes(() => publish([fr]))).toEqual([
      "TRANSLATION_SOURCE_NOT_PUBLISHED",
    ]);
    // "Check changes" reports the same rule before publishing.
    const check = await validateDocumentation(teamId, {
      mode: "publication",
      selected: [{ documentId: fr.documentId, expectedDraftVersion: fr.draftVersion }],
      removals: [],
    });
    expect(check?.publishable).toBe(false);
    expect(check?.diagnostics.map((d: any) => d.code)).toEqual([
      "TRANSLATION_SOURCE_NOT_PUBLISHED",
    ]);
    expect((await publish([s, fr]))?.status).toBe("active");
    const live = await readDocumentation(teamId);
    expect(live.items.map((i: any) => i.slug)).toEqual(["getting-started"]);
    const french = await readDocumentation(teamId, undefined, { locale: "fr" });
    expect(french.items.map((i: any) => [i.slug, i.title])).toEqual([
      ["getting-started", "Démarrage"],
    ]);
    // An own slug moves the French page; it may not take another page's route.
    const current = (await db.query.documents.findFirst({
      where: eq(documents.documentId, fr.documentId),
    }))!;
    const moved = (await saveDocumentation(teamId, fr.documentId, {
      expectedDraftVersion: current.draftVersion,
      slug: "demarrage",
    }))!;
    expect((await publish([moved]))?.status).toBe("active");
    expect(
      (await readDocumentation(teamId, undefined, { locale: "fr" })).items[0].slug,
    ).toBe("demarrage");
  });

  it("marks a translation outdated when its source is republished, until markCurrent", async () => {
    await enable(["fr"]);
    const s = (await source())!;
    const fr = (await translate(s.documentId))!;
    await publish([s, fr]);
    const [fresh] = await attachTranslationState([
      (await db.query.documents.findFirst({
        where: eq(documents.documentId, fr.documentId),
      }))!,
    ]);
    expect((fresh as any).outdated).toBe(true); // created before the source was published
    let row = (await db.query.documents.findFirst({
      where: eq(documents.documentId, fr.documentId),
    }))!;
    row = (await saveDocumentation(teamId, fr.documentId, {
      expectedDraftVersion: row.draftVersion,
      markCurrent: true,
    }))!;
    const [current] = await attachTranslationState([row as any]);
    expect((current as any).outdated).toBe(false);
    const edited = (await saveDocumentation(teamId, s.documentId, {
      expectedDraftVersion: (await db.query.documents.findFirst({
        where: eq(documents.documentId, s.documentId),
      }))!.draftVersion,
      markdown: "## Set up email\n\nOpen the settings page.\n",
    }))!;
    await publish([edited]);
    const [after] = await attachTranslationState([
      (await db.query.documents.findFirst({
        where: eq(documents.documentId, fr.documentId),
      }))!,
    ]);
    expect((after as any).outdated).toBe(true);
    const [sourceState] = await attachTranslationState([
      (await db.query.documents.findFirst({
        where: eq(documents.documentId, s.documentId),
      }))!,
    ]);
    expect((sourceState as any).translations.fr).toMatchObject({
      documentId: fr.documentId,
      outdated: true,
    });
    expect(
      (await listDocuments("doc", { teamId, needsTranslation: "fr" })).map(
        (d) => d.documentId,
      ),
    ).toEqual([s.documentId]);
  });

  it("drops translations with their source or language and deletes them with the source", async () => {
    await enable(["fr"]);
    const s = (await source())!;
    const fr = (await translate(s.documentId))!;
    await publish([s, fr]);
    await publish([], [s.documentId]);
    expect(
      (await readDocumentation(teamId, undefined, { locale: "fr" })).items,
    ).toEqual([]);
    const row = (await db.query.documents.findFirst({
      where: eq(documents.documentId, s.documentId),
    }))!;
    await changeDocumentation(teamId, s.documentId, row.draftVersion, "delete");
    expect(
      await db.query.documents.findFirst({
        where: eq(documents.documentId, fr.documentId),
      }),
    ).toBeUndefined();
  });

  it("unpublishes a removed language's translations and keeps their drafts", async () => {
    await enable(["fr"]);
    const s = (await source())!;
    const fr = (await translate(s.documentId))!;
    await publish([s, fr]);
    await enable([]);
    const again = (await db.query.documents.findFirst({
      where: eq(documents.documentId, s.documentId),
    }))!;
    const edited = (await saveDocumentation(teamId, s.documentId, {
      expectedDraftVersion: again.draftVersion,
      title: "Getting started!",
    }))!;
    await publish([edited]);
    expect(
      (await readDocumentation(teamId, undefined, { locale: "fr" })).items,
    ).toEqual([]);
    expect(
      await db.query.documents.findFirst({
        where: eq(documents.documentId, fr.documentId),
      }),
    ).toBeTruthy();
  });

  it("serves each language with fallbacks, alternates and localized links (D3, D4, I10)", async () => {
    await enable(["fr", "de"]);
    const s = (await source())!;
    const other = (await saveDocumentation(teamId, null, {
      title: "Inbox",
      slug: "inbox",
      markdown: "See [start](/docs/getting-started#set-up-email).\n",
    }))!;
    const fr = (await translate(s.documentId, {
      slug: "demarrage",
      markdown: "## Configurer {#set-up-email}\n",
    }))!;
    const frInbox = (await saveDocumentation(teamId, null, {
      title: "Boîte",
      translationOf: other.documentId,
      locale: "fr",
      markdown: "Voir [début](/docs/getting-started#set-up-email).\n",
    }))!;
    const billing = (await saveDocumentation(teamId, null, {
      title: "Billing",
      slug: "billing",
      markdown: "See [start](/docs/getting-started#set-up-email).\n",
    }))!;
    await publish([s, other, fr, frInbox, billing]);

    const english = (await readLocalizedDocumentation(teamId, undefined, null))!;
    expect(
      Object.fromEntries(
        english.items.map((i: any) => [i.slug, [i.fallback, i.alternates]]),
      ),
    ).toEqual({
      "getting-started": [false, { en: "getting-started", fr: "demarrage" }],
      inbox: [false, { en: "inbox", fr: "inbox" }],
      billing: [false, { en: "billing" }],
    });

    const french = (await readLocalizedDocumentation(teamId, undefined, "fr"))!;
    const bySlug = Object.fromEntries(french.items.map((i: any) => [i.slug, i]));
    expect(bySlug.demarrage).toMatchObject({
      title: "Démarrage",
      sourceSlug: "getting-started",
      fallback: false,
      titles: { en: "Getting started", fr: "Démarrage" },
    });
    expect(JSON.stringify(bySlug.inbox.content)).toContain(
      "/fr/docs/demarrage#set-up-email",
    );
    // An untranslated page shows the English text, with links still in French.
    expect(bySlug.billing.fallback).toBe(true);
    expect(JSON.stringify(bySlug.billing.content)).toContain(
      "/fr/docs/demarrage#set-up-email",
    );

    // German: nothing translated, so every page falls back to English.
    const german = (await readLocalizedDocumentation(teamId, undefined, "de"))!;
    expect(german.items.every((i: any) => i.fallback && i.locale === "de")).toBe(true);
    // A language that isn't enabled has no docs area.
    expect(await readLocalizedDocumentation(teamId, undefined, "es")).toBeNull();
  });

  it("keeps a live translation's language when a failed publication is retried", async () => {
    await enable(["fr"]);
    const s = (await source())!;
    const fr = (await translate(s.documentId))!;
    await publish([s, fr]);
    const row = (await db.query.documents.findFirst({
      where: eq(documents.documentId, s.documentId),
    }))!;
    const broken = (await saveDocumentation(teamId, s.documentId, {
      expectedDraftVersion: row.draftVersion,
      markdown: "See [missing](/docs/missing).\n",
    }))!;
    const failed = (await publish([broken]))!;
    expect(failed.status).toBe("failed");
    const retry = (await retryDocumentationPublication(
      teamId,
      failed.publicationId,
      crypto.randomUUID(),
    ))!;
    const members = await db.query.documentationMemberships.findMany({
      where: eq(documentationMemberships.publicationId, retry.publicationId),
    });
    expect(members.map((m) => [m.documentId, m.locale]).sort()).toEqual(
      [
        [s.documentId, null],
        [fr.documentId, "fr"],
      ].sort(),
    );
  });

  it("checks a translation's link anchors on the page the link lands on (D6)", async () => {
    await enable(["fr"]);
    const s = (await source())!;
    const other = (await saveDocumentation(teamId, null, {
      title: "Inbox",
      slug: "inbox",
      markdown: "Text.\n",
    }))!;
    // The French page translates the heading without keeping its anchor.
    const fr = (await translate(s.documentId, { markdown: "## Configurer\n" }))!;
    const frInbox = (await saveDocumentation(teamId, null, {
      title: "Boîte",
      translationOf: other.documentId,
      locale: "fr",
      markdown: "Voir [début](/docs/getting-started#set-up-email).\n",
    }))!;
    const failed = await publish([s, other, fr, frInbox]);
    expect(failed?.status).toBe("failed");
    expect(failed?.diagnostics.map((d: any) => d.code)).toEqual(["BROKEN_ANCHOR"]);
    // Without a French page the link lands on the English one, which has it.
    expect((await publish([s, other, frInbox]))?.status).toBe("active");
  });

  const row = async (documentId: string) =>
    (await db.query.documents.findFirst({
      where: eq(documents.documentId, documentId),
    }))!;
  const page = async (slug: string, meta: any = {}) =>
    (await saveDocumentation(teamId, null, {
      title: slug,
      slug,
      markdown: `Text of ${slug}.\n`,
      meta,
    }))!;

  it("reads the same live pages with and without their content, in every language", async () => {
    await enable(["fr", "de"]);
    const [section] = await db
      .insert(docSections)
      .values({ teamId, name: "Guides", slug: "guides" })
      .returning();
    const s = (await source())!;
    const fr = (await translate(s.documentId))!;
    const sectioned = await page("sectioned", { sectionId: section.sectionId });
    const hidden = await page("hidden", { indexable: false });
    const removed = await page("removed");
    const purged = await page("purged");
    const odd = await page("odd");
    await page("draft-only");
    expect(
      (await publish([s, fr, sectioned, hidden, removed, purged, odd]))?.status,
    ).toBe("active");
    expect((await publish([], [removed.documentId]))?.status).toBe("active");
    const plan = await preflightPurge(teamId, [purged.documentId], ownerId);
    await commitPurge(
      teamId,
      {
        planId: plan.purgeId,
        planHash: plan.planHash,
        acknowledgment: "irreversible-deletion",
        idempotencyKey: "purge",
      },
      {
        accountId: ownerId,
        isOwner: true,
        authKind: "session",
        sessionAuthenticatedAt: new Date(),
      },
    );
    // Only a JSON false hides a page from search; the text "false" does not.
    await db
      .update(documentationRevisions)
      .set({
        snapshot: sql`jsonb_set(snapshot, '{draftMeta,indexable}', '"false"')`,
      })
      .where(eq(documentationRevisions.documentId, odd.documentId));

    const byId = (a: any, b: any) => a.documentId.localeCompare(b.documentId);
    const ids: Record<string, string[]> = {};
    for (const locale of [undefined, null, "fr", "de", "*"]) {
      const full = await readDocumentation(teamId, undefined, { locale });
      const slim = await readDocumentationIndex(teamId, { locale });
      expect({ ...slim, items: [...slim.items].sort(byId) }).toEqual({
        publicationId: full.publicationId,
        policyEpoch: full.policyEpoch,
        indexing: full.indexing,
        items: full.items
          .map((item) => ({
            documentId: item.documentId,
            revisionId: item.revisionId,
            translationOf: item.translationOf,
            sectionId: item.meta?.sectionId ?? null,
            indexable: isDocIndexable(item.meta),
          }))
          .sort(byId),
      });
      ids[String(locale)] = slim.items.map((item) => item.documentId).sort();
    }
    const english = [s, sectioned, hidden, odd].map((d) => d.documentId).sort();
    expect(ids).toEqual({
      undefined: english,
      null: english,
      fr: [fr.documentId],
      de: [],
      "*": [...english, fr.documentId].sort(),
    });
    const all = (await readDocumentationIndex(teamId, { locale: "*" })).items;
    const find = (d: any) => all.find((item) => item.documentId === d.documentId);
    expect(find(sectioned)?.sectionId).toBe(section.sectionId);
    expect(find(fr)?.translationOf).toBe(s.documentId);
    expect(all.filter((item) => !item.indexable)).toEqual([find(hidden)]);
  });

  it.each([
    ["full", (expected?: any) => readDocumentation(teamId, expected)],
    ["slim", (expected?: any) => readDocumentationIndex(teamId, { expected })],
  ])("applies the live read rules to the %s read", async (_name, read) => {
    await publish([(await source())!]);
    const { publicationId, policyEpoch } = await read();
    expect(publicationId).toBeTruthy();
    await expect(read({ publicationId: "pub_other" })).rejects.toThrow();
    await expect(read({ policyEpoch: policyEpoch + 1 })).rejects.toThrow();
    process.env.DOCS_RESTORE_PENDING = "true";
    try {
      await expect(read()).rejects.toThrow();
    } finally {
      delete process.env.DOCS_RESTORE_PENDING;
    }

    // The policy changes after the settings were read, so the read starts over.
    const publications = db.query.documentationPublications;
    const findFirst = publications.findFirst.bind(publications);
    const spy = vi.spyOn(publications, "findFirst").mockImplementationOnce(((
      args: any,
    ) =>
      db
        .update(documentationSettings)
        .set({ policyEpoch: policyEpoch + 1 })
        .where(eq(documentationSettings.teamId, teamId))
        .then(() => findFirst(args))) as any);
    try {
      const live = await read();
      expect(live).toMatchObject({ publicationId, policyEpoch: policyEpoch + 1 });
      expect(live.items).toHaveLength(1);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("shows a page's search state from its live version, not its draft", async () => {
    await enable(["fr"]);
    const s = (await source())!;
    const fr = (await translate(s.documentId))!;
    await publish([s, fr]);
    const state = async (documentId: string) =>
      (await attachOneDocumentIndex("doc", await row(documentId))).index?.state;
    expect(await state(fr.documentId)).toBe("indexed");
    expect(await state(s.documentId)).toBe("indexed");
    const edited = (await saveDocumentation(teamId, s.documentId, {
      expectedDraftVersion: (await row(s.documentId)).draftVersion,
      meta: { indexable: false },
    }))!;
    expect(await state(s.documentId)).toBe("indexed");
    expect((await publish([edited]))?.status).toBe("active");
    expect(await state(s.documentId)).toBe("excluded");
  });

  it("limits a publication by the bytes of its text, not its characters", async () => {
    const s = (await source())!;
    const settings = await getDocsSettings(teamId);
    const job = await queuePublication(teamId, {
      selected: [{ documentId: s.documentId, expectedDraftVersion: s.draftVersion }],
      removals: [],
      expectedPublicationId: null,
      expectedDocsDraftVersion: settings.draftVersion,
      idempotencyKey: "too-large",
    });
    // 6 million characters, 12 million bytes.
    await db
      .update(documentationRevisions)
      .set({ markdown: sql`repeat('é', 6000000)` })
      .where(eq(documentationRevisions.documentId, s.documentId));
    await processPublication(teamId, job.publicationId);
    const failed = await db.query.documentationPublications.findFirst({
      where: eq(documentationPublications.publicationId, job.publicationId),
    });
    expect(failed?.status).toBe("failed");
    expect(failed?.diagnostics.map((d: any) => d.code)).toEqual(["CANDIDATE_LIMIT"]);
  });
});
