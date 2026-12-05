import { describe, expect, it, vi } from "vitest";
import { type ConsentCookie, serializeConsentCookie } from "./cookie";
import { gateFor, shouldActivate } from "./markup";
import {
  type ConsentConfig,
  type ConsentEnvironment,
  createConsentStore,
} from "./store";

const BROWSER =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

function fakeEnvironment(
  options: { userAgent?: string; cookies?: Record<string, string> } = {},
) {
  const cookies = new Map(Object.entries(options.cookies ?? {}));
  const writes: string[] = [];
  let reloads = 0;
  let now = new Date("2026-06-01T12:00:00.000Z");
  const dataLayerTarget: { dataLayer?: unknown[] } = {};
  const env: ConsentEnvironment = {
    readCookies: () =>
      [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    writeCookie(header) {
      writes.push(header);
      const [pair, ...attributes] = header.split("; ");
      const index = pair.indexOf("=");
      const name = pair.slice(0, index);
      if (attributes.includes("Max-Age=0")) cookies.delete(name);
      else cookies.set(name, pair.slice(index + 1));
    },
    reload: () => {
      reloads++;
    },
    now: () => now,
    userAgent: options.userAgent ?? BROWSER,
    hostname: "www.example.com",
    secure: true,
    dataLayerTarget,
  };
  return {
    env,
    cookies,
    writes,
    get reloads() {
      return reloads;
    },
    setNow: (date: Date) => {
      now = date;
    },
    consentModeCalls: () =>
      (dataLayerTarget.dataLayer ?? []).map((entry) => Array.from(entry as IArguments)),
  };
}

const config = (overrides: Partial<ConsentConfig> = {}): ConsentConfig => ({
  revision: 1,
  categories: [
    { id: "analytics", autoClear: { cookies: [{ name: /^_ga/ }] } },
    { id: "marketing" },
  ],
  cookie: { name: "site_consent" },
  ...overrides,
});

const storedCookie = (overrides: Partial<ConsentCookie> = {}): string =>
  serializeConsentCookie({
    categories: ["necessary", "analytics"],
    revision: 1,
    consentId: "existing-id",
    consentTimestamp: "2026-05-01T12:00:00.000Z",
    lastConsentTimestamp: "2026-05-01T12:00:00.000Z",
    ...overrides,
  });

describe("consent store", () => {
  it("does nothing without categories in use", () => {
    const fake = fakeEnvironment();
    const store = createConsentStore(config({ categories: [] }), fake.env);
    store.init();
    store.acceptCategory("all");
    store.show();
    store.showPreferences();
    expect(store.getState()).toMatchObject({
      ready: true,
      consent: null,
      bannerVisible: false,
      preferencesVisible: false,
    });
    expect(fake.writes).toEqual([]);
    expect(fake.consentModeCalls()).toEqual([]);
  });

  it("lets everything run when no categories are in use", () => {
    const store = createConsentStore(config({ categories: [] }), fakeEnvironment().env);
    store.init();
    expect(store.acceptedCategory("analytics")).toBe(true);
    expect(store.acceptedCategory("marketing")).toBe(true);
  });

  it("keeps the consent ID when a new revision asks again", () => {
    const fake = fakeEnvironment({
      cookies: { site_consent: storedCookie({ revision: 1 }) },
    });
    const store = createConsentStore(config({ revision: 2 }), fake.env);
    store.init();
    expect(store.getState().bannerVisible).toBe(true);
    store.acceptCategory([]);
    expect(store.getState().consent).toMatchObject({
      consentId: "existing-id",
      revision: 2,
      categories: ["necessary"],
    });
  });

  it("shows the banner and denies everything in Consent Mode before a decision", () => {
    const fake = fakeEnvironment();
    const store = createConsentStore(config(), fake.env);
    expect(store.getState().ready).toBe(false);
    store.init();
    expect(store.getState()).toMatchObject({
      ready: true,
      bannerVisible: true,
      consent: null,
    });
    expect(store.validConsent()).toBe(false);
    expect(store.acceptedCategory("necessary")).toBe(true);
    expect(store.acceptedCategory("analytics")).toBe(false);
    expect(fake.consentModeCalls()).toEqual([
      ["consent", "default", expect.objectContaining({ analytics_storage: "denied" })],
    ]);
    expect(fake.writes).toEqual([]);
  });

  it("shows bots no banner, unless hideFromBots is off", () => {
    const bot = "Mozilla/5.0 (compatible; bingbot/2.0)";
    const hidden = createConsentStore(
      config(),
      fakeEnvironment({ userAgent: bot }).env,
    );
    hidden.init();
    expect(hidden.getState().bannerVisible).toBe(false);
    expect(hidden.acceptedCategory("analytics")).toBe(false);

    const shown = createConsentStore(
      config({ hideFromBots: false }),
      fakeEnvironment({ userAgent: bot }).env,
    );
    shown.init();
    expect(shown.getState().bannerVisible).toBe(true);
  });

  it("stores the first decision and calls onFirstConsent and onConsent", () => {
    const fake = fakeEnvironment();
    const onFirstConsent = vi.fn();
    const onConsent = vi.fn();
    const onChange = vi.fn();
    const store = createConsentStore(
      config({ onFirstConsent, onConsent, onChange }),
      fake.env,
    );
    store.init();
    store.acceptCategory(["analytics"]);

    const consent = store.getState().consent!;
    expect(consent.categories).toEqual(["necessary", "analytics"]);
    expect(consent.revision).toBe(1);
    expect(consent.consentId).toMatch(/^[0-9a-f-]{36}$/);
    expect(consent.consentTimestamp).toBe("2026-06-01T12:00:00.000Z");
    expect(fake.writes[0]).toMatch(
      /^site_consent=[^;]+; Path=\/; Max-Age=15724800; SameSite=Lax; Secure$/,
    );
    expect(store.getState()).toMatchObject({
      bannerVisible: false,
      preferencesVisible: false,
    });
    expect(onFirstConsent).toHaveBeenCalledWith(consent);
    expect(onConsent).toHaveBeenCalledWith(consent);
    expect(onChange).not.toHaveBeenCalled();
    expect(fake.consentModeCalls()[1]).toEqual([
      "consent",
      "update",
      expect.objectContaining({ analytics_storage: "granted", ad_storage: "denied" }),
    ]);
    expect(fake.reloads).toBe(0);
  });

  it("accepts all, rejects all and ignores categories not in use", () => {
    const store = createConsentStore(config(), fakeEnvironment().env);
    store.init();
    store.acceptCategory("all");
    expect(store.getState().consent?.categories).toEqual([
      "necessary",
      "analytics",
      "marketing",
    ]);

    const rejected = createConsentStore(config(), fakeEnvironment().env);
    rejected.init();
    rejected.acceptCategory([]);
    expect(rejected.getState().consent?.categories).toEqual(["necessary"]);
    expect(rejected.validConsent()).toBe(true);

    const other = createConsentStore(config(), fakeEnvironment().env);
    other.init();
    other.acceptCategory(["preferences", "marketing"]);
    expect(other.getState().consent?.categories).toEqual(["necessary", "marketing"]);
  });

  it("reads a valid decision on load and calls onConsent", () => {
    const fake = fakeEnvironment({ cookies: { site_consent: storedCookie() } });
    const onConsent = vi.fn();
    const onFirstConsent = vi.fn();
    const store = createConsentStore(config({ onConsent, onFirstConsent }), fake.env);
    store.init();
    expect(store.getState().bannerVisible).toBe(false);
    expect(store.acceptedCategory("analytics")).toBe(true);
    expect(store.acceptedCategory("marketing")).toBe(false);
    expect(onConsent).toHaveBeenCalledTimes(1);
    expect(onFirstConsent).not.toHaveBeenCalled();
    expect(fake.consentModeCalls().map((call) => call[1])).toEqual([
      "default",
      "update",
    ]);
  });

  it("asks again after a revision bump or expiry", () => {
    const bumped = createConsentStore(
      config({ revision: 2 }),
      fakeEnvironment({ cookies: { site_consent: storedCookie() } }).env,
    );
    bumped.init();
    expect(bumped.getState().bannerVisible).toBe(true);
    expect(bumped.acceptedCategory("analytics")).toBe(false);

    const fake = fakeEnvironment({ cookies: { site_consent: storedCookie() } });
    fake.setNow(new Date("2026-12-01T12:00:00.000Z"));
    const expired = createConsentStore(config(), fake.env);
    expired.init();
    expect(expired.getState().bannerVisible).toBe(true);
  });

  it("activates newly accepted code without a reload", () => {
    const fake = fakeEnvironment({
      cookies: { site_consent: storedCookie({ categories: ["necessary"] }) },
    });
    const store = createConsentStore(config(), fake.env);
    store.init();
    const gate = gateFor(
      { tagName: "SCRIPT", getAttribute: () => null },
      "marketing",
      "https://www.example.com",
    );
    expect(shouldActivate(gate, store)).toBe(false);
    const onChange = vi.fn();
    store.setConfig({ ...config(), onChange });
    store.acceptCategory(["marketing"]);
    expect(shouldActivate(gate, store)).toBe(true);
    expect(onChange).toHaveBeenCalledWith(store.getState().consent, ["marketing"]);
    expect(fake.reloads).toBe(0);
    // The decision keeps its ID and first timestamp.
    expect(store.getState().consent).toMatchObject({
      consentId: "existing-id",
      consentTimestamp: "2026-05-01T12:00:00.000Z",
      lastConsentTimestamp: "2026-06-01T12:00:00.000Z",
    });
  });

  it("clears the cookies of a withdrawn category and reloads", () => {
    const fake = fakeEnvironment({
      cookies: {
        site_consent: storedCookie(),
        _ga: "GA1",
        _ga_X: "GS1",
        theme: "dark",
      },
    });
    const onChange = vi.fn();
    const store = createConsentStore(config({ onChange }), fake.env);
    store.init();
    store.acceptCategory([]);
    expect(onChange).toHaveBeenCalledWith(store.getState().consent, ["analytics"]);
    expect([...fake.cookies.keys()].sort()).toEqual(["site_consent", "theme"]);
    expect(fake.writes).toContain("_ga=; Max-Age=0; Path=/; Domain=.example.com");
    expect(fake.reloads).toBe(1);
  });

  it("doesn't call onChange or reload when nothing changed", () => {
    const fake = fakeEnvironment({ cookies: { site_consent: storedCookie() } });
    const onChange = vi.fn();
    const store = createConsentStore(config({ onChange }), fake.env);
    store.init();
    store.acceptCategory();
    expect(store.getState().consent?.categories).toEqual(["necessary", "analytics"]);
    expect(onChange).not.toHaveBeenCalled();
    expect(fake.reloads).toBe(0);
  });

  it("leaves Consent Mode alone when turned off", () => {
    const fake = fakeEnvironment();
    const store = createConsentStore(config({ googleConsentMode: false }), fake.env);
    store.init();
    store.acceptCategory("all");
    expect(fake.consentModeCalls()).toEqual([]);
  });

  it("opens and closes the banner and preferences", () => {
    const store = createConsentStore(config(), fakeEnvironment().env);
    const listener = vi.fn();
    store.subscribe(listener);
    store.init();
    store.showPreferences();
    expect(store.getState().preferencesVisible).toBe(true);
    store.hidePreferences();
    store.hide();
    expect(store.getState().bannerVisible).toBe(false);
    store.show();
    expect(store.getState().bannerVisible).toBe(true);
    expect(listener).toHaveBeenCalled();
  });
});
