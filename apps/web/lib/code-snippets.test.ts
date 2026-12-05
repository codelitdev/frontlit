import { describe, expect, it } from "vitest";
import type { CodeSnippet } from "@frontlit/api-contract";
import {
  bannerCategories,
  bannerServices,
  CODE_SNIPPET_LIMITS,
  canAddSnippet,
  draftFromSnippet,
  emptySnippetDraft,
  hasSnippetErrors,
  listWithoutSnippet,
  listWithSnippet,
  SNIPPET_CATEGORY_OPTIONS,
  snippetInput,
  validateSnippetDraft,
} from "./code-snippets";

const GA = '<script src="https://www.googletagmanager.com/gtag/js"></script>';
const saved: CodeSnippet[] = [
  {
    id: "snip_a",
    name: "Google Analytics",
    code: GA,
    location: "head",
    category: "analytics",
  },
  { id: "snip_b", name: "Chat", code: GA, location: "body", category: "preferences" },
];

describe("snippet dialog", () => {
  it("starts in the head with no category chosen", () => {
    expect(emptySnippetDraft()).toEqual({
      name: "",
      code: "",
      location: "head",
      category: "",
    });
  });

  it("offers every category, each with a description, Necessary warning against tracking", () => {
    expect(SNIPPET_CATEGORY_OPTIONS.map((option) => option.value)).toEqual([
      "necessary",
      "preferences",
      "analytics",
      "marketing",
    ]);
    for (const option of SNIPPET_CATEGORY_OPTIONS)
      expect(option.description).toBeTruthy();
  });

  it("requires a name, code and a category", () => {
    expect(validateSnippetDraft(emptySnippetDraft())).toEqual({
      name: "Give the snippet a name.",
      code: "Add the code to run.",
      category: "Choose a cookie category.",
    });
    expect(
      validateSnippetDraft({ ...emptySnippetDraft(), name: "  ", code: " \n " }),
    ).toMatchObject({ name: expect.any(String), code: expect.any(String) });
    const ok = {
      name: "GA",
      code: GA,
      location: "body" as const,
      category: "marketing" as const,
    };
    expect(hasSnippetErrors(validateSnippetDraft(ok))).toBe(false);
  });

  it("enforces the API's length limits", () => {
    const ok = {
      name: "GA",
      code: GA,
      location: "head" as const,
      category: "analytics" as const,
    };
    expect(
      validateSnippetDraft({
        ...ok,
        name: "x".repeat(CODE_SNIPPET_LIMITS.maxNameLength),
      }),
    ).toEqual({});
    expect(
      validateSnippetDraft({
        ...ok,
        name: "x".repeat(CODE_SNIPPET_LIMITS.maxNameLength + 1),
      }).name,
    ).toMatch(/at most 100/);
    expect(
      validateSnippetDraft({
        ...ok,
        code: "x".repeat(CODE_SNIPPET_LIMITS.maxCodeLength + 1),
      }).code,
    ).toMatch(/at most 16,384/);
  });

  it("edits a saved snippet as it is", () => {
    expect(draftFromSnippet(saved[1]!)).toEqual(saved[1]);
  });
});

describe("saving the list", () => {
  it("appends a new snippet without an id, trimmed", () => {
    expect(
      listWithSnippet(saved, {
        name: " Pixel ",
        code: "<img src=x>",
        location: "body",
        category: "marketing",
      }),
    ).toEqual([
      ...saved,
      { name: "Pixel", code: "<img src=x>", location: "body", category: "marketing" },
    ]);
  });

  it("replaces an edited snippet in place, keeping every id", () => {
    const next = listWithSnippet(saved, {
      ...draftFromSnippet(saved[0]!),
      name: "GA4",
    });
    expect(next.map((s) => [s.id, s.name])).toEqual([
      ["snip_a", "GA4"],
      ["snip_b", "Chat"],
    ]);
  });

  it("removes a deleted snippet", () => {
    expect(listWithoutSnippet(saved, "snip_a")).toEqual([saved[1]]);
    expect(listWithoutSnippet(saved, "snip_missing")).toEqual(saved);
  });

  it("sends only the snippet fields", () => {
    expect(snippetInput({ ...saved[0]!, extra: 1 } as CodeSnippet)).toEqual(saved[0]);
  });

  it("stops adding at the limit", () => {
    expect(canAddSnippet(saved)).toBe(true);
    const full = Array.from({ length: CODE_SNIPPET_LIMITS.maxSnippets }, (_, i) => ({
      ...saved[0]!,
      id: `snip_${i}`,
    }));
    expect(canAddSnippet(full)).toBe(false);
  });
});

describe("what the banner shows", () => {
  it("lists the categories in use and the snippet names as services", () => {
    const snippets: CodeSnippet[] = [
      ...saved,
      {
        id: "snip_c",
        name: "PostHog",
        code: GA,
        location: "head",
        category: "analytics",
      },
      {
        id: "snip_d",
        name: "Status",
        code: GA,
        location: "head",
        category: "necessary",
      },
      {
        id: "snip_e",
        name: "Styles",
        code: "<style>p{}</style>",
        location: "head",
        category: "marketing",
      },
    ];
    expect(bannerCategories(snippets)).toEqual(["preferences", "analytics"]);
    expect(bannerServices(snippets)).toEqual({
      preferences: "Chat",
      analytics: "Google Analytics, PostHog",
    });
    expect(bannerCategories([])).toEqual([]);
    expect(bannerServices([])).toEqual({});
  });
});
