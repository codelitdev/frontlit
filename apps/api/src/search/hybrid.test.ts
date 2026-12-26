import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));
vi.mock("../ai/queries", () => ({
  getResolvedEmbeddingConfig: vi.fn(async () => ({
    provider: "openai",
    apiKey: "sk-test",
    deployment: null,
    endpoint: null,
  })),
}));
// A toy embedding space: "refund" and "money back" mean the same thing.
vi.mock("../ai/embeddings", async () => {
  const actual =
    await vi.importActual<typeof import("../ai/embeddings")>("../ai/embeddings");
  const embed = (text: string) => {
    const vector = new Array(1536).fill(0);
    const lower = text.toLowerCase();
    if (/refund|money back/.test(lower)) vector[0] = 1;
    else vector[1] = 1;
    return vector;
  };
  return {
    ...actual,
    getEmbeddings: vi.fn(async (texts: string[]) => ({
      embeddings: texts.map(embed),
      usedTokens: texts.length,
    })),
  };
});

import { and, eq, isNotNull } from "drizzle-orm";
import { db as testDb } from "../db/client";
import {
  aiUsageDaily,
  documentationApiOperations,
  documentationApiSpecs,
  documentationSettings,
  searchChunks,
} from "../db/schema";
import { createDocument, publishDocument, updateDocument } from "../documents/queries";
import { getResolvedEmbeddingConfig } from "../ai/queries";
import { getEmbeddings } from "../ai/embeddings";
import { embedSearchChunks, syncSearchChunks } from "./indexer";
import { searchContent, searchForVisitors } from "./search";

const db = testDb as unknown as TestDb;

async function publishDoc(teamId: string, title: string, text: string) {
  const created = await createDocument("doc", { teamId, title });
  await updateDocument("doc", teamId, created.documentId, {
    expectedDraftVersion: 1,
    content: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    } as any,
  });
  await publishDocument("doc", teamId, created.documentId, 2);
  return created.documentId;
}

describe("hybrid search", () => {
  let teamId: string;
  beforeEach(async () => {
    teamId = (await seedTeam(db)).team.id;
  });

  it("finds a paraphrase that shares no words with the content", async () => {
    const refunds = await publishDoc(
      teamId,
      "Refunds",
      "Refund requests are approved in 30 days.",
    );
    await publishDoc(teamId, "Install", "Run the installer on macOS or Linux.");
    await syncSearchChunks(teamId);
    expect(await embedSearchChunks(teamId)).toBe(false);

    const rows = await (db as any)
      .select()
      .from(searchChunks)
      .where(and(eq(searchChunks.teamId, teamId), isNotNull(searchChunks.embedding)));
    expect(rows).toHaveLength(2);
    expect(rows[0].embeddingModel).toBe("openai:text-embedding-3-small");

    const [hit] = await searchContent(teamId, "get my money back");
    expect(hit?.documentId).toBe(refunds);
  });

  it("clears vectors when the team removes its embedding key", async () => {
    await publishDoc(teamId, "Refunds", "Refund requests are approved in 30 days.");
    await syncSearchChunks(teamId);
    await embedSearchChunks(teamId);
    vi.mocked(getResolvedEmbeddingConfig).mockResolvedValueOnce(null);
    await embedSearchChunks(teamId);
    const rows = await (db as any)
      .select()
      .from(searchChunks)
      .where(and(eq(searchChunks.teamId, teamId), isNotNull(searchChunks.embedding)));
    expect(rows).toEqual([]);
  });
});

