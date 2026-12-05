import { describe, expect, it } from "vitest";
import {
  CODE_SNIPPET_LIMITS,
  codeSnippetsInputSchema,
  teamSettingsSchema,
  updateTeamSettingsBodySchema,
} from "@frontlit/api-contract";
import { CODE_SNIPPET_LIMITS as PACKAGE_LIMITS } from "@frontlit/page-builder/consent/core";
import {
  CODE_SNIPPET_ID_PREFIX,
  codeSnippetsDto,
  newCodeSnippetId,
  normalizeCodeSnippets,
} from "./code-snippets";
import { toTeamSettingsDto } from "./dto";

const GA = '<script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>';
const valid = {
  name: "Google Analytics",
  code: GA,
  location: "head",
  category: "analytics",
} as const;

const parse = (snippets: unknown) => codeSnippetsInputSchema.safeParse(snippets);

describe("code snippet validation", () => {
  it("matches the consent package's limits", () => {
    expect(CODE_SNIPPET_LIMITS).toMatchObject(PACKAGE_LIMITS);
  });

  it("accepts snippets with and without ids, and an empty list", () => {
    expect(
      parse([valid, { ...valid, id: "snip_abc-1", location: "body" }]).success,
    ).toBe(true);
    expect(parse([]).success).toBe(true);
    expect(
      updateTeamSettingsBodySchema.safeParse({ codeSnippets: [valid] }).success,
    ).toBe(true);
  });

  it("trims names", () => {
    const result = parse([{ ...valid, name: "  GA  " }]);
    expect(result.success && result.data[0]!.name).toBe("GA");
  });

  it("caps the number of snippets, the name and the code", () => {
    const max = Array.from({ length: CODE_SNIPPET_LIMITS.maxSnippets }, () => valid);
    expect(parse(max).success).toBe(true);
    expect(parse([...max, valid]).success).toBe(false);
    expect(parse([{ ...valid, name: "x".repeat(100) }]).success).toBe(true);
    expect(parse([{ ...valid, name: "x".repeat(101) }]).success).toBe(false);
    expect(parse([{ ...valid, code: "x".repeat(16_384) }]).success).toBe(true);
    expect(parse([{ ...valid, code: "x".repeat(16_385) }]).success).toBe(false);
  });

  it("requires a name and code that aren't blank", () => {
    for (const name of ["", "   ", undefined]) {
      expect(parse([{ ...valid, name }]).success).toBe(false);
    }
    for (const code of ["", " \n\t ", undefined]) {
      expect(parse([{ ...valid, code }]).success).toBe(false);
    }
  });

  it("allows only head or body and the four categories", () => {
    expect(parse([{ ...valid, location: "footer" }]).success).toBe(false);
    expect(parse([{ ...valid, location: undefined }]).success).toBe(false);
    expect(parse([{ ...valid, category: "statistics" }]).success).toBe(false);
    expect(parse([{ ...valid, category: ["analytics"] }]).success).toBe(false);
    expect(parse([{ ...valid, category: undefined }]).success).toBe(false);
    for (const category of ["necessary", "preferences", "analytics", "marketing"]) {
      expect(parse([{ ...valid, category }]).success).toBe(true);
    }
  });

  it("rejects odd ids", () => {
    expect(parse([{ ...valid, id: "a b" }]).success).toBe(false);
    expect(parse([{ ...valid, id: "<x>" }]).success).toBe(false);
    expect(parse([{ ...valid, id: "x".repeat(65) }]).success).toBe(false);
  });

  it("rejects a list that repeats an id", () => {
    const result = parse([
      { ...valid, id: "snip_a" },
      { ...valid, id: "snip_a" },
    ]);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Each snippet id may appear once.");
    expect(
      parse([{ ...valid, id: "snip_a" }, { ...valid }, { ...valid }]).success,
    ).toBe(true);
  });

  it("no longer accepts the old code injection fields", () => {
    const result = updateTeamSettingsBodySchema.safeParse({
      codeInjectionHead: GA,
      codeInjectionHeadCategories: ["analytics"],
    });
    expect(result.success && result.data).toEqual({});
  });
});

describe("normalizeCodeSnippets", () => {
  const counter = () => {
    let n = 0;
    return () => `snip_new${++n}`;
  };

  it("keeps ids, assigns new ones and keeps the order", () => {
    expect(
      normalizeCodeSnippets(
        [
          { ...valid, id: "snip_a" },
          { ...valid, name: " PostHog ", location: "body" },
          { ...valid, id: "snip_b", category: "necessary" },
        ],
        counter(),
      ),
    ).toEqual([
      { ...valid, id: "snip_a" },
      { ...valid, id: "snip_new1", name: "PostHog", location: "body" },
      { ...valid, id: "snip_b", category: "necessary" },
    ]);
  });

  it("still keeps ids unique if a repeat gets past validation", () => {
    const ids = normalizeCodeSnippets(
      [
        { ...valid, id: "snip_a" },
        { ...valid, id: "snip_a" },
        { ...valid, id: "snip_new1" },
        { ...valid },
      ],
      counter(),
    ).map((snippet) => snippet.id);
    expect(ids).toEqual(["snip_a", "snip_new1", "snip_new2", "snip_new3"]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("generates public snippet ids", () => {
    expect(newCodeSnippetId()).toMatch(
      new RegExp(`^${CODE_SNIPPET_ID_PREFIX}_[0-9a-z]{24}$`),
    );
    const [snippet] = normalizeCodeSnippets([valid]);
    expect(snippet!.id.startsWith("snip_")).toBe(true);
  });

  it("drops unknown keys", () => {
    const [snippet] = normalizeCodeSnippets(
      [{ ...valid, id: "snip_a", extra: true } as never],
      counter(),
    );
    expect(snippet).toEqual({ ...valid, id: "snip_a" });
  });
});

describe("code snippets in the settings DTO", () => {
  const row = {
    id: "internal",
    teamId: "internal-team",
    title: "Acme",
    subtitle: null,
    logo: null,
    themeId: null,
    codeSnippets: [{ ...valid, id: "snip_a" }],
    cookieConsentEnabled: true,
    cookieBanner: {},
    cookieBannerLocalized: {},
    cookieConsentRevision: 1,
    draftSharedWidgets: { header: null, footer: null },
    activeReleaseId: null,
    defaultLocale: "en",
    locales: [],
    draftLocalizedWidgets: {},
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
  } as unknown as Parameters<typeof toTeamSettingsDto>[0];

  it("returns the snippets and the categories they use", () => {
    const dto = toTeamSettingsDto(row);
    expect(dto.codeSnippets).toEqual([{ ...valid, id: "snip_a" }]);
    expect(dto.cookieConsent.categoriesInUse).toEqual(["analytics"]);
    expect(dto).not.toHaveProperty("codeInjectionHead");
    expect(dto).not.toHaveProperty("teamId");
    expect(teamSettingsSchema.safeParse(dto).success).toBe(true);
  });

  it("treats a missing list as no snippets", () => {
    expect(codeSnippetsDto(null)).toEqual([]);
    expect(codeSnippetsDto(undefined)).toEqual([]);
  });
});
