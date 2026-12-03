import { describe, expect, it } from "vitest";
import { buildSitemapXml } from "./sitemap";

describe("buildSitemapXml", () => {
  it("builds absolute URLs on the canonical host with lastmod", () => {
    const xml = buildSitemapXml("acme.frontlit.app", [
      { path: "/", lastmod: "2026-01-01T00:00:00.000Z" },
      { path: "/blog/hello", lastmod: null },
    ]);

    expect(xml).toContain(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    );
    expect(xml).toContain("<loc>https://acme.frontlit.app/</loc>");
    expect(xml).toContain("<lastmod>2026-01-01T00:00:00.000Z</lastmod>");
    expect(xml).toContain("<loc>https://acme.frontlit.app/blog/hello</loc>");
  });

  it("escapes XML characters in URLs", () => {
    const xml = buildSitemapXml("acme.frontlit.app", [{ path: "/search?a=1&b=2" }]);
    expect(xml).toContain("<loc>https://acme.frontlit.app/search?a=1&amp;b=2</loc>");
  });

  it("lists each language version as an hreflang alternate (docs i18n D8)", () => {
    const xml = buildSitemapXml("acme.frontlit.app", [
      {
        path: "/fr/docs/demarrage",
        alternates: {
          en: "/docs/getting-started",
          fr: "/fr/docs/demarrage",
          "x-default": "/docs/getting-started",
        },
      },
    ]);
    expect(xml).toContain(
      '<xhtml:link rel="alternate" hreflang="fr" href="https://acme.frontlit.app/fr/docs/demarrage"/>',
    );
    expect(xml).toContain(
      '<xhtml:link rel="alternate" hreflang="x-default" href="https://acme.frontlit.app/docs/getting-started"/>',
    );
  });
});
