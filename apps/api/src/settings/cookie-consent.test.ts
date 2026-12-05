import { describe, expect, it } from "vitest";
import {
  type CookieConsentSnapshot,
  updateTeamSettingsBodySchema,
} from "@frontlit/api-contract";
import {
  applyCookieBannerPatch,
  applyLocalizedBannerPatch,
  bannerLocales,
  CookieConsentSettingsError,
  type CookieConsentState,
  cookieConsentSettingsDto,
  cookieConsentSnapshot,
  nextCookieConsentRevision,
  publicCookieConsent,
} from "./cookie-consent";
import type { StoredCodeSnippet } from "../db/schema";

const GA =
  '<script async src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>';

function snippet(overrides: Partial<StoredCodeSnippet> = {}): StoredCodeSnippet {
  return {
    id: "snip_ga",
    name: "Google Analytics",
    code: GA,
    location: "head",
    category: "analytics",
    ...overrides,
  };
}
const ga = (overrides: Partial<StoredCodeSnippet> = {}) => [snippet(overrides)];

function state(overrides: Partial<CookieConsentState> = {}): CookieConsentState {
  return {
    defaultLocale: "en",
    locales: [],
    codeSnippets: [],
    cookieConsentEnabled: true,
    cookieBanner: {},
    cookieBannerLocalized: {},
    cookieConsentRevision: 0,
    ...overrides,
  };
}

/** A state with its revision applied and the snapshot that revision keeps,
 * as `refreshCookieConsentRevision` stores them. */
type Saved = { state: CookieConsentState; snapshot: CookieConsentSnapshot | null };

function save(
  value: CookieConsentState,
  previous: CookieConsentSnapshot | null = null,
): Saved {
  const snapshot = cookieConsentSnapshot(value);
  const revision = nextCookieConsentRevision({
    current: value.cookieConsentRevision,
    currentSnapshot: previous,
    snapshot,
  });
  return {
    state: { ...value, cookieConsentRevision: revision },
    snapshot: revision === value.cookieConsentRevision ? previous : snapshot,
  };
}

/** The revision after changing `saved` by `change`. */
function revisionAfter(saved: Saved, change: Partial<CookieConsentState>): number {
  return save({ ...saved.state, ...change }, saved.snapshot).state
    .cookieConsentRevision;
}

describe("bannerLocales", () => {
  it("lists the default language first, without repeats", () => {
    expect(
      bannerLocales({ defaultLocale: "en", locales: ["fr", "de", "en", "fr"] }),
    ).toEqual(["en", "fr", "de"]);
    expect(bannerLocales({ defaultLocale: "", locales: [] })).toEqual(["en"]);
  });
});

describe("cookieConsentSnapshot", () => {
  it("holds the policy link, the categories in use and every language's text", () => {
    expect(
      cookieConsentSnapshot(
        state({
          codeSnippets: [
            snippet(),
            snippet({ id: "snip_ph", name: "PostHog", location: "body" }),
          ],
          locales: ["fr", "de"],
          cookieBanner: { title: "Cookies", policyUrl: "/legal" },
          cookieBannerLocalized: {
            fr: {
              title: "Témoins",
              categories: { analytics: { description: "Stats" } },
            },
            // A removed language's text is kept but not shown.
            es: { title: "Galletas" },
          },
        }),
      ),
    ).toEqual({
      defaultLocale: "en",
      policyUrl: "/legal",
      categories: ["analytics"],
      languages: [
        {
          locale: "en",
          title: "Cookies",
          description: null,
          categories: [
            {
              id: "analytics",
              description: null,
              services: "Google Analytics, PostHog",
            },
          ],
        },
        // Services are snippet names, the same in every language.
        {
          locale: "fr",
          title: "Témoins",
          description: null,
          categories: [
            {
              id: "analytics",
              description: "Stats",
              services: "Google Analytics, PostHog",
            },
          ],
        },
        // No text of its own: the built-in German text, never the default
        // language's custom text.
        {
          locale: "de",
          title: null,
          description: null,
          categories: [
            {
              id: "analytics",
              description: null,
              services: "Google Analytics, PostHog",
            },
          ],
        },
      ],
    });
  });
});

