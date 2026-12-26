import {
  and,
  cosineDistance,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  docsLocaleSegment,
  publicContentPath,
  type ContentScope,
  type ContentScopeKind,
} from "@frontlit/api-contract";
import { db } from "../db/client";
import {
  documentationSettings,
  searchChunks,
  type SearchSourceKind,
} from "../db/schema";
import { readDocumentation } from "../documentation/publications";
import { teamIndexesKind } from "../documentation/index-policy";
import { getActiveRelease } from "../pages/releases";
import { getResolvedEmbeddingConfig } from "../ai/queries";
import {
  embeddingModelKey,
  getEmbeddings,
  usableEmbeddingConfig,
} from "../ai/embeddings";
import {
  chargeReservation,
  releaseReservation,
  reserveTokens,
} from "../inbox-ai/usage";
import { siteOriginForTeam } from "../utils/site-url";
import { logger } from "../services/log";
import {
  buildLexicalIndex,
  searchLexical,
  type LexicalHit,
  type LexicalIndex,
} from "./lexical";

export interface SearchResult {
  documentId: string;
  slug: string;
  title: string | null;
  heading: string | null;
  anchor: string | null;
  content: string;
  /** 0–1 relevance from rank fusion (1 = top of every list). */
  similarity: number;
  kind: SearchSourceKind;
  publicationId?: string | null;
  policyEpoch?: number;
  revisionId?: string;
  evidenceId?: string;
  url?: string;
  /** The part of `content` around the match (set by searchForVisitors). */
  snippet?: string;
  /** Words in the result that matched, for highlighting. */
  matches?: string[];
}

/** Reciprocal rank fusion constant; 60 is the usual default. */
const RRF_K = 60;
/** Cosine similarity below this isn't treated as a vector match. */
const VECTOR_FLOOR = 0.25;
const MAX_QUERY_TOKENS = 32;

/** What results are built from. Leaves out the embedding (about 12 KB a chunk)
 * and the tsvector: Postgres searches those, and `lexicalIndexes` keeps rows in
 * memory. */
const {
  embedding: _embedding,
  embeddingModel: _embeddingModel,
  searchText: _searchText,
  ...rowColumns
} = getTableColumns(searchChunks);
type Row = Omit<
  typeof searchChunks.$inferSelect,
  "embedding" | "embeddingModel" | "searchText"
>;
type LiveDocs = Awaited<ReturnType<typeof readDocumentation>>["items"];

/** OR of the query's words (prefix-matched when 3+ characters), so a
 * chunk matching most words ranks above one matching a few, and a chunk
 * missing one word still matches. */
export function toTsQuery(query: string): string | null {
  const tokens = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].slice(
    0,
    MAX_QUERY_TOKENS,
  );
  if (!tokens.length) return null;
  return tokens.map((token) => (token.length >= 3 ? `${token}:*` : token)).join(" | ");
}

/** Fuses ranked lists; items in several lists, or high in one, win. A
 * list's weight scales its votes. */
export function reciprocalRankFusion<T>(
  lists: T[][],
  key: (item: T) => string,
  weights: number[] = lists.map(() => 1),
) {
  const scores = new Map<string, { item: T; score: number }>();
  lists.forEach((list, l) => {
    list.forEach((item, index) => {
      const k = key(item);
      const entry = scores.get(k) ?? { item, score: 0 };
      entry.score += weights[l] / (RRF_K + index + 1);
      scores.set(k, entry);
    });
  });
  const best =
    lists.reduce((sum, list, l) => sum + (list.length ? weights[l] : 0), 0) /
    (RRF_K + 1);
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .map(({ item, score }) => ({ item, similarity: best ? score / best : 0 }));
}

/** What is live right now, narrowed to `contentScope` when given. Search only
 * returns chunks from these, so an index that lags behind a
 * publish/unpublish never leaks old content. */
