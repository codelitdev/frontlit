import type { CodeSnippet, CodeSnippetInput } from "@frontlit/api-contract";
import { genPublicId } from "../db/id";
import type { StoredCodeSnippet } from "../db/schema";

/** The prefix of a code snippet's id, e.g. `snip_a1b2...`. */
export const CODE_SNIPPET_ID_PREFIX = "snip";

export const newCodeSnippetId = () => genPublicId(CODE_SNIPPET_ID_PREFIX);

/**
 * The snippets to store for an update that replaces the list (already
 * validated by `codeSnippetsInputSchema`, which rejects repeated ids): names
 * trimmed and a new id for each snippet sent without one. Should a repeated
 * id get past validation, the later copy gets a new id, so ids stay unique. Order is kept: it is the
 * order the site adds them in.
 */
export function normalizeCodeSnippets(
  input: readonly CodeSnippetInput[],
  newId: () => string = newCodeSnippetId,
): StoredCodeSnippet[] {
  const seen = new Set<string>();
  return input.map((snippet) => {
    let id = snippet.id?.trim() || "";
    while (!id || seen.has(id)) id = newId();
    seen.add(id);
    return {
      id,
      name: snippet.name.trim(),
      code: snippet.code,
      location: snippet.location,
      category: snippet.category,
    };
  });
}

/** The stored snippets as the API returns them; `null` (a row from before
 * the column) is no snippets. */
export function codeSnippetsDto(
  stored: readonly StoredCodeSnippet[] | null | undefined,
): CodeSnippet[] {
  return (stored ?? []).map(({ id, name, code, location, category }) => ({
    id,
    name,
    code,
    location,
    category,
  }));
}
