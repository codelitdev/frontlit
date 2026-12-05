import { describe, expect, it } from "vitest";
import { DOCS_LOCALES } from "@frontlit/api-contract";
import { defaultPageBuilderLabels } from "@frontlit/page-builder/components";
import { CONSENT_LOCALES, consentStrings, pageLocale } from "./consent-locale";

const KEYS = Object.keys(consentStrings("en").labels) as Array<
  keyof ReturnType<typeof consentStrings>["labels"]
>;

describe("built-in banner words", () => {
  it("covers every site language with every consent label", () => {
    expect(CONSENT_LOCALES.sort()).toEqual(DOCS_LOCALES.map((l) => l.code).sort());
    for (const locale of CONSENT_LOCALES) {
      const { labels, site } = consentStrings(locale);
      expect(Object.keys(labels).sort()).toEqual([...KEYS].sort());
      for (const key of KEYS) {
        const value = labels[key];
        if (typeof value === "function") {
          expect(value("Google Analytics")).toContain("Google Analytics");
        } else {
          expect(value.trim()).not.toBe("");
        }
      }
      for (const value of Object.values(site)) expect(value.trim()).not.toBe("");
    }
  });

  it("matches the page-builder's English defaults", () => {
    const { labels } = consentStrings("en");
    for (const key of KEYS) {
      if (key === "servicesUsed") continue;
      expect(labels[key]).toBe(defaultPageBuilderLabels[key]);
    }
    expect(labels.servicesUsed("GA")).toBe(defaultPageBuilderLabels.servicesUsed("GA"));
  });

  it("translates every language, with equal-weight accept and reject", () => {
    for (const locale of CONSENT_LOCALES.filter((code) => code !== "en")) {
      const { labels } = consentStrings(locale);
      expect(labels.cookieBannerTitle).not.toBe(
        consentStrings("en").labels.cookieBannerTitle,
      );
      expect(labels.acceptAll).not.toBe(labels.rejectAll);
    }
    expect(consentStrings("fr").labels.rejectAll).toBe("Tout refuser");
    expect(consentStrings("de").labels.acceptAll).toBe("Alle akzeptieren");
  });

  it("accepts any spelling and falls back to English", () => {
    expect(consentStrings("pt_br").labels.acceptAll).toBe("Aceitar todos");
    expect(consentStrings("zh").labels.acceptAll).toBe("全部接受");
    expect(consentStrings("xx")).toBe(consentStrings("en"));
    expect(consentStrings(null)).toBe(consentStrings("en"));
  });
});

describe("pageLocale", () => {
  const site = { defaultLocale: "en", locales: ["fr", "pt-BR"] };

  it("reads a translation language from the first path segment", () => {
    expect(pageLocale("/fr", site)).toBe("fr");
    expect(pageLocale("/fr/pricing", site)).toBe("fr");
    expect(pageLocale("/fr/docs/start", site)).toBe("fr");
    expect(pageLocale("/pt-br/pricing", site)).toBe("pt-BR");
  });

  it("uses the default language everywhere else", () => {
    for (const path of [
      "/",
      "/pricing",
      "/docs/fr",
      "/de/pricing",
      "/FR/x",
      "/zh/x",
      "",
      null,
    ]) {
      expect(pageLocale(path, site)).toBe("en");
    }
    expect(pageLocale("/", { defaultLocale: "de", locales: ["fr"] })).toBe("de");
    expect(pageLocale("/fr", { defaultLocale: "fr", locales: [] })).toBe("fr");
    expect(pageLocale("/x", {})).toBe("en");
  });

  it("ignores the internal rewrite prefix", () => {
    expect(pageLocale("/sites/team_1/localized/fr/pricing", site)).toBe("fr");
    expect(pageLocale("/sites/team_1/pricing", site)).toBe("en");
  });
});