async function liveScope(
  teamId: string,
  locale: string | null,
  contentScope: ContentScope | null,
) {
  const [live, settings, release] = await Promise.all([
    readDocumentation(teamId, undefined, { locale }),
    db.query.documentationSettings.findFirst({
      where: eq(documentationSettings.teamId, teamId),
    }),
    getActiveRelease(teamId),
  ]);
  const inScope = await docsInScope(teamId, locale, live.items, contentScope);
  const docRevisions = live.indexing.enabled
    ? inScope.filter((i) => i.meta?.indexable !== false).map((i) => i.revisionId)
    : [];
  const allows = (kind: ContentScopeKind) =>
    !contentScope || contentScope.kinds.includes(kind);
  const pages = allows("page")
    ? (release?.pages ?? []).filter(
        (page) => page.revision.content.robotsAllowed !== false,
      )
    : [];
  const articleKinds: SearchSourceKind[] = [];
  for (const kind of ["blog", "changelog"] as const)
    if (allows(kind) && (await teamIndexesKind(teamId, kind))) articleKinds.push(kind);

  const conditions: SQL[] = [];
  if (docRevisions.length)
    conditions.push(
      and(
        eq(searchChunks.kind, "doc"),
        inArray(searchChunks.revisionId, docRevisions),
      )!,
    );
  // A translated docs area searches only that language's pages (docs i18n D7).
  if (locale) return { live, conditions };
  if (
    allows("api-operation") &&
    settings?.activeApiSpecId &&
    settings.indexing?.enabled !== false
  )
    conditions.push(
      and(
        eq(searchChunks.kind, "api-operation"),
        eq(searchChunks.revisionId, settings.activeApiSpecId),
      )!,
    );
  if (pages.length)
    conditions.push(
      and(
        eq(searchChunks.kind, "page"),
        inArray(
          searchChunks.revisionId,
          pages.map((page) => page.revisionId),
        ),
        inArray(
          searchChunks.sourceId,
          pages.map((page) => page.slug),
        ),
      )!,
    );
  if (articleKinds.length)
    conditions.push(
      and(
        inArray(searchChunks.kind, articleKinds),
        sql`exists (select 1 from documents d where d.team_id = ${searchChunks.teamId} and d.document_id = ${searchChunks.sourceId} and d.published_at is not null and coalesce(d.meta->>'indexable', 'true') <> 'false')`,
      )!,
    );
  return { live, conditions };
}

/** The live docs pages a channel may answer from (support-channels.md §6.1).
 * A translated page belongs to its source page's section. */
async function docsInScope(
  teamId: string,
  locale: string | null,
  items: LiveDocs,
  contentScope: ContentScope | null,
): Promise<LiveDocs> {
  if (!contentScope) return items;
  const sources = locale ? (await readDocumentation(teamId)).items : items;
  const sectionOf = new Map(
    sources.map((item) => [item.documentId, item.meta?.sectionId ?? null]),
  );
  return items.filter((item) => {
    const sectionId = sectionOf.get(item.translationOf ?? item.documentId);
    // No live source page: its section is unknown, so leave it out.
    if (sectionId === undefined) return false;
    return sectionId === null
      ? contentScope.unsectionedDocs
      : contentScope.docSectionIds.includes(sectionId);
  });
}

async function keywordMatches(
  teamId: string,
  scope: SQL,
  query: string,
  limit: number,
) {
  const tsquery = toTsQuery(query);
  if (!tsquery) return [];
  const q = sql`to_tsquery('english', ${tsquery})`;
  return db
    .select(rowColumns)
    .from(searchChunks)
    .where(
      and(
        eq(searchChunks.teamId, teamId),
        scope,
        sql`${searchChunks.searchText} @@ ${q}`,
      ),
    )
    .orderBy(sql`ts_rank_cd(${searchChunks.searchText}, ${q}) desc`)
    .limit(limit);
}

