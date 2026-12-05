import { describe, expect, it } from "vitest";
import type { CookieConsentSettings } from "@frontlit/api-contract";
import {
  bannerPlaceholders,
  hasOwnBannerText,
  withBannerText,
  cookieBannerPatch,
  draftFromSettings,
  isValidPolicyUrl,
} from "./cookie-consent";

const empty = { description: null };
const settings: CookieConsentSettings = {
  enabled: true,
  revision: 3,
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
  },
  categoriesInUse: ["analytics"],
};
const languages = { defaultLocale: "en", locales: ["fr", "de"] };
const emptyText = {
  preferences: { description: "" },
  analytics: { description: "" },
  marketing: { description: "" },
};

describe("cookie banner form", () => {
  it("starts from the saved settings, with every site language, empty for built-in text", () => {
    expect(draftFromSettings(settings, languages)).toEqual({
      enabled: true,
      policyUrl: "",
      defaultLocale: "en",
      texts: {
        en: {
          title: "Cookies",
          description: "",
          categories: {
            ...emptyText,
            analytics: { description: "Stats" },
          },
        },
        fr: { title: "Témoins", description: "", categories: emptyText },
        // A language without its own text starts empty, not with English.
        de: { title: "", description: "", categories: emptyText },
      },
    });
  });

  it("sends only what changed, with null for a cleared field", () => {
    const saved = draftFromSettings(settings, languages);
    expect(cookieBannerPatch(saved, saved)).toBeNull();
    // Whitespace alone isn't a change.
    expect(
      cookieBannerPatch(
        saved,
        withBannerText(saved, "en", (text) => ({ ...text, title: " Cookies " })),
      ),
    ).toBeNull();
    const draft = withBannerText(
      { ...saved, enabled: false, policyUrl: "/legal" },
      "en",
      (text) => ({
        ...text,
        title: "",
        categories: {
          ...text.categories,
          analytics: { description: "" },
          marketing: { description: "Ads" },
        },
      }),
    );
    expect(cookieBannerPatch(saved, draft)).toEqual({
      enabled: false,
      title: null,
      policyUrl: "/legal",
      categories: {
        analytics: { description: null },
        marketing: { description: "Ads" },
      },
    });
  });

  it("sends other languages' changes under localized", () => {
    const saved = draftFromSettings(settings, languages);
    let draft = withBannerText(saved, "fr", (text) => ({
      ...text,
      title: "",
      description: "Nous utilisons des cookies.",
    }));
    draft = withBannerText(draft, "de", (text) => ({
      ...text,
      categories: {
        ...text.categories,
        analytics: { description: "Statistik" },
      },
    }));
    expect(cookieBannerPatch(saved, draft)).toEqual({
      localized: {
        fr: { title: null, description: "Nous utilisons des cookies." },
        de: { categories: { analytics: { description: "Statistik" } } },
      },
    });
    // Editing French leaves the English text alone.
    expect(draft.texts.en).toEqual(saved.texts.en);
  });

  it("knows which languages have their own text", () => {
    const saved = draftFromSettings(settings, languages);
    expect(hasOwnBannerText(saved.texts.en)).toBe(true);
    expect(hasOwnBannerText(saved.texts.fr)).toBe(true);
    expect(hasOwnBannerText(saved.texts.de)).toBe(false);
    expect(hasOwnBannerText(undefined)).toBe(false);
  });

  it("shows the built-in English text as placeholders for English only", () => {
    expect(bannerPlaceholders("en")?.title).toBe("We use cookies");
    expect(bannerPlaceholders("fr")).toBeNull();
  });

  it("accepts site paths and http(s) links only", () => {
    expect(isValidPolicyUrl("")).toBe(true);
    expect(isValidPolicyUrl("/privacy")).toBe(true);
    expect(isValidPolicyUrl("https://example.com/privacy")).toBe(true);
    expect(isValidPolicyUrl("//evil.example")).toBe(false);
    expect(isValidPolicyUrl("javascript:alert(1)")).toBe(false);
    expect(isValidPolicyUrl("privacy")).toBe(false);
  });
});
