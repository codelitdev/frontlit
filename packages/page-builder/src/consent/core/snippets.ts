import {
  type Category,
  type OptionalCategory,
  optionalCategories,
  sortCategories,
} from "./categories";
import { scanMarkup } from "./markup";

/** Where a snippet's code is added. */
export type SnippetLocation = "head" | "body";

/**
 * One piece of custom code a site owner added, such as an analytics tag or
 * a chat widget. Its untagged scripts, iframes, images and other loading
 * markup wait for its `category`; markup tagged `type="text/plain"
 * data-category="..."` waits for its own category instead. `necessary`
 * runs at once.
 */
export interface CodeSnippet {
  id: string;
  /** Shown to the owner and listed to visitors as a service, e.g. "Google Analytics". */
  name: string;
  code: string;
  location: SnippetLocation;
  category: Category;
}

export const SNIPPET_LOCATIONS: readonly SnippetLocation[] = ["head", "body"];

export const CODE_SNIPPET_LIMITS = {
  maxSnippets: 30,
  maxNameLength: 100,
  maxCodeLength: 16_384,
} as const;

type SnippetLike = Pick<CodeSnippet, "code" | "category"> & { name?: string };

/**
 * The optional categories the banner must list for these snippets: each
 * snippet's own category when it has untagged markup to gate, plus every
 * category its tagged markup names.
 */
export function categoriesInUse(
  snippets: ReadonlyArray<SnippetLike>,
): OptionalCategory[] {
  const found = new Set<OptionalCategory>();
  for (const snippet of snippets) {
    const { untagged, tagged } = scanMarkup(snippet.code);
    for (const id of tagged) found.add(id);
    if (untagged) for (const id of optionalCategories(snippet.category)) found.add(id);
  }
  return sortCategories(found);
}

/**
 * The services the banner lists under each category: the names of the
 * snippets whose untagged markup waits for it, in order, without repeats.
 * Tagged markup inside a snippet isn't attributed, as its vendor is unknown.
 */
export function servicesByCategory(
  snippets: ReadonlyArray<SnippetLike>,
): Partial<Record<OptionalCategory, string>> {
  const names = new Map<OptionalCategory, string[]>();
  for (const snippet of snippets) {
    const name = snippet.name?.trim();
    if (!name || !scanMarkup(snippet.code).untagged) continue;
    for (const id of optionalCategories(snippet.category)) {
      const list = names.get(id) ?? [];
      if (!list.includes(name)) list.push(name);
      names.set(id, list);
    }
  }
  const services: Partial<Record<OptionalCategory, string>> = {};
  for (const id of sortCategories(names.keys()))
    services[id] = names.get(id)!.join(", ");
  return services;
}