describe("a slow embedding provider", () => {
  let teamId: string;
  let refunds: string;
  beforeEach(async () => {
    teamId = (await seedTeam(db)).team.id;
    refunds = await publishDoc(teamId, "Refunds", "Approved in 30 days.");
    await syncSearchChunks(teamId);
    await embedSearchChunks(teamId);
    vi.mocked(getEmbeddings).mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const hang = (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    });
  const fail = async () =>
    Response.json({ error: { message: "Try again" } }, { status: 500 });

  it.each([
    ["never answers", hang],
    ["fails and has to be tried again", fail],
  ])("gives visitors the word matches in 1.5 s when it %s", async (_name, provider) => {
    const fetch = vi.fn(provider);
    vi.stubGlobal("fetch", fetch);
    const actual =
      await vi.importActual<typeof import("../ai/embeddings")>("../ai/embeddings");
    vi.mocked(getEmbeddings).mockImplementationOnce(actual.getEmbeddings);

    const startedAt = Date.now();
    const [hit] = await searchForVisitors(teamId, "refunds");
    const took = Date.now() - startedAt;

    expect(hit?.documentId).toBe(refunds);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(took).toBeGreaterThan(1_400);
    expect(took).toBeLessThan(5_000);
    const [usage] = await db
      .select()
      .from(aiUsageDaily)
      .where(eq(aiUsageDaily.teamId, teamId));
    expect(usage).toMatchObject({ reservedTokens: 0 });
  });

  it("still gives AI retrieval 10 seconds", async () => {
    await searchContent(teamId, "refunds");
    expect(vi.mocked(getEmbeddings).mock.calls[0]?.[2]).toBe(10_000);
  });
});

describe("reusing embeddings", () => {
  const chunk = (content: string) => ({ heading: null, anchor: null, content });
  const operation = {
    title: "List contacts",
    group: "Contacts",
    chunks: [chunk("Returns every contact."), chunk("Filter by tag.")],
  };

  /** Replaces the team's API reference like a Git sync does: with a new specId. */
  async function activate(teamId: string, change: Partial<typeof operation> = {}) {
    await db
      .delete(documentationApiSpecs)
      .where(eq(documentationApiSpecs.teamId, teamId));
    const [spec] = await db
      .insert(documentationApiSpecs)
      .values({
        teamId,
        status: "active",
        commitSha: "0".repeat(40),
        sourcePath: "openapi.json",
        mount: "api",
      })
      .returning();
    const specId = spec!.specId;
    await db.insert(documentationApiOperations).values({
      specId,
      teamId,
      route: "api/list-contacts",
      order: 0,
      method: "get",
      path: "/contacts",
      slice: "{}",
      ...operation,
      ...change,
    });
    await db
      .insert(documentationSettings)
      .values({ teamId, activeApiSpecId: specId })
      .onConflictDoUpdate({
        target: documentationSettings.teamId,
        set: { activeApiSpecId: specId },
      });
    return specId;
  }

  /** Indexes and returns the texts sent to the embedding model. */
  async function index(teamId: string) {
    vi.mocked(getEmbeddings).mockClear();
    await syncSearchChunks(teamId);
    await embedSearchChunks(teamId);
    return vi.mocked(getEmbeddings).mock.calls.flatMap(([texts]) => texts);
  }

  const stored = (teamId: string) =>
    db
      .select()
      .from(searchChunks)
      .where(eq(searchChunks.teamId, teamId))
      .orderBy(searchChunks.position);

  let teamId: string;
  beforeEach(async () => {
    teamId = (await seedTeam(db)).team.id;
    await activate(teamId);
    expect(await index(teamId)).toHaveLength(2);
  });

  it("embeds nothing when only the spec id changed", async () => {
    const before = await stored(teamId);
    const specId = await activate(teamId);
    expect(await index(teamId)).toEqual([]);
    const after = await stored(teamId);
    expect(after.map((row) => row.revisionId)).toEqual([specId, specId]);
    expect(after.map((row) => row.embedding)).toEqual(
      before.map((row) => row.embedding),
    );
    expect(after.every((row) => row.embedding && row.embeddingModel)).toBe(true);
  });

  it("embeds only the chunk that changed", async () => {
    await activate(teamId, {
      chunks: [chunk("Filter by segment."), operation.chunks[0]!],
    });
    const sent = await index(teamId);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Filter by segment.");
  });

  it("embeds every chunk again when the context changed", async () => {
    await activate(teamId, { group: "People" });
    expect(await index(teamId)).toHaveLength(2);
  });

  it("embeds every chunk of a renamed doc again", async () => {
    const documentId = await publishDoc(teamId, "Refunds", "Approved in 30 days.");
    expect(await index(teamId)).toHaveLength(1);
    await updateDocument("doc", teamId, documentId, {
      expectedDraftVersion: 2,
      title: "Returns",
    });
    await publishDocument("doc", teamId, documentId, 3);
    const sent = await index(teamId);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Returns");
  });

  it("embeds every chunk again when the model changed", async () => {
    await activate(teamId);
    vi.mocked(getResolvedEmbeddingConfig).mockResolvedValueOnce({
      provider: "azure",
      apiKey: "key",
      deployment: "other-model",
      endpoint: "https://example.com",
    } as any);
    expect(await index(teamId)).toHaveLength(2);
    for (const row of await stored(teamId))
      expect(row.embeddingModel).toBe("azure:https://example.com:other-model");
  });

  it("never reuses another team's vectors", async () => {
    const other = (await seedTeam(db)).team.id;
    await activate(other);
    expect(await index(other)).toHaveLength(2);
  });
});
