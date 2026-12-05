import {
  CODE_SNIPPET_LIMITS,
  type CodeSnippet,
  type CodeSnippetInput,
  type CodeSnippetLocation,
  type CookieCategory,
  type OptionalCookieCategory,
} from "@frontlit/api-contract";
import {
  categoriesInUse,
  servicesByCategory,
} from "@frontlit/page-builder/consent/core";

/**
 * The admin's code snippets list and its Add/Edit dialog, like Wix's
 * "Custom code": each snippet has a name, its code, where it goes and the
 * cookie category it waits for. Saving the dialog or deleting a snippet
 * sends the whole list (an update replaces it).
 */

export { CODE_SNIPPET_LIMITS };

export const SNIPPET_LOCATION_OPTIONS: ReadonlyArray<{
  value: CodeSnippetLocation;
  label: string;
  description: string;
}> = [
  {
    value: "head",
    label: "Head",
    description: "Added to the end of <head>. Most analytics and pixel tags go here.",
  },
  {
    value: "body",
    label: "Body",
    description: "Added to the end of <body>. For chat widgets and <noscript> tags.",
  },
];

export const SNIPPET_CATEGORY_OPTIONS: ReadonlyArray<{
  value: CookieCategory;
  label: string;
  description: string;
}> = [
  {
    value: "necessary",
    label: "Necessary",
    description:
      "Runs at once, without asking. Only for code your site can't work without.",
  },
  {
    value: "preferences",
    label: "Preferences",
    description: "Remembers visitors' choices, like a chat widget. Waits for consent.",
  },
  {
    value: "analytics",
    label: "Analytics",
    description: "Measures visits and how people use your site. Waits for consent.",
  },
  {
    value: "marketing",
    label: "Marketing",
    description: "Ads, pixels and tracking across sites. Waits for consent.",
  },
];

export const SNIPPET_LOCATION_LABELS: Record<CodeSnippetLocation, string> = {
  head: "Head",
  body: "Body",
};

/** The dialog's fields. `category` starts empty: the owner must choose. */
export type SnippetDraft = {
  id?: string;
  name: string;
  code: string;
  location: CodeSnippetLocation;
  category: CookieCategory | "";
};

export type SnippetDraftErrors = Partial<Record<"name" | "code" | "category", string>>;

export function emptySnippetDraft(): SnippetDraft {
  return { name: "", code: "", location: "head", category: "" };
}

export function draftFromSnippet(snippet: CodeSnippet): SnippetDraft {
  return {
    id: snippet.id,
    name: snippet.name,
    code: snippet.code,
    location: snippet.location,
    category: snippet.category,
  };
}

/** What's missing or too long in the dialog, as the API checks it. */
export function validateSnippetDraft(draft: SnippetDraft): SnippetDraftErrors {
  const errors: SnippetDraftErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = "Give the snippet a name.";
  else if (name.length > CODE_SNIPPET_LIMITS.maxNameLength) {
    errors.name = `Use at most ${CODE_SNIPPET_LIMITS.maxNameLength} characters.`;
  }
  if (!draft.code.trim()) errors.code = "Add the code to run.";
  else if (draft.code.length > CODE_SNIPPET_LIMITS.maxCodeLength) {
    errors.code = `Use at most ${CODE_SNIPPET_LIMITS.maxCodeLength.toLocaleString("en-US")} characters.`;
  }
  if (!draft.category) errors.category = "Choose a cookie category.";
  return errors;
}

export const hasSnippetErrors = (errors: SnippetDraftErrors) =>
  Object.keys(errors).length > 0;

/** A saved snippet as an update sends it back, keeping its id. */
export function snippetInput(snippet: CodeSnippet | SnippetDraft): CodeSnippetInput {
  return {
    ...(snippet.id ? { id: snippet.id } : {}),
    name: snippet.name.trim(),
    code: snippet.code,
    location: snippet.location,
    category: snippet.category as CookieCategory,
  };
}

/** The list to send after saving the dialog: an edited snippet stays in its
 * place, a new one goes last (and gets its id from the server). */
export function listWithSnippet(
  snippets: readonly CodeSnippet[],
  draft: SnippetDraft,
): CodeSnippetInput[] {
  const saved = snippetInput(draft);
  const index = draft.id ? snippets.findIndex((s) => s.id === draft.id) : -1;
  if (index < 0) return [...snippets.map(snippetInput), saved];
  return snippets.map((snippet, i) => (i === index ? saved : snippetInput(snippet)));
}

/** The list to send after deleting a snippet. */
export function listWithoutSnippet(
  snippets: readonly CodeSnippet[],
  id: string,
): CodeSnippetInput[] {
  return snippets.filter((snippet) => snippet.id !== id).map(snippetInput);
}

export const canAddSnippet = (snippets: readonly CodeSnippet[]) =>
  snippets.length < CODE_SNIPPET_LIMITS.maxSnippets;

/** The categories the banner lists for these snippets, by the rules the
 * API and the site use. */
export function bannerCategories(
  snippets: readonly CodeSnippet[],
): OptionalCookieCategory[] {
  return categoriesInUse(snippets);
}

/** The "Services used" the banner shows under each category: the names of
 * the snippets that wait for it. */
export function bannerServices(
  snippets: readonly CodeSnippet[],
): Partial<Record<OptionalCookieCategory, string>> {
  return servicesByCategory(snippets);
}
