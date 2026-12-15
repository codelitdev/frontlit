/**
 * Word search over a team's published chunks, ranked the way docs
 * search engines (Algolia DocSearch, Typesense, Orama) rank: by how many
 * query words a chunk matches, then by typos, then by an exact phrase
 * match, then by where the words sit (title > heading > body > context),
 * then by how often they occur.
 *
 * A query word matches the same word, its other forms ("rotating" finds
 * "rotate", ranked like a one-letter typo), and a longer word it starts
 * when it is the last word. Only when none of those exist does it match
 * words within a typo or two.
 *
 * The index is a plain in-memory map from word to chunks; it is small (one
 * team's published content) and rebuilt whenever that content changes.
 */

export interface LexicalRecord {
  title: string | null;
  heading: string | null;
  content: string;
  /** Where the chunk sits (section, page summary); matched at low weight. */
  context?: string | null;
  /** Order within its source; earlier chunks win ties. */
  position: number;
}

export interface LexicalHit {
  index: number;
  /** Indexed words the query matched, for highlighting. */
  matches: string[];
  snippet: string;
}

/** Title, heading, body, context: a match in an earlier field ranks higher. */
const FIELD_WEIGHT = [3, 2, 1, 0.5] as const;
const MAX_QUERY_WORDS = 10;
const SNIPPET_CHARS = 180;

// Question words and glue that would otherwise match every chunk
// ("how do I delete a file" searches "delete file").
const STOP_WORDS = new Set(
  (
    "a an and are as at be but by can do does for from how i if in into is it its " +
    "me my of on or our so than that the their them then there these this to was " +
    "we what when where which who why will with you your"
  ).split(" "),
);

/** Lowercase, no accents. */
function plainWord(word: string): string {
  return word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

/** {@link plainWord} plus a light plural fold ("files" → "file"). */
export function normalizeWord(word: string): string {
  const plain = plainWord(word);
  if (/\d/.test(plain) || plain.length <= 3) return plain;
  if (plain.endsWith("ies") && plain.length > 4) return `${plain.slice(0, -3)}y`;
  if (plain.endsWith("s") && !plain.endsWith("ss") && !plain.endsWith("us"))
    return plain.slice(0, -1);
  return plain;
}

/** A word's stem, so forms of it find each other: "configure",
 * "configuring", "configured" and "configuration" all give "configur". A
 * light suffix strip, not a full stemmer: it only has to make forms of one
 * word agree. */
export function stem(word: string): string {
  if (/\d/.test(word) || word.length <= 4) return word;
  for (const suffix of [
    "ations",
    "ation",
    "ings",
    "ing",
    "ers",
    "er",
    "ed",
    "ly",
    "es",
    "e",
  ])
    if (word.endsWith(suffix) && word.length - suffix.length >= 3)
      return word.slice(0, -suffix.length);
  return word;
}

/** Words of `text` with their positions. camelCase identifiers also give
 * their parts, so "useMediaLitUpload" is found by "upload". */
function words(text: string, camelParts = true) {
  const out: { word: string; start: number; end: number }[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const raw = match[0];
    const start = match.index ?? 0;
    out.push({ word: normalizeWord(raw), start, end: start + raw.length });
    const parts = raw.split(/(?<=\p{Ll})(?=\p{Lu})/u);
    if (camelParts && parts.length > 1)
      for (const part of parts)
        if (part.length > 1)
          out.push({ word: normalizeWord(part), start, end: start + raw.length });
  }
  return out;
}

/** The query's words: folded for whole-word matches, and as typed for
 * prefix matches ("cros" is a prefix of "crossorigin", its fold "cro" is
 * also one of "cropped"). Stop words are dropped unless that leaves none. */
export function queryWords(query: string): { word: string; typed: string }[] {
  const seen = new Set<string>();
  const all = [...query.matchAll(/[\p{L}\p{N}]+/gu)]
    .map((match) => ({ word: normalizeWord(match[0]), typed: plainWord(match[0]) }))
    .filter(({ word }) => (seen.has(word) ? false : (seen.add(word), true)));
  const kept = all.filter(({ word }) => !STOP_WORDS.has(word));
  return (kept.length ? kept : all).slice(0, MAX_QUERY_WORDS);
}

/** Typos allowed in a query word, by its length (Algolia's defaults). */
function typoBudget(word: string) {
  if (/\d/.test(word) || word.length < 4) return 0;
  return word.length < 8 ? 1 : 2;
}

/** Optimal string alignment distance (a swap of two letters is one typo),
 * or `max + 1` once it is known to exceed `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prevPrev: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        value = Math.min(value, prevPrev[j - 2] + 1);
      row.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > max) return max + 1;
    prevPrev = prev;
    prev = row;
  }
  return prev[b.length];
}

type Posting = { field: number; count: number };

export interface LexicalIndex {
  records: LexicalRecord[];
  /** word → record index → best field and occurrences. */
  postings: Map<string, Map<number, Posting>>;
  /** stem → indexed words with that stem. */
  forms: Map<string, string[]>;
}