describe("nextCookieConsentRevision", () => {
  it("keeps revision 0 while nothing needs consent", () => {
    expect(save(state()).state.cookieConsentRevision).toBe(0);
    // Necessary code and inline styles need no banner.
    expect(
      save(
        state({
          codeSnippets: [
            snippet({ category: "necessary" }),
            snippet({
              id: "snip_css",
              name: "Styles",
              code: "<style>body{}</style>",
              category: "marketing",
            }),
          ],
        }),
      ).state.cookieConsentRevision,
    ).toBe(0);
  });

  it("bumps when categories come into use", () => {
    const first = save(state({ codeSnippets: ga({ category: "marketing" }) }));
    expect(first.state.cookieConsentRevision).toBe(1);
    expect(first.snapshot?.categories).toEqual(["marketing"]);
  });

  it("keeps the revision when code changes within the same categories and names, or on enable", () => {
    const first = save(state({ codeSnippets: ga() }));
    const same: Partial<CookieConsentState>[] = [
      { codeSnippets: ga({ code: `${GA}<img src="/p.gif">` }) },
      { codeSnippets: ga({ location: "body" }) },
      { codeSnippets: ga({ id: "snip_other", name: "  Google Analytics " }) },
      // A second snippet of the same name and category lists nothing new.
      {
        codeSnippets: [snippet(), snippet({ id: "snip_2", code: "<img src=/x.gif>" })],
      },
      { cookieConsentEnabled: false },
    ];
    for (const change of same) expect(revisionAfter(first, change)).toBe(1);
  });

  it("bumps when categories in use, services, text or the policy link change", () => {
    const first = save(state({ codeSnippets: ga() }));
    const bumps: Partial<CookieConsentState>[] = [
      // Another category.
      { codeSnippets: ga({ category: "marketing" }) },
      // A renamed snippet changes the services listed.
      { codeSnippets: ga({ name: "GA4" }) },
      // Another snippet in the same category adds a service.
      {
        codeSnippets: [
          snippet(),
          snippet({ id: "snip_ph", name: "PostHog", location: "body" }),
        ],
      },
      // Tagged markup brings in its own category.
      {
        codeSnippets: ga({
          code: `${GA}<script type="text/plain" data-category="functional">x()</script>`,
        }),
      },
      { cookieBanner: { title: "Cookies" } },
      { cookieBanner: { description: "We use cookies." } },
      { cookieBanner: { policyUrl: "/legal" } },
      { cookieBanner: { categories: { analytics: { description: "Stats" } } } },
    ];
    for (const change of bumps) expect(revisionAfter(first, change)).toBe(2);
    // Text for a category that isn't in use isn't shown.
    expect(
      revisionAfter(first, {
        cookieBanner: { categories: { preferences: { description: "Chat" } } },
      }),
    ).toBe(1);
  });

  it("bumps when the order of two services in a category changes", () => {
    const both = [snippet(), snippet({ id: "snip_ph", name: "PostHog" })];
    const first = save(state({ codeSnippets: both }));
    expect(revisionAfter(first, { codeSnippets: [...both].reverse() })).toBe(2);
  });

  it("bumps when any language's text, the languages or the default language change", () => {
    const first = save(state({ codeSnippets: ga(), locales: ["fr"] }));
    expect(first.state.cookieConsentRevision).toBe(1);
    const bumps: Partial<CookieConsentState>[] = [
      { cookieBannerLocalized: { fr: { title: "Témoins" } } },
      { cookieBannerLocalized: { fr: { description: "Nous utilisons des cookies." } } },
      {
        cookieBannerLocalized: {
          fr: { categories: { analytics: { description: "Statistiques" } } },
        },
      },
      { locales: ["fr", "de"] },
      { locales: [] },
      { defaultLocale: "de" },
    ];
    for (const change of bumps) expect(revisionAfter(first, change)).toBe(2);
    // Text of a language the site doesn't have isn't shown.
    expect(
      revisionAfter(first, { cookieBannerLocalized: { es: { title: "Galletas" } } }),
    ).toBe(1);
  });

  it("doesn't bump when the snippets are removed, nor when the same banner comes back", () => {
    const first = save(state({ codeSnippets: ga() }));
    const removed = save({ ...first.state, codeSnippets: [] }, first.snapshot);
    expect(removed.state.cookieConsentRevision).toBe(1);
    expect(revisionAfter(removed, { codeSnippets: ga() })).toBe(1);
  });
});

describe("applyCookieBannerPatch", () => {
  it("sets, trims and clears fields, leaving the rest alone", () => {
    const stored = {
      title: "Old",
      categories: { analytics: { description: "Stats" }, preferences: {} },
    };
    expect(
      applyCookieBannerPatch(stored, {
        description: "  Hello  ",
        policyUrl: "/privacy",
        categories: { analytics: {}, marketing: { description: " Ads " } },
      }),
    ).toEqual({
      title: "Old",
      description: "Hello",
      policyUrl: "/privacy",
      categories: {
        analytics: { description: "Stats" },
        preferences: {},
        marketing: { description: "Ads" },
      },
    });
    expect(
      applyCookieBannerPatch(stored, {
        title: "",
        categories: { analytics: { description: " " }, preferences: {} },
      }),
    ).toEqual({});
    expect(applyCookieBannerPatch({ policyUrl: "/p" }, { policyUrl: null })).toEqual(
      {},
    );
    expect(applyCookieBannerPatch(null, undefined)).toEqual({});
  });
});

