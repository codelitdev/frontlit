import { describe, expect, it } from "vitest";
import { autoClearHeaders } from "./auto-clear";
import { isBot } from "./bots";
import { normalizeCategory, optionalCategories } from "./categories";
import {
  applyConsentModeDefault,
  applyConsentModeUpdate,
  consentModeState,
} from "./consent-mode";
import {
  type ConsentCookie,
  consentCookieHeader,
  cookieNames,
  createConsentId,
  isConsentValid,
  parseConsentCookie,
  readCookie,
  serializeConsentCookie,
} from "./cookie";

const cookie: ConsentCookie = {
  categories: ["necessary", "analytics"],
  revision: 3,
  consentId: "6f1c3a52-6f1e-4f7a-9d55-0b2f2a1c9e10",
  consentTimestamp: "2026-01-01T10:00:00.000Z",
  lastConsentTimestamp: "2026-02-01T10:00:00.000Z",
};

describe("consent cookie", () => {
  it("round-trips through URL-encoded JSON", () => {
    const value = serializeConsentCookie(cookie);
    expect(value).not.toMatch(/[;,\s"]/);
    expect(JSON.parse(decodeURIComponent(value))).toEqual(cookie);
    expect(parseConsentCookie(value)).toEqual(cookie);
  });

  it("rejects malformed values", () => {
    const encode = (data: unknown) => encodeURIComponent(JSON.stringify(data));
    for (const value of [
      undefined,
      "",
      "not json",
      "%E0%A4%A",
      encode(null),
      encode("text"),
      encode({ ...cookie, categories: "analytics" }),
      encode({ ...cookie, revision: "3" }),
      encode({ ...cookie, revision: 1.5 }),
      encode({ ...cookie, consentId: "" }),
      encode({ ...cookie, consentTimestamp: "yesterday" }),
      encode({ ...cookie, lastConsentTimestamp: undefined }),
    ]) {
      expect(parseConsentCookie(value)).toBeNull();
    }
  });

  it("always includes necessary, drops unknown categories and sorts", () => {
    const value = encodeURIComponent(
      JSON.stringify({ ...cookie, categories: ["marketing", "social", "analytics"] }),
    );
    expect(parseConsentCookie(value)?.categories).toEqual([
      "necessary",
      "analytics",
      "marketing",
    ]);
  });

  it("is valid only for the same revision and before it expires", () => {
    const now = new Date("2026-03-01T10:00:00.000Z");
    expect(isConsentValid(cookie, { revision: 3, now })).toBe(true);
    expect(isConsentValid(cookie, { revision: 4, now })).toBe(false);
    expect(isConsentValid(cookie, { revision: 2, now })).toBe(false);
    expect(isConsentValid(null, { revision: 3, now })).toBe(false);
    // 182 days after the last decision by default.
    const day = 24 * 60 * 60 * 1000;
    const last = Date.parse(cookie.lastConsentTimestamp);
    expect(
      isConsentValid(cookie, { revision: 3, now: new Date(last + 181 * day) }),
    ).toBe(true);
    expect(
      isConsentValid(cookie, { revision: 3, now: new Date(last + 182 * day) }),
    ).toBe(false);
    expect(
      isConsentValid(cookie, {
        revision: 3,
        expiresAfterDays: 10,
        now: new Date(last + 11 * day),
      }),
    ).toBe(false);
  });

  it("writes a first-party Lax cookie, Secure over HTTPS", () => {
    const header = consentCookieHeader("site_consent", cookie, { secure: true });
    expect(header).toBe(
      `site_consent=${serializeConsentCookie(cookie)}; Path=/; Max-Age=15724800; SameSite=Lax; Secure`,
    );
    expect(
      consentCookieHeader("site_consent", cookie, {
        expiresAfterDays: 1,
        secure: false,
      }),
    ).toBe(
      `site_consent=${serializeConsentCookie(cookie)}; Path=/; Max-Age=86400; SameSite=Lax`,
    );
  });

  it("reads cookies from document.cookie", () => {
    const value = serializeConsentCookie(cookie);
    const all = `_ga=GA1.1.1; site_consent=${value}; theme=dark`;
    expect(readCookie(all, "site_consent")).toBe(value);
    expect(readCookie(all, "missing")).toBeUndefined();
    expect(cookieNames(all)).toEqual(["_ga", "site_consent", "theme"]);
    expect(cookieNames("")).toEqual([]);
  });

  it("creates random UUIDs", () => {
    const a = createConsentId();
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(createConsentId()).not.toBe(a);
  });
});

describe("categories", () => {
  it("accepts other tools' names in data-category", () => {
    expect(normalizeCategory("essential")).toBe("necessary");
    expect(normalizeCategory("functional")).toBe("preferences");
    expect(normalizeCategory("functionality")).toBe("preferences");
    expect(normalizeCategory("statistics")).toBe("analytics");
    expect(normalizeCategory(" Advertising ")).toBe("marketing");
    expect(normalizeCategory("advertisement")).toBe("marketing");
    expect(normalizeCategory("ads")).toBe("marketing");
    expect(normalizeCategory("analytics")).toBe("analytics");
    expect(normalizeCategory("social")).toBeNull();
    expect(normalizeCategory(null)).toBeNull();
  });

  it("lists the optional categories of a field in banner order", () => {
    expect(optionalCategories("necessary")).toEqual([]);
    expect(optionalCategories("analytics")).toEqual(["analytics"]);
    expect(optionalCategories(["marketing", "analytics", "necessary"])).toEqual([
      "analytics",
      "marketing",
    ]);
  });
});

describe("Google Consent Mode", () => {
  it("maps categories to consent types", () => {
    expect(consentModeState([])).toEqual({
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      analytics_storage: "denied",
      functionality_storage: "denied",
      personalization_storage: "denied",
      security_storage: "granted",
    });
    expect(consentModeState(["necessary", "analytics"])).toMatchObject({
      analytics_storage: "granted",
      ad_storage: "denied",
      functionality_storage: "denied",
    });
    expect(consentModeState(["marketing"])).toMatchObject({
      ad_storage: "granted",
      ad_user_data: "granted",
      ad_personalization: "granted",
      analytics_storage: "denied",
    });
    expect(consentModeState(["preferences"])).toMatchObject({
      functionality_storage: "granted",
      personalization_storage: "granted",
      ad_storage: "denied",
    });
  });

  it("pushes gtag arguments objects to the data layer", () => {
    const target: { dataLayer?: unknown[] } = {};
    applyConsentModeDefault(target);
    applyConsentModeUpdate(target, ["necessary", "analytics"]);
    expect(target.dataLayer).toHaveLength(2);
    const [first, second] = target.dataLayer as IArguments[];
    expect(Array.isArray(first)).toBe(false);
    expect(Object.prototype.toString.call(first)).toBe("[object Arguments]");
    expect(Array.from(first)).toEqual(["consent", "default", consentModeState([])]);
    expect(Array.from(second)).toEqual([
      "consent",
      "update",
      consentModeState(["analytics"]),
    ]);
  });
});

describe("bots and autoClear", () => {
  it("detects crawlers", () => {
    expect(
      isBot("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"),
    ).toBe(true);
    expect(isBot("Mozilla/5.0 (compatible; Yahoo! Slurp)")).toBe(true);
    expect(
      isBot(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
      ),
    ).toBe(false);
    expect(isBot("")).toBe(false);
  });

  it("expires matching cookies on every domain they could live on", () => {
    const headers = autoClearHeaders(
      [{ name: /^_ga/ }, { name: "_fbp", domain: ".example.com", path: "/shop" }],
      ["_ga", "_ga_ABC", "_fbp", "session"],
      "www.example.com",
    );
    expect(headers).toContain("_ga=; Max-Age=0; Path=/");
    expect(headers).toContain("_ga=; Max-Age=0; Path=/; Domain=www.example.com");
    expect(headers).toContain("_ga=; Max-Age=0; Path=/; Domain=.example.com");
    expect(headers).toContain("_ga_ABC=; Max-Age=0; Path=/; Domain=.example.com");
    expect(headers).toContain("_fbp=; Max-Age=0; Path=/shop; Domain=.example.com");
    expect(headers.filter((header) => header.startsWith("_fbp"))).toHaveLength(1);
    expect(headers.some((header) => header.startsWith("session"))).toBe(false);
  });
});