export function buildLexicalIndex(records: LexicalRecord[]): LexicalIndex {
  const postings = new Map<string, Map<number, Posting>>();
  records.forEach((record, index) => {
    [record.title, record.heading, record.content, record.context].forEach(
      (text, field) => {
        for (const { word } of words(text ?? "")) {
          let byRecord = postings.get(word);
          if (!byRecord) postings.set(word, (byRecord = new Map()));
          const posting = byRecord.get(index);
          if (!posting) byRecord.set(index, { field, count: 1 });
          else {
            posting.field = Math.min(posting.field, field);
            posting.count++;
          }
        }
      },
    );
  });
  const forms = new Map<string, string[]>();
  for (const word of postings.keys()) {
    const key = stem(word);
    forms.set(key, [...(forms.get(key) ?? []), word]);
  }
  return { records, postings, forms };
}

/** Indexed words a query word stands for, with their typo counts. The
 * last word is a prefix (the visitor may still be typing it). Other forms
 * of the word count as one typo, so the form typed ranks first. Typo
 * matches are tried only when none of those exist, so a correctly spelled
 * word never pulls in look-alikes. */
function expand(
  index: LexicalIndex,
  { word, typed }: { word: string; typed: string },
  isLast: boolean,
) {
  const exact: { term: string; typos: number; prefix: boolean }[] = [];
  const forms = new Set(index.forms.get(stem(word)));
  for (const term of index.postings.keys()) {
    if (term === word) exact.push({ term, typos: 0, prefix: false });
    else if (isLast && term.startsWith(typed))
      exact.push({ term, typos: 0, prefix: true });
    else if (forms.has(term)) exact.push({ term, typos: 1, prefix: false });
  }
  if (exact.length) return exact;

  const budget = typoBudget(word);
  if (!budget) return [];
  const fuzzy: { term: string; typos: number; prefix: boolean }[] = [];
  for (const term of index.postings.keys()) {
    if (/\d/.test(term)) continue;
    const whole = editDistance(word, term, budget);
    if (whole <= budget) {
      fuzzy.push({ term, typos: whole, prefix: false });
      continue;
    }
    if (isLast && term.length > typed.length) {
      const partial = editDistance(typed, term.slice(0, typed.length), budget);
      if (partial <= budget) fuzzy.push({ term, typos: partial, prefix: true });
    }
  }
  return fuzzy;
}

function phraseIn(text: string | null, phrase: string) {
  return !!text && text.toLowerCase().includes(phrase);
}