describe("applyLocalizedBannerPatch", () => {
  const languages = { defaultLocale: "en", locales: ["fr", "pt-BR"] };

  it("patches each translation language's own text and removes it with null", () => {
    const stored = {
      fr: { title: "Témoins", description: "Ancien" },
      de: { title: "Kekse" },
    };
    expect(
      applyLocalizedBannerPatch(
        stored,
        {
          fr: {
            description: null,
            categories: { analytics: { description: "Stats" } },
          },
          // Any accepted spelling of a site language.
          pt_br: { title: "Cookies" },
        },
        languages,
      ),
    ).toEqual({
      fr: { title: "Témoins", categories: { analytics: { description: "Stats" } } },
      "pt-BR": { title: "Cookies" },
      // A removed language's text is left alone.
      de: { title: "Kekse" },
    });
    expect(applyLocalizedBannerPatch(stored, { fr: null }, languages)).toEqual({
      de: { title: "Kekse" },
    });
    expect(
      applyLocalizedBannerPatch(
        stored,
        { fr: { title: "", description: "" } },
        languages,
      ),
    ).toEqual({
      de: { title: "Kekse" },
    });
  });

  it("refuses languages the site doesn't translate into, and the default one", () => {
    for (const locale of ["de", "en", "xx"]) {
      expect(() =>
        applyLocalizedBannerPatch({}, { [locale]: { title: "x" } }, languages),
      ).toThrow(CookieConsentSettingsError);
    }
  });
});

describe("settings shapes", () => {
  it("gives the owner every category's text per language and the categories in use", () => {
    const value = save(
      state({
        codeSnippets: ga(),
        locales: ["fr", "de"],
        cookieBanner: {
          title: "Cookies",
          categories: { analytics: { description: "Stats" } },
        },
        cookieBannerLocalized: { fr: { title: "Témoins" }, es: { title: "Galletas" } },
      }),
    ).state;
    const empty = { description: null };
    expect(cookieConsentSettingsDto(value)).toEqual({
      enabled: true,
      revision: 1,
      title: "Cookies",
      description: null,
      policyUrl: null,
      categories: {
        preferences: empty,
        analytics: { description: "Stats" },
        marketing: empty,
      },
      localized: {
        fr: {
          title: "Témoins",
          description: null,
          categories: { preferences: empty, analytics: empty, marketing: empty },
        },
        de: {
          title: null,
          description: null,
          categories: { preferences: empty, analytics: empty, marketing: empty },
        },
      },
      categoriesInUse: ["analytics"],
    });
  });

  it("gives the public site the categories in use, every language and a working policy link", () => {
    const value = save(
      state({
        codeSnippets: [
          snippet({ category: "marketing", location: "body" }),
          snippet({
            id: "snip_px",
            name: "Pixel",
            code: "<img src=https://px.example/p>",
          }),
          snippet({ id: "snip_n", name: "Necessary", category: "necessary" }),
        ],
        locales: ["fr"],
        cookieBannerLocalized: { fr: { title: "Témoins" } },
      }),
    ).state;
    const categories = [
      { id: "analytics", description: null, services: "Pixel" },
      { id: "marketing", description: null, services: "Google Analytics" },
    ];
    expect(publicCookieConsent(value, { privacyPagePublished: false })).toEqual({
      enabled: true,
      revision: 1,
      categories: ["analytics", "marketing"],
      policyUrl: null,
      languages: [
        { locale: "en", title: null, description: null, categories },
        { locale: "fr", title: "Témoins", description: null, categories },
      ],
    });
    expect(publicCookieConsent(value, { privacyPagePublished: true }).policyUrl).toBe(
      "/privacy",
    );
    expect(
      publicCookieConsent(
        { ...value, cookieBanner: { policyUrl: "https://example.com/p" } },
        { privacyPagePublished: true },
      ).policyUrl,
    ).toBe("https://example.com/p");
  });
});

describe("update body validation", () => {
  const parse = (body: unknown) => updateTeamSettingsBodySchema.safeParse(body).success;

  it("accepts banner patches, per language too", () => {
    expect(
      parse({
        cookieConsent: {
          enabled: false,
          title: null,
          policyUrl: "https://example.com/privacy",
          categories: { analytics: { description: "Stats" } },
          localized: {
            fr: { title: "Témoins", categories: { analytics: { description: null } } },
            de: null,
          },
        },
      }),
    ).toBe(true);
    expect(parse({ cookieConsent: { policyUrl: "/privacy" } })).toBe(true);
    expect(parse({ cookieConsent: { policyUrl: "" } })).toBe(true);
  });

  it("rejects unsafe policy links and long text", () => {
    expect(parse({ cookieConsent: { policyUrl: "javascript:alert(1)" } })).toBe(false);
    expect(parse({ cookieConsent: { policyUrl: "//evil.example" } })).toBe(false);
    expect(parse({ cookieConsent: { title: "x".repeat(201) } })).toBe(false);
    expect(
      parse({
        cookieConsent: { categories: { analytics: { description: "x".repeat(1001) } } },
      }),
    ).toBe(false);
    expect(
      parse({ cookieConsent: { localized: { fr: { title: "x".repeat(201) } } } }),
    ).toBe(false);
  });
});
