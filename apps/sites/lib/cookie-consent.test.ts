import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeSnippet, PublicCookieConsent } from "@frontlit/api-contract";
import type { WidgetInstance } from "@frontlit/page-builder/models";
import { consentStrings } from "./consent-locale";
import {
  bannerText,
  consentCookieName,
  consentDecision,
  cookieConsentActive,
  decisionAction,
  recordCookieConsentDecision,
  siteConsentConfig,
  withCookieSettingsLink,
} from "./cookie-consent";

const footer = (columns: unknown): WidgetInstance =>
  ({
    widgetId: "footer",
    name: "footer",
    deletable: false,
    moveable: false,
    shared: true,
    settings: { copyrightText: "© Acme", columns },
  }) as WidgetInstance;
const header = { widgetId: "header", name: "header", settings: {} } as WidgetInstance;
const columnsOf = (layout: WidgetInstance[]) =>
  (layout.find((item) => item.name === "footer")!.settings as { columns: any[] })
    .columns;
const snippet = (overrides: Partial<CodeSnippet>): CodeSnippet => ({
  id: "snip_ga",
  name: "Google Analytics",
  code: '<script src="https://www.googletagmanager.com/gtag/js"></script>',
  location: "head",
  category: "analytics",
  ...overrides,
});
const snippets: CodeSnippet[] = [
  snippet({}),
  snippet({ id: "snip_ph", name: "PostHog", location: "body" }),
  snippet({ id: "snip_px", name: "Meta Pixel", category: "marketing" }),
  snippet({ id: "snip_n", name: "Status widget", category: "necessary" }),
];

const link = {
  id: "site-footer-cookie-settings",
  label: "Cookie settings",
  href: "#cookie-settings",
};

describe("consent cookie", () => {
  it("has a neutral name, host-only over HTTPS", () => {
    expect(consentCookieName(false)).toBe("site_consent");
    expect(consentCookieName(true)).toBe("__Host-site_consent");
  });

  it("is active only when the banner is on and the snippets need consent", () => {
    const consent: PublicCookieConsent = {
      enabled: true,
      revision: 1,
      categories: ["analytics"],
      policyUrl: null,
      languages: [],
    };
    const ga = [snippet({})];
    expect(cookieConsentActive(consent, ga)).toBe(true);
    expect(cookieConsentActive({ ...consent, enabled: false }, ga)).toBe(false);
    expect(cookieConsentActive(consent, [])).toBe(false);
    expect(cookieConsentActive(consent, null)).toBe(false);
    // Necessary code and inline styles need no banner.
    expect(
      cookieConsentActive(consent, [
        snippet({ category: "necessary" }),
        snippet({ id: "snip_css", code: "<style>p{}</style>" }),
      ]),
    ).toBe(false);
    expect(cookieConsentActive(undefined, ga)).toBe(false);
  });
});

describe("withCookieSettingsLink", () => {
  it("joins the column with the privacy policy link", () => {
    const layout = [
      header,
      footer([
        {
          id: "a",
          title: "Resources",
          links: [{ id: "1", label: "Blog", href: "/blog" }],
        },
        {
          id: "b",
          title: "Legal",
          links: [{ id: "2", label: "Privacy policy", href: "/privacy" }],
        },
      ]),
    ];
    const next = withCookieSettingsLink(layout);
    expect(next[0]).toBe(header);
    expect(columnsOf(next)[0].links).toHaveLength(1);
    expect(columnsOf(next)[1].links.at(-1)).toEqual(link);
    expect((next[1].settings as { copyrightText: string }).copyrightText).toBe(
      "© Acme",
    );
    // The input layout is not mutated.
    expect(columnsOf(layout)[1].links).toHaveLength(1);
  });

  it("falls back to the last column, then a new Legal column", () => {
    const one = withCookieSettingsLink([
      footer([
        { id: "a", title: "A", links: [] },
        { id: "b", title: "B", links: [] },
      ]),
    ]);
    expect(columnsOf(one)[1].links).toEqual([link]);
    expect(columnsOf(withCookieSettingsLink([footer(undefined)]))).toEqual([
      { id: "site-footer-legal", title: "Legal", links: [link] },
    ]);
  });

  it("leaves a footer that already links to the cookie settings alone", () => {
    const layout = [
      footer([
        {
          id: "a",
          title: "A",
          links: [{ id: "x", label: "Cookies", href: "#cookie-settings" }],
        },
      ]),
    ];
    expect(withCookieSettingsLink(layout)[0]).toBe(layout[0]);
  });
});

const categories = (description: string | null, services: string | null) => [
  { id: "analytics" as const, description, services },
  { id: "marketing" as const, description: null, services: null },
];
const consent: PublicCookieConsent = {
  enabled: true,
  revision: 4,
  categories: ["analytics", "marketing"],
  policyUrl: "/privacy",
  languages: [
    {
      locale: "en",
      title: "Cookies at Acme",
      description: null,
      categories: categories("Stats", "Google Analytics"),
    },
    {
      locale: "fr",
      title: null,
      description: null,
      categories: categories(null, null),
    },
    {
      locale: "de",
      title: "Kekse",
      description: "Wir nutzen Kekse.",
      categories: categories("Statistik", "GA"),
    },
  ],
};