/** A window of `content` around the first matched word. */
function snippetFor(content: string, matched: Set<string>) {
  const text = content.replace(/\s+/g, " ").trim();
  const first = words(text).find((w) => matched.has(w.word));
  if (!first || first.start < SNIPPET_CHARS / 3)
    return text.length > SNIPPET_CHARS
      ? `${text.slice(0, SNIPPET_CHARS).replace(/\s+\S*$/, "")}…`
      : text;
  let start = text.lastIndexOf(" ", first.start - 40) + 1;
  if (start <= 0) start = 0;
  const window = text.slice(start, start + SNIPPET_CHARS);
  const end = start + SNIPPET_CHARS < text.length;
  return `${start > 0 ? "…" : ""}${end ? window.replace(/\s+\S*$/, "") : window}${end ? "…" : ""}`;
}

/** Surface forms of the matched words in a record, for highlighting. */
function surfaceForms(record: LexicalRecord, matched: Set<string>) {
  const forms = new Set<string>();
  for (const text of [record.title, record.heading, record.content])
    for (const w of words(text ?? ""))
      if (matched.has(w.word)) forms.add(text!.slice(w.start, w.end).toLowerCase());
  return [...forms];
}

export function searchLexical(
  index: LexicalIndex,
  query: string,
  limit: number,
): LexicalHit[] {
  const terms = queryWords(query);
  if (!terms.length) return [];

  type Score = {
    words: number;
    typos: number;
    exact: number;
    attribute: number;
    frequency: number;
    matched: Set<string>;
  };
  const scores = new Map<number, Score>();
  terms.forEach((term, i) => {
    // Best match of this query word in each record.
    const best = new Map<
      number,
      { typos: number; prefix: boolean; field: number; count: number; term: string }
    >();
    for (const candidate of expand(index, term, i === terms.length - 1)) {
      for (const [record, posting] of index.postings.get(candidate.term)!) {
        const current = best.get(record);
        const better =
          !current ||
          candidate.typos < current.typos ||
          (candidate.typos === current.typos && posting.field < current.field) ||
          (candidate.typos === current.typos &&
            posting.field === current.field &&
            !candidate.prefix &&
            current.prefix);
        const count = (current?.count ?? 0) + posting.count;
        if (better)
          best.set(record, {
            ...candidate,
            field: posting.field,
            count,
            term: candidate.term,
          });
        else current!.count = count;
      }
    }
    for (const [record, match] of best) {
      const score = scores.get(record) ?? {
        words: 0,
        typos: 0,
        exact: 0,
        attribute: 0,
        frequency: 0,
        matched: new Set<string>(),
      };
      score.words++;
      score.typos += match.typos;
      if (!match.prefix && !match.typos) score.exact++;
      score.attribute += FIELD_WEIGHT[match.field];
      score.frequency += Math.log1p(match.count);
      score.matched.add(match.term);
      scores.set(record, score);
    }
  });

  const phrase =
    terms.length > 1 ? query.trim().toLowerCase().replace(/\s+/g, " ") : null;
  const phraseScore = (i: number) => {
    if (!phrase) return 0;
    const r = index.records[i];
    return phraseIn(r.title, phrase) || phraseIn(r.heading, phrase)
      ? 2
      : phraseIn(r.content, phrase)
        ? 1
        : 0;
  };

  // Like Algolia's optional words: a chunk must match every query word,
  // or all but one in a longer query, when any chunk does.
  const most = Math.max(0, ...[...scores.values()].map((score) => score.words));
  const needed = most - (terms.length >= 3 ? 1 : 0);
  return [...scores.entries()]
    .filter(([, score]) => score.words >= needed)
    .map(([i, score]) => ({ i, score, phrase: phraseScore(i) }))
    .sort(
      (a, b) =>
        b.score.words - a.score.words ||
        a.score.typos - b.score.typos ||
        b.phrase - a.phrase ||
        b.score.attribute - a.score.attribute ||
        b.score.exact - a.score.exact ||
        b.score.frequency - a.score.frequency ||
        index.records[a.i].position - index.records[b.i].position,
    )
    .slice(0, limit)
    .map(({ i, score }) => ({
      index: i,
      matches: surfaceForms(index.records[i], score.matched),
      snippet: snippetFor(index.records[i].content, score.matched),
    }));
}
