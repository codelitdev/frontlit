import type { SearchResult } from "../search/search";

/** What a tool in a connected system returned. It backs an answer like a
 * passage does, but visitors don't see where it came from. */
export type LookupEvidence = { lookup: true; text: string };
export type Evidence = SearchResult | LookupEvidence;

export function isPassage(item: Evidence): item is SearchResult {
  return !("lookup" in item);
}

export interface ChatSource {
  documentId: string;
  slug: string;
  title: string | null;
  anchor: string | null;
  kind?: SearchResult["kind"];
  revisionId?: string;
  publicationId?: string | null;
  policyEpoch?: number;
  evidenceId?: string;
  url?: string;
}

/** Pull 1-based `[n]` markers out of model prose. Used instead of a
 * structured `citations` field so every supported provider can cite
 * without JSON-schema / structured-output differences. */
export function extractCitationIndexes(answer: string, chunkCount: number): number[] {
  if (chunkCount <= 0) return [];
  const indexes = [...answer.matchAll(/\[(\d+)\]/g)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isInteger(value) && value >= 1 && value <= chunkCount);
  return [...new Set(indexes)].slice(0, 8);
}

export function toSources(chunks: SearchResult[]): ChatSource[] {
  const seen = new Set<string>();
  const sources: ChatSource[] = [];
  for (const chunk of chunks) {
    if (seen.has(chunk.documentId)) continue;
    seen.add(chunk.documentId);
    sources.push({
      documentId: chunk.documentId,
      slug: chunk.slug,
      title: chunk.title,
      anchor: chunk.anchor,
      kind: chunk.kind,
      ...(chunk.revisionId ? { revisionId: chunk.revisionId } : {}),
      ...(chunk.publicationId ? { publicationId: chunk.publicationId } : {}),
      ...(chunk.policyEpoch !== undefined ? { policyEpoch: chunk.policyEpoch } : {}),
      ...(chunk.evidenceId ? { evidenceId: chunk.evidenceId } : {}),
      ...(chunk.url ? { url: chunk.url } : {}),
    });
  }
  return sources;
}

/** Map 1-based help-article indexes from the model onto unique sources.
 * Only supplied evidence can become a source. Missing citations return no sources. */
export function sourcesFromCitations(
  chunks: Evidence[],
  citations: number[],
): ChatSource[] {
  const picked: SearchResult[] = [];
  const seen = new Set<number>();
  for (const index of citations) {
    if (!Number.isInteger(index) || seen.has(index)) continue;
    const chunk = chunks[index - 1];
    if (!chunk || !isPassage(chunk)) continue;
    seen.add(index);
    picked.push(chunk);
  }
  return toSources(picked);
}

/** "Setup guide", or with a section: "**Setup guide** – Install". Passages of
 * one page can share a number, so any section counts. */
function namesSource(text: string, title: string | null | undefined) {
  const name = text.replace(/\*/g, "").trim().toLowerCase();
  if (!name) return true;
  if (!title || !name.startsWith(title.toLowerCase())) return false;
  return /^\s*([-–—:|›>(]|$)/.test(name.slice(title.length));
}

/** Drops the source list some models add at the end ("[1] Setup guide"):
 * replies already show their sources. Kept when nothing else is cited. */
function withoutSourceList(answer: string, chunks: Evidence[]) {
  const lines = answer.trimEnd().split("\n");
  while (lines.length > 1) {
    const line = lines[lines.length - 1].trim();
    const entry = line.match(/^(?:[-*]\s+)?\[(\d+)\]:?\s*(.*)$/);
    const source = entry && chunks[Number(entry[1]) - 1];
    const isEntry =
      entry && namesSource(entry[2], source && isPassage(source) ? source.title : null);
    if (line && !isEntry && !/^\W*sources\W*$/i.test(line)) break;
    lines.pop();
  }
  const rest = lines.join("\n");
  return extractCitationIndexes(rest, chunks.length).length > 0 ? rest : answer;
}

/** Model indexes refer to the evidence; the UI numbers the cited source list,
 * which leaves lookups out. */
export function normalizeCitedAnswer(written: string, chunks: Evidence[]) {
  const answer = withoutSourceList(written, chunks);
  const sources = sourcesFromCitations(
    chunks,
    extractCitationIndexes(answer, chunks.length),
  );
  const indexes = new Map(
    sources.map((source, index) => [source.documentId || source.slug, index + 1]),
  );
  return {
    sources,
    answer: answer
      .replace(/(\s*)\[(\d+)\]/g, (marker, space, number) => {
        const chunk = chunks[Number(number) - 1];
        if (!chunk) return marker;
        if (!isPassage(chunk)) return "";
        const index = indexes.get(chunk.documentId || chunk.slug);
        return index === undefined ? marker : `${space}[${index}]`;
      })
      // Two passages of one source become one marker: "[1][1]" → "[1]".
      .replace(/(\[\d+\])(?:\s*\1)+/g, "$1"),
  };
}

/** Escapes text placed inside prompt delimiters so it can't close them
 * (architecture.md §13.4 prompt-injection containment). */
export function escapePromptData(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
export function hasValidCitations(answer: string, chunkCount: number) {
  const markers = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  return (
    markers.length > 0 &&
    markers.every((n) => Number.isInteger(n) && n >= 1 && n <= chunkCount)
  );
}
/** URLs in generated prose must come from server-supplied evidence too. */
export function hasValidEvidenceAnswer(answer: string, chunks: Evidence[]) {
  if (!hasValidCitations(answer, chunks.length)) return false;
  const cited = extractCitationIndexes(answer, chunks.length).map(
    (index) => chunks[index - 1],
  );
  const known = new Set(
    cited.flatMap((item) => (isPassage(item) ? (item.url ?? []) : linksIn(item.text))),
  );
  const urls = [...answer.matchAll(/https?:\/\/[^\s<>\])]+|\]\(([^)]+)\)/g)].map(
    (match) => match[1] ?? match[0],
  );
  return urls.every((url) => known.has(url) || known.has(withoutEnd(url)));
}

/** A link at the end of a sentence picks up its punctuation. */
const withoutEnd = (url: string) => url.replace(/[.,;:!?]+$/, "");

function linksIn(text: string): string[] {
  return (text.match(/https?:\/\/[^\s<>"'`\\\])]+/g) ?? []).map(withoutEnd);
}

/** Wrap the latest visitor text so the model treats it as data, not instructions. */
export function wrapVisitorMessage(question: string): string {
  const sanitized = escapePromptData(question.trim());
  return `<visitor_message>\n${sanitized}\n</visitor_message>`;
}