async function vectorMatches(
  teamId: string,
  scope: SQL,
  query: string,
  limit: number,
): Promise<Row[]> {
  const config = usableEmbeddingConfig(await getResolvedEmbeddingConfig(teamId));
  if (!config) return [];
  const model = embeddingModelKey(config);
  const embedded = await db
    .select({ id: searchChunks.id })
    .from(searchChunks)
    .where(and(eq(searchChunks.teamId, teamId), eq(searchChunks.embeddingModel, model)))
    .limit(1);
  if (!embedded.length) return [];

  const estimate = Math.max(1, Math.ceil(query.length / 4));
  if (!(await reserveTokens(teamId, estimate))) return [];
  let used = estimate;
  let vector: number[];
  try {
    const result = await getEmbeddings([query.slice(0, 2000)], config, 10_000);
    vector = result.embeddings[0];
    used = result.usedTokens || estimate;
  } catch (error) {
    await releaseReservation(teamId, estimate);
    logger.warn(
      { teamId, error: error instanceof Error ? error.message : String(error) },
      "Query embedding failed; using keyword search only",
    );
    return [];
  }
  await chargeReservation(teamId, estimate, used);
  const distance = cosineDistance(searchChunks.embedding, vector);
  return db
    .select(rowColumns)
    .from(searchChunks)
    .where(
      and(
        eq(searchChunks.teamId, teamId),
        eq(searchChunks.embeddingModel, model),
        scope,
        sql`1 - (${distance}) > ${VECTOR_FLOOR}`,
      ),
    )
    .orderBy(distance)
    .limit(limit);
}

/** `liveScope` as one SQL condition, or null when nothing is live. */
async function scopeFor(
  teamId: string,
  locale: string | null,
  contentScope: ContentScope | null = null,
) {
  const { live, conditions } = await liveScope(teamId, locale, contentScope);
  if (!conditions.length) return null;
  const scope = sql`(${sql.join(
    conditions.map((condition) => sql`(${condition})`),
    sql` or `,
  )})`;
  return { live, scope };
}

/**
 * Retrieval for AI answers and agents: the chatbot, help desk AI, MCP and
 * the admin search that previews them. Postgres full-text search always,
 * plus vector search when the team has an embedding key, merged with
 * reciprocal rank fusion. Returns up to `limit` chunks, best first.
 */
export async function searchContent(
  teamId: string,
  query: string,
  limit = 6,
  options: {
    /** A docs translation locale; default-language content when omitted. */
    locale?: string | null;
    /** What a support channel may answer from; everything when omitted. */
    contentScope?: ContentScope | null;
  } = {},
): Promise<SearchResult[]> {
  const locale = options.locale ?? null;
  const scoped = query.trim()
    ? await scopeFor(teamId, locale, options.contentScope)
    : null;
  if (!scoped) return [];
  const pool = Math.max(limit, 30);
  const [keyword, vector] = await Promise.all([
    keywordMatches(teamId, scoped.scope, query, pool),
    vectorMatches(teamId, scoped.scope, query, pool),
  ]);
  const fused = reciprocalRankFusion([keyword, vector], (row) => row.id).slice(
    0,
    limit,
  );
  if (!fused.length) return [];

  const origin = await siteOriginForTeam(teamId);
  return fused.map(({ item: row, similarity }) =>
    toResult(row, similarity, { live: scoped.live, origin, locale }),
  );
}

/** Word matches outrank meaning matches: with this weight, every word
 * match in the pool ranks above a chunk only the vector search found. */
const WORD_WEIGHT = 2;

/**
 * Search for people typing into a site's search box, support form or chat
 * widget. Word search (./lexical: typo-tolerant, prefix-matched, ranked
 * like a docs search engine) always, plus vector search when the team has
 * an embedding key, merged with weighted reciprocal rank fusion. Returns
 * up to `limit` chunks, best first, each with a snippet around the match.
 */
