import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { themes } from "../../primitives/themes";
import { FooterWidget } from "./widget";
import { parseSiteFile } from "../../schema/files";

const state = { theme: themes[0] };
const logo = "https://example.com/logo.png";
const pageData = { siteTitle: "Acme", siteLogoUrl: logo };

describe("footer logo and social links", () => {
  it("shows the Branding logo by default and hides it when switched off", () => {
    const render = (showLogo?: boolean) =>
      renderToStaticMarkup(
        <FooterWidget settings={{ showLogo }} state={state} pageData={pageData} />,
      );
    expect(render()).toContain(logo);
    const hidden = render(false);
    expect(hidden).not.toContain(logo);
    expect(hidden).toContain("Acme");
  });

  it("renders an icon link only for platforms with a URL", () => {
    for (const layout of ["columns", "centered", "minimal"] as const) {
      const html = renderToStaticMarkup(
        <FooterWidget
          settings={{
            layout,
            socials: { linkedin: "https://linkedin.com/company/acme", github: "" },
          }}
          state={state}
          pageData={pageData}
        />,
      );
      expect(html).toContain('href="https://linkedin.com/company/acme"');
      expect(html).toContain('aria-label="LinkedIn"');
      expect(html).not.toContain('aria-label="GitHub"');
    }
  });

  it("lists the site's languages, linking each to the current page", () => {
    const languageLinks = [
      { locale: "en", label: "English", href: "/pricing", current: false },
      { locale: "fr", label: "Français", href: "/fr/pricing", current: true },
    ];
    const render = (showLanguageSwitcher?: boolean, links = languageLinks) =>
      renderToStaticMarkup(
        <FooterWidget
          settings={{ showLanguageSwitcher }}
          state={state}
          pageData={{ ...pageData, languageLinks: links }}
        />,
      );
    const html = render();
    expect(html).toContain(
      'href="/fr/pricing" hrefLang="fr" lang="fr" aria-current="true"',
    );
    expect(html).toContain('<a href="/pricing" hrefLang="en" lang="en"');
    expect(render(false)).not.toContain("Français");
    expect(render(undefined, languageLinks.slice(1))).not.toContain("Français");
  });

  it("accepts showLogo and socials in site.json", () => {
    const footer = {
      showLogo: false,
      socials: { twitter: "https://x.com/acme", github: "" },
    };
    expect(parseSiteFile(JSON.stringify({ footer })).footer).toMatchObject(footer);
    expect(() =>
      parseSiteFile(
        JSON.stringify({ footer: { socials: { tiktok: "https://t.co" } } }),
      ),
    ).toThrow();
  });
});