describe("banner text per language", () => {
  it("uses the page language's own text, never another language's", () => {
    expect(bannerText(consent, "de").title).toBe("Kekse");
    expect(bannerText(consent, "fr").title).toBeNull();
    // A language the API didn't list gets no custom text at all.
    expect(bannerText(consent, "ja")).toEqual({
      locale: "ja",
      title: null,
      description: null,
      categories: [],
    });
  });

  it("builds the consent config from the page language", () => {
    const fr = siteConsentConfig(consent, {
      snippets,
      locale: "fr",
      secure: true,
      chatEnabled: true,
    });
    expect(fr).toMatchObject({
      revision: 4,
      cookie: { name: "__Host-site_consent" },
      policyUrl: "/privacy",
      text: { title: undefined, description: undefined },
      // The snippets' categories, their names as services in every language.
      categories: [
        {
          id: "analytics",
          description: undefined,
          services: "Google Analytics, PostHog",
        },
        { id: "marketing", description: undefined, services: "Meta Pixel" },
      ],
      necessaryCookies: [
        {
          name: "__Host-site_consent",
          description: "Mémorise vos choix en matière de cookies.",
        },
        {
          name: "Chat (stockage local)",
          description: consentStrings("fr").site.chatStorage,
        },
      ],
    });
    const en = siteConsentConfig(consent, {
      snippets,
      locale: "en",
      secure: false,
      chatEnabled: false,
    });
    expect(en.text).toEqual({ title: "Cookies at Acme", description: undefined });
    expect(en.categories[0]).toEqual({
      id: "analytics",
      description: "Stats",
      services: "Google Analytics, PostHog",
    });
    // Only the categories the snippets use, whatever the API listed.
    expect(
      siteConsentConfig(consent, {
        snippets: [snippet({ category: "preferences", name: "Chat" })],
        locale: "en",
        secure: false,
        chatEnabled: false,
      }).categories,
    ).toEqual([{ id: "preferences", description: undefined, services: "Chat" }]);
    expect(en.necessaryCookies).toEqual([
      { name: "site_consent", description: "Remembers your cookie choices." },
    ]);
    expect(en.onFirstConsent).toBeUndefined();

    const onDecision = vi.fn();
    const withLog = siteConsentConfig(consent, {
      snippets,
      locale: "de",
      secure: true,
      chatEnabled: false,
      onDecision,
    });
    expect(withLog.text).toEqual({ title: "Kekse", description: "Wir nutzen Kekse." });
    expect(withLog.onFirstConsent).toBe(onDecision);
    expect(withLog.onChange).toBe(onDecision);
  });

  it("labels the footer link in the page language", () => {
    const next = withCookieSettingsLink([footer(undefined)], consentStrings("de").site);
    expect(columnsOf(next)).toEqual([
      {
        id: "site-footer-legal",
        title: "Rechtliches",
        links: [{ ...link, label: "Cookie-Einstellungen" }],
      },
    ]);
  });
});

describe("consent log decisions", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the action like CourseLit's decisionAction", () => {
    const inUse = ["analytics", "marketing"] as const;
    expect(decisionAction(["necessary"], inUse)).toBe("reject_all");
    expect(decisionAction(["necessary", "analytics", "marketing"], inUse)).toBe(
      "accept_all",
    );
    expect(decisionAction(["necessary", "marketing"], inUse)).toBe("custom");
    // Categories the banner didn't list don't count.
    expect(decisionAction(["necessary", "preferences"], inUse)).toBe("reject_all");
    expect(decisionAction(["necessary", "analytics"], ["analytics"])).toBe(
      "accept_all",
    );
  });

  it("sends the cookie's decision with the page language", async () => {
    const decision = consentDecision(
      {
        categories: ["necessary", "analytics"],
        revision: 4,
        consentId: "8f14e45f-ceea-4e67-a3d5-1b2c3d4e5f60",
        consentTimestamp: "2026-12-05T10:00:00.000Z",
        lastConsentTimestamp: "2026-12-05T10:00:00.000Z",
      },
      ["analytics", "marketing"],
      "fr",
    );
    expect(decision).toEqual({
      consentId: "8f14e45f-ceea-4e67-a3d5-1b2c3d4e5f60",
      revision: 4,
      categories: ["necessary", "analytics"],
      action: "custom",
      locale: "fr",
    });

    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      recordCookieConsentDecision("https://api.example.com/", "team_1", decision),
    ).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/public/team_1/cookie-consent",
      expect.objectContaining({
        method: "POST",
        keepalive: true,
        body: JSON.stringify(decision),
      }),
    );

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await expect(
      recordCookieConsentDecision("https://api.example.com", "team_1", decision),
    ).resolves.toBe(false);
  });
});
