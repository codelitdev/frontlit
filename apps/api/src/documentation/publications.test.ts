import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";
vi.mock("../media/service", () => ({
  deleteMedia: vi.fn(),
}));
vi.mock("../db/client", async () => ({ db: await makeTestDb() }));
import { db as appDb } from "../db/client";
import {
  documentationPublications as publications,
  documentationDeliveryOutbox as outbox,
  documentationRevisions as revisions,
  documents,
  docSections,
  documentationGitBindings,
  documentationImprovements,
  documentationMemberships,
} from "../db/schema";
import { saveDocumentation, getDocsSettings } from "./authoring";
import {
  queuePublication,
  claimPublication,
  preparePublication,
  activatePublication,
  processPublication,
  readDocumentation,
  deliverDocumentationEvent,
  cleanupDocumentation,
  preflightPurge,
  commitPurge,
} from "./publications";
import { eq, inArray, NoopLogger } from "drizzle-orm";
import { media } from "../db/schema";
import { deleteMediaRecord } from "../media/queries";
import { documentationEvidenceAllowed } from "./publications";
const db = appDb as unknown as TestDb;
describe("D3 immutable publication and policy (DM-PUBLISH/NAV/DELIVERY/RETENTION)", () => {
  let teamId: string;
  let ownerId: string;
  beforeEach(async () => {
    const seeded = await seedTeam(db);
    teamId = seeded.team.id;
    ownerId = seeded.account.id;
  });
  async function doc(
    title = "First",
    slug = "first",
    markdown = "## Setup\n\nPublished body",
  ) {
    return (await saveDocumentation(teamId, null, { title, slug, markdown }))!;
  }
  async function queue(
    selected: any[] = [],
    removals: string[] = [],
    key: string = crypto.randomUUID(),
  ) {
    const s = await getDocsSettings(teamId);
    return queuePublication(teamId, {
      selected,
      removals,
      expectedPublicationId: s.activePublicationId,
      expectedDocsDraftVersion: s.draftVersion,
      idempotencyKey: key,
    });
  }
  const select = (d: any) => ({
    documentId: d.documentId,
    expectedDraftVersion: d.draftVersion,
  });
  async function publish(d: any) {
    const job = await queue([select(d)]);
    return (await processPublication(teamId, job.publicationId))!;
  }
  it("replays an admitted publication idempotently even when the shared hourly quota is full", async () => {
    const d = await doc();
    const admitted = await queue([select(d)], [], "admitted-once");
    await db.insert(publications).values(
      Array.from({ length: 19 }, (_, i) => ({
        teamId,
        idempotencyKey: `quota-${i}`,
        inputHash: "hash",
        source: "editor" as const,
        generation: i + 100,
        purgeGeneration: 0,
        docsDraftVersion: 1,
        indexing: { enabled: false },
        navigation: [],
        status: "failed" as const,
      })),
    );
    expect(await queue([select(d)], [], "admitted-once")).toMatchObject({
      publicationId: admitted.publicationId,
    });
    await db
      .update(publications)
      .set({ status: "failed" })
      .where(eq(publications.publicationId, admitted.publicationId));
    await expect(queue([select(d)], [], "new-admission")).rejects.toMatchObject({
      retryAfter: expect.any(Number),
    });
    expect(
      (
        await db.query.documentationPublications.findMany({
          where: eq(publications.teamId, teamId),
        })
      ).filter((p) => p.admissionType === "explicit"),
    ).toHaveLength(20);
  });
  it("keeps old content live through admission and preparation, then switches once with an outbox event (V07,V08,V31)", async () => {
    const d = await doc();
    const first = await publish(d);
    const edit = (await saveDocumentation(teamId, d.documentId, {
      expectedDraftVersion: 1,
      markdown: "New body",
    }))!;
    const job = await queue([select(edit)]);
    expect((await readDocumentation(teamId)).items[0].content).toEqual(d.draftContent);
    const claimed = (await claimPublication(teamId, job.publicationId))!;
    await preparePublication(claimed);
    expect((await readDocumentation(teamId)).publicationId).toBe(first.publicationId);
    await activatePublication(teamId, job.publicationId, claimed.leaseToken!);
    const live = await readDocumentation(teamId);
    expect(live.items[0].content).toEqual(edit.draftContent);
    expect(live.publicationId).toBe(job.publicationId);
    expect(
      (
        await db.query.documentationDeliveryOutbox.findMany({
          where: eq(outbox.teamId, teamId),
        })
      ).length,
    ).toBe(2);
    const replay = await activatePublication(
      teamId,
      job.publicationId,
      "lost-after-commit",
    );
    expect(replay?.publicationId).toBe(job.publicationId);
    expect(
      (
        await db.query.documentationDeliveryOutbox.findMany({
          where: eq(outbox.teamId, teamId),
        })
      ).length,
    ).toBe(2);
  });
  it("captures immutable input so edits after enqueue survive activation as dirty drafts (V09)", async () => {
    const d = await doc();
    const job = await queue([select(d)]);
    const edit = await saveDocumentation(teamId, d.documentId, {
      expectedDraftVersion: 1,
      title: "Newer work",
    });
    await processPublication(teamId, job.publicationId);
    expect((await readDocumentation(teamId)).items[0].title).toBe("First");
    expect(
      (
        await db.query.documents.findFirst({
          where: eq(documents.documentId, d.documentId),
        })
      )?.draftTitle,
    ).toBe(edit?.draftTitle);
  });
  it("rejects stale Section review and keeps post-enqueue navigation changes staged (V34)", async () => {
    const d = await doc();
    const [section] = await db
      .insert(docSections)
      .values({ teamId, name: "Captured", slug: "captured" })
      .returning();
    const assigned = (await saveDocumentation(teamId, d.documentId, {
      expectedDraftVersion: 1,
      meta: { sectionId: section.sectionId },
    }))!;
    const s = await getDocsSettings(teamId);
    await expect(
      queuePublication(teamId, {
        selected: [select(assigned)],
        removals: [],
        expectedPublicationId: null,
        expectedDocsDraftVersion: s.draftVersion - 1,
        idempotencyKey: "stale",
      }),
    ).rejects.toThrow();
    const job = await queue([select(assigned)]);
    await db
      .update(docSections)
      .set({ name: "New draft name" })
      .where(eq(docSections.sectionId, section.sectionId));
    await processPublication(teamId, job.publicationId);
    expect((await readDocumentation(teamId)).sections[0].name).toBe("Captured");
  });
  it("rejects stale leases and supersedes an older request generation (V08,V15)", async () => {
    const d = await doc();
    const a = await queue([select(d)]);
    const claimed = (await claimPublication(teamId, a.publicationId))!;
    await preparePublication(claimed);
    await expect(
      activatePublication(teamId, a.publicationId, "wrong"),
    ).rejects.toThrow();
    const b = await queue([select(d)]);
    expect(
      (await activatePublication(teamId, a.publicationId, claimed.leaseToken!))?.status,
    ).toBe("superseded");
    expect((await readDocumentation(teamId)).items).toEqual([]);
    expect((await processPublication(teamId, b.publicationId))?.status).toBe("active");
  });
  it("reclaims an expired preparation without changing captured input (V08)", async () => {
    const d = await doc();
    const job = await queue([select(d)]);
    const first = (await claimPublication(teamId, job.publicationId))!;
    await db
      .update(publications)
      .set({ leaseExpiresAt: new Date(0) })
      .where(eq(publications.publicationId, job.publicationId));
    const second = (await claimPublication(teamId, job.publicationId))!;
    expect(second.leaseToken).not.toBe(first.leaseToken);
    expect(await preparePublication(first)).toBeUndefined();
    await preparePublication(second);
    await activatePublication(teamId, job.publicationId, second.leaseToken!);
    expect((await readDocumentation(teamId)).items[0].title).toBe("First");
  });
  it("keeps a last-good publication on invalid candidate links (V07)", async () => {
    const d = await doc();
    const first = await publish(d);
    const edit = (await saveDocumentation(teamId, d.documentId, {
      expectedDraftVersion: 1,
      markdown: "[Missing](/docs/missing)",
    }))!;
    const job = await queue([select(edit)]);
    expect((await processPublication(teamId, job.publicationId))?.status).toBe(
      "failed",
    );
    expect((await readDocumentation(teamId)).publicationId).toBe(first.publicationId);
  });
  it("replays identical admission and rejects key reuse without orphan snapshots", async () => {
    const d = await doc();
    const first = await queue([select(d)], [], "replay");
    expect((await queue([select(d)], [], "replay")).publicationId).toBe(
      first.publicationId,
    );
    await expect(queue([], [], "replay")).rejects.toThrow();
    expect(
      (
        await db.query.documentationPublications.findMany({
          where: eq(publications.teamId, teamId),
        })
      ).length,
    ).toBe(1);
  });
  it("permits atomic route swaps, and rolls back duplicate candidates (V03,V04)", async () => {
    const a = await doc("A", "a");
    const b = await doc("B", "b");
    const initial = await queue([select(a), select(b)]);
    await processPublication(teamId, initial.publicationId);
    const aa = (await saveDocumentation(teamId, a.documentId, {
      expectedDraftVersion: 1,
      slug: "b",
    }))!;
    await expect(queue([select(aa)])).rejects.toThrow();
    const bb = (await saveDocumentation(teamId, b.documentId, {
      expectedDraftVersion: 1,
      slug: "a",
    }))!;
    const swapped = await queue([select(aa), select(bb)]);
    await processPublication(teamId, swapped.publicationId);
    expect(
      (await readDocumentation(teamId)).items.find((x) => x.documentId === a.documentId)
        ?.slug,
    ).toBe("b");
  });
  it("normal removal validates remaining links before unpublishing (V10)", async () => {
    const a = await doc("A", "a", "[B](/docs/b)");
    const b = await doc("B", "b");
    const initial = await queue([select(a), select(b)]);
    await processPublication(teamId, initial.publicationId);
    const removal = await queue([], [b.documentId]);
    expect((await processPublication(teamId, removal.publicationId))?.status).toBe(
      "failed",
    );
    expect((await readDocumentation(teamId)).items).toHaveLength(2);
  });
  it("rejects expected live identity/epoch mismatches and isolates other teams (V25,V31)", async () => {
    const d = await doc();
    await publish(d);
    await expect(
      readDocumentation(teamId, { publicationId: "pub_old" }),
    ).rejects.toThrow();
    await expect(readDocumentation(teamId, { policyEpoch: 1 })).rejects.toThrow();
    const other = await seedTeam(db);
    expect((await readDocumentation(other.team.id)).items).toEqual([]);
  });
  it("persists destination acknowledgments across partial delivery failure (V31)", async () => {
    const d = await doc();
    expect(await publish(d)).toMatchObject({ status: "active" });
    const [e] = await db.query.documentationDeliveryOutbox.findMany({
      where: eq(outbox.teamId, teamId),
    });
    // Isolate this event from other tests' undelivered events.
    await db.update(outbox).set({ completedAt: new Date() });
    await db
      .update(outbox)
      .set({ completedAt: null, destinations: ["one", "two"] })
      .where(eq(outbox.eventId, e.eventId));
    const calls: string[] = [];
    await deliverDocumentationEvent(async (destination) => {
      calls.push(destination);
      if (destination === "two") throw Error("offline");
    });
    expect(
      (
        await db.query.documentationDeliveryOutbox.findFirst({
          where: eq(outbox.eventId, e.eventId),
        })
      )?.acknowledgments,
    ).toEqual(["one"]);
    await db
      .update(outbox)
      .set({ nextAttemptAt: new Date(0) })
      .where(eq(outbox.eventId, e.eventId));
    await deliverDocumentationEvent(async (destination) => {
      calls.push(destination);
    });
    expect(calls).toEqual(["one", "two", "two"]);
  });
  it("retains active references while collecting expired publications/revisions (V38)", async () => {
    const d = await doc();
    const first = await publish(d);
    const edit = (await saveDocumentation(teamId, d.documentId, {
      expectedDraftVersion: 1,
      title: "Replacement",
    }))!;
    await publish(edit);
    const future = new Date(Date.now() + 31 * 86400000);
    await cleanupDocumentation(future, 1000);
    expect(
      await db.query.documentationPublications.findFirst({
        where: eq(publications.publicationId, first.publicationId),
      }),
    ).toBeUndefined();
    expect((await readDocumentation(teamId)).items[0].title).toBe("Replacement");
    expect(
      (
        await db.query.documentationRevisions.findMany({
          where: eq(revisions.teamId, teamId),
        })
      ).length,
    ).toBe(1);
  });
  it("requires a fresh owner session and fences pending preparation during exact purge (V38)", async () => {
    const d = await doc();
    await publish(d);
    const pending = await queue([select(d)]);
    const lease = (await claimPublication(teamId, pending.publicationId))!;
    const plan = await preflightPurge(teamId, [d.documentId], ownerId);
    const input = {
      planId: plan.purgeId,
      planHash: plan.planHash,
      acknowledgment: "irreversible-deletion" as const,
      idempotencyKey: "purge",
    };
    await expect(
      commitPurge(teamId, input, {
        accountId: ownerId,
        isOwner: true,
        authKind: "oauth",
      }),
    ).rejects.toThrow();
    await expect(
      commitPurge(teamId, input, {
        accountId: ownerId,
        isOwner: true,
        authKind: "session",
        sessionAuthenticatedAt: new Date(0),
      }),
    ).rejects.toThrow();
    await commitPurge(teamId, input, {
      accountId: ownerId,
      isOwner: true,
      authKind: "session",
      sessionAuthenticatedAt: new Date(),
    });
    expect((await readDocumentation(teamId)).items).toEqual([]);
    expect(
      await db.query.documentationRevisions.findMany({
        where: eq(revisions.teamId, teamId),
      }),
    ).toEqual([]);
    expect(await preparePublication(lease)).toBeUndefined();
    expect(
      (
        await db.query.documentationPublications.findFirst({
          where: eq(publications.publicationId, pending.publicationId),
        })
      )?.status,
    ).toBe("superseded");
  });
  it("retained revisions protect media from deletion (V39)", async () => {
    const [asset] = await db
      .insert(media)
      .values({
        teamId,
        mediaLitId: "ml_" + teamId,
        url: "https://cdn.test.invalid/retained.png",
      })
      .returning();
    const d = (await saveDocumentation(teamId, null, {
      title: "Retained",
      featuredImage: { url: asset.url },
    }))!;
    await publish(d);
    const edit = (await saveDocumentation(teamId, d.documentId, {
      expectedDraftVersion: 1,
      featuredImage: null,
    }))!;
    await publish(edit);
    await expect(deleteMediaRecord(teamId, asset.mediaId)).rejects.toMatchObject({
      code: "MEDIA_IN_USE",
    });
  });
  it("accepts only evidence from the current active documentation publication", async () => {
    const d = await doc();
    await publish(d);
    const live = await readDocumentation(teamId);
    const evidence = [
      {
        documentId: d.documentId,
        kind: "doc",
        revisionId: live.items[0].revisionId,
        publicationId: live.publicationId,
        policyEpoch: live.policyEpoch,
      },
    ];
    expect(await documentationEvidenceAllowed(teamId, evidence)).toBe(true);
    expect(
      await documentationEvidenceAllowed(teamId, [
        { ...evidence[0], publicationId: "pub_wrong" },
      ]),
    ).toBe(false);
    expect(
      await documentationEvidenceAllowed(teamId, [
        { documentId: d.documentId, kind: "doc" },
      ]),
    ).toBe(false);
  });
  it("fences restoration and prevents a purged route from being recreated (V38)", async () => {
    const d = await doc();
    await publish(d);
    const plan = await preflightPurge(teamId, [d.documentId], ownerId);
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
    const copy = await doc("Recreated", "first");
    await expect(queue([select(copy)])).rejects.toThrow();
    expect((await readDocumentation(teamId)).items).toEqual([]);
    process.env.DOCS_RESTORE_PENDING = "true";
    try {
      await expect(readDocumentation(teamId)).rejects.toThrow();
      await expect(queue([])).rejects.toThrow();
    } finally {
      delete process.env.DOCS_RESTORE_PENDING;
    }
  });
  it("keeps other tenants claimable while one team has an active lease", async () => {
    await db
      .update(publications)
      .set({ status: "superseded", leaseToken: null, leaseExpiresAt: null })
      .where(inArray(publications.status, ["queued", "preparing", "prepared"]));
    const a = await doc();
    const aJob = await queue([select(a)]);
    await claimPublication(teamId, aJob.publicationId);
    await queue([select(a)]);
    const other = await seedTeam(db);
    const otherDoc = (await saveDocumentation(other.team.id, null, {
      title: "Other",
    }))!;
    const s = await getDocsSettings(other.team.id);
    const b = await queuePublication(other.team.id, {
      selected: [select(otherDoc)],
      removals: [],
      expectedPublicationId: null,
      expectedDocsDraftVersion: s.draftVersion,
      idempotencyKey: "other",
    });
    expect((await claimPublication())?.publicationId).toBe(b.publicationId);
  });

  describe("work per page", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });
    const image = "Text\n\n![Alt](https://example.com/image.png)";
    /** Publishes `count` pages, then edits the first one and queues it. */
    async function queueEdit(count: number, markdown = "Body") {
      const pages: any[] = [];
      for (let i = 0; i < count; i++)
        pages.push(await doc(`Page ${i}`, `page-${i}`, markdown));
      const first = await queue(pages.map(select));
      expect(await processPublication(teamId, first.publicationId)).toMatchObject({
        status: "active",
      });
      const edit = (await saveDocumentation(teamId, pages[0].documentId, {
        expectedDraftVersion: pages[0].draftVersion,
        markdown: `Edited\n\n${markdown}`,
      }))!;
      return { pages, first, edit };
    }
    /** Runs `step` before each page's image check while a publication prepares. */
    function onPage(step: (page: number) => Promise<unknown> | void) {
      let page = 0;
      vi.spyOn(db.query.media, "findMany").mockImplementation((async () => {
        await step(++page);
        return [];
      }) as any);
    }
    const stored = (publicationId: string) =>
      db.query.documentationPublications.findFirst({
        where: eq(publications.publicationId, publicationId),
      });

    it("runs the same statements however many pages an edit keeps", async () => {
      async function statements(count: number) {
        teamId = (await seedTeam(db)).team.id;
        const { edit } = await queueEdit(count);
        const log = vi.spyOn(NoopLogger.prototype, "logQuery");
        const phase = async <T>(run: () => Promise<T>) => {
          log.mockClear();
          const result = await run();
          const all = log.mock.calls.map((call: any[]) => call[0] as string);
          // Activation still writes each page's own row.
          const own = all.filter((q) => q.startsWith('update "documents" set "slug"'));
          return { result, own: own.length, shared: all.length - own.length };
        };
        const queued = await phase(() => queue([select(edit)]));
        const claimed = (await claimPublication(teamId, queued.result.publicationId))!;
        const prepared = await phase(() => preparePublication(claimed));
        const activated = await phase(() =>
          activatePublication(teamId, claimed.publicationId, claimed.leaseToken!),
        );
        expect(activated.result).toMatchObject({ status: "active" });
        expect(activated.own).toBe(count);
        log.mockRestore();
        return [queued.shared, prepared.shared, activated.shared];
      }
      const few = await statements(2);
      expect(few.every((n) => n > 0)).toBe(true);
      expect(await statements(9)).toEqual(few);
    });

    it("carries kept pages over with their revisions and drops removed ones", async () => {
      const { pages, first, edit } = await queueEdit(4);
      const members = async (publicationId: string) =>
        new Map(
          (
            await db.query.documentationMemberships.findMany({
              where: eq(documentationMemberships.publicationId, publicationId),
            })
          ).map((m) => [m.documentId, m]),
        );
      const before = await members(first.publicationId);
      const job = await queue([select(edit)], [pages[1].documentId]);
      const after = await members(job.publicationId);
      expect([...after.keys()].sort()).toEqual(
        [pages[0], pages[2], pages[3]].map((p) => p.documentId).sort(),
      );
      for (const kept of [pages[2], pages[3]])
        expect(after.get(kept.documentId)).toEqual({
          ...before.get(kept.documentId),
          publicationId: job.publicationId,
        });
      expect(after.get(edit.documentId)!.route).toBe("page-0");
      expect(after.get(edit.documentId)!.revisionId).not.toBe(
        before.get(edit.documentId)!.revisionId,
      );
    });

    it("renews the lease on the first page, after 30 seconds, and when prepared", async () => {
      const { edit } = await queueEdit(5, image);
      const job = await queue([select(edit)]);
      const claimed = (await claimPublication(teamId, job.publicationId))!;
      const start = Date.now();
      vi.useFakeTimers({ toFake: ["Date"], now: start });
      // Pages start at 0, 16, 32, 48 and 64 seconds.
      const leases: number[] = [];
      onPage(async (page) => {
        const lease = (await stored(job.publicationId))!.leaseExpiresAt!;
        leases.push((lease.getTime() - start) / 1000);
        vi.setSystemTime(start + page * 16_000);
      });
      const prepared = await preparePublication(claimed);
      expect(leases).toEqual([120, 120, 152, 152, 184]);
      expect(prepared).toMatchObject({
        status: "prepared",
        leaseToken: claimed.leaseToken,
        leaseExpiresAt: new Date(start + 200_000),
      });
    });

    it("never activates when a purge lands while pages are prepared", async () => {
      const { pages, edit } = await queueEdit(3, image);
      const job = await queue([select(edit)]);
      onPage(async (page) => {
        if (page !== 2) return;
        const plan = await preflightPurge(teamId, [pages[2].documentId], ownerId);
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
      });
      expect(await processPublication(teamId, job.publicationId)).toBeUndefined();
      expect(await stored(job.publicationId)).toMatchObject({
        status: "superseded",
        activatedAt: null,
        leaseToken: null,
      });
      expect((await getDocsSettings(teamId)).activePublicationId).not.toBe(
        job.publicationId,
      );
    });

    it.each([
      ["another worker takes the lease", { leaseToken: "other-worker" }],
      ["the lease expires", { leaseExpiresAt: new Date(0) }],
    ])("never activates when %s while pages are prepared", async (_, change) => {
      const { first, edit } = await queueEdit(3, image);
      const job = await queue([select(edit)]);
      onPage(async (page) => {
        if (page === 2)
          await db
            .update(publications)
            .set(change)
            .where(eq(publications.publicationId, job.publicationId));
      });
      expect(await processPublication(teamId, job.publicationId)).toBeUndefined();
      expect(await stored(job.publicationId)).toMatchObject({
        status: "preparing",
        activatedAt: null,
        ...change,
      });
      expect((await getDocsSettings(teamId)).activePublicationId).toBe(
        first.publicationId,
      );
    });

    it.each(["connected", "disconnected"] as const)(
      "blocks a page on the API reference path of a %s repository",
      async (status) => {
        await db.insert(documentationGitBindings).values({
          teamId,
          installationId: "7",
          repositoryId: crypto.randomUUID(),
          ownerId: "8",
          ownerLogin: "org",
          repositoryName: "docs",
          repositoryPrivate: true,
          branch: "main",
          directory: "docs",
          status,
          grantActorAccountId: ownerId,
          grantGithubUserId: "123",
          repositoryAdminVerified: true,
          capabilities: { read: true, proposals: false, directCommit: false },
          apiSpecPath: "openapi.json",
          apiMount: "api",
        });
        const page = await doc("Intro", "api/intro");
        expect(page.diagnostics.map((x: any) => x.code)).toContain("RESERVED_ROUTE");
        expect(await publish(page)).toMatchObject({
          status: "failed",
          diagnostics: [
            expect.objectContaining({
              code: "RESERVED_ROUTE",
              documentId: page.documentId,
            }),
          ],
        });
      },
    );

    it("publishes only the improvements whose draft went live unchanged", async () => {
      const page = await doc();
      const other = await doc("Second", "second");
      const improvement = async (values: any) =>
        (
          await db
            .insert(documentationImprovements)
            .values({
              teamId,
              groupKey: crypto.randomUUID(),
              reason: "negative_feedback",
              state: "draft_created",
              draftDocumentId: page.documentId,
              draftHash: page.draftHash,
              ...values,
            })
            .returning()
        )[0].itemId;
      const matching = await improvement({});
      const untouched = [
        await improvement({ draftHash: "different" }),
        await improvement({ state: "dismissed" }),
        await improvement({ draftDocumentId: other.documentId }),
        await improvement({ teamId: (await seedTeam(db)).team.id }),
      ];
      const active = await publish(page);
      const read = (itemId: string) =>
        db.query.documentationImprovements.findFirst({
          where: eq(documentationImprovements.itemId, itemId),
        });
      expect(await read(matching)).toMatchObject({
        state: "published",
        version: 2,
        publicationId: active.publicationId,
        revisionId: expect.any(String),
      });
      for (const itemId of untouched)
        expect(await read(itemId)).toMatchObject({ version: 1, publicationId: null });
    });
  });
});