export async function searchForVisitors(
  teamId: string,
  query: string,
  limit = 6,
  /** A docs translation locale; default-language content when omitted. */
  locale: string | null = null,
): Promise<SearchResult[]> {
  const scoped = query.trim() ? await scopeFor(teamId, locale) : null;
  if (!scoped) return [];
  const pool = Math.max(limit, 30);
  const [{ rows, index }, vector] = await Promise.all([
    lexicalIndexFor(teamId, locale, scoped.scope),
    vectorMatches(teamId, scoped.scope, query, pool),
  ]);
  const hits = searchLexical(index, query, pool);
  const hitById = new Map<string, LexicalHit>(
    hits.map((hit) => [rows[hit.index].id, hit]),
  );
  const fused = reciprocalRankFusion(
    [hits.map((hit) => rows[hit.index]), vector],
    (row) => row.id,
    [WORD_WEIGHT, 1],
  ).slice(0, limit);
  if (!fused.length) return [];

  const origin = await siteOriginForTeam(teamId);
  return fused.map(({ item: row, similarity }) => {
    const hit = hitById.get(row.id);
    return {
      ...toResult(row, similarity, { live: scoped.live, origin, locale }),
      snippet: hit?.snippet ?? row.content.replace(/\s+/g, " ").slice(0, 180),
      matches: hit?.matches ?? [],
    };
  });
}

function toResult(
  row: Row,
  similarity: number,
  {
    live,
    origin,
    locale,
  }: {
    live: Awaited<ReturnType<typeof liveScope>>["live"];
    origin: string;
    locale: string | null;
  },
): SearchResult {
  // Changelog entries are one page; link to the entry, not a heading.
  const anchor = row.kind === "changelog" ? null : row.anchor;
  const result: SearchResult = {
    documentId: row.sourceId,
    slug: row.slug,
    title: row.title,
    heading: row.heading,
    anchor,
    content: row.content,
    similarity,
    kind: row.kind,
    url: `${origin}${locale && row.kind === "doc" ? `/${docsLocaleSegment(locale)}` : ""}${publicContentPath(row.kind, row.slug, anchor)}`,
  };
  if (row.kind === "doc" && row.revisionId)
    Object.assign(result, {
      publicationId: live.publicationId,
      policyEpoch: live.policyEpoch,
      revisionId: row.revisionId,
      evidenceId: `${row.revisionId}:${row.position}`,
    });
  return result;
}

/** Built word indexes, by team and docs locale. Each is checked against
 * the live chunks on every search and rebuilt when they changed. */
const lexicalIndexes = new Map<
  string,
  { fingerprint: string; rows: Row[]; index: LexicalIndex }
>();
const MAX_LEXICAL_INDEXES = 200;

async function lexicalIndexFor(teamId: string, locale: string | null, scope: SQL) {
  const where = and(eq(searchChunks.teamId, teamId), scope);
  const [{ fingerprint }] = await db
    .select({
      fingerprint: sql<string>`coalesce(md5(string_agg(${searchChunks.id} || ':' || ${searchChunks.sourceHash}, ',' order by ${searchChunks.id})), '')`,
    })
    .from(searchChunks)
    .where(where);
  const key = `${teamId}:${locale ?? ""}`;
  const cached = lexicalIndexes.get(key);
  if (cached?.fingerprint === fingerprint) {
    // Most recently used last, so the oldest is evicted first.
    lexicalIndexes.delete(key);
    lexicalIndexes.set(key, cached);
    return cached;
  }
  const rows = await db.select(rowColumns).from(searchChunks).where(where);
  const built = { fingerprint, rows, index: buildLexicalIndex(rows) };
  lexicalIndexes.delete(key);
  lexicalIndexes.set(key, built);
  if (lexicalIndexes.size > MAX_LEXICAL_INDEXES)
    lexicalIndexes.delete(lexicalIndexes.keys().next().value!);
  return built;
}
