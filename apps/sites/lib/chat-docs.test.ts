import { describe, expect, it } from "vitest";
import {
  chatDocsNav,
  docsLinkTarget,
  docsPageHits,
  docsPageUrl,
  opensInDocsTab,
  searchSnippet,
  siteOriginFor,
  type DocsSearchHit,
} from "./chat-docs";
import type { DocsCollection } from "./docs-tree";

describe("chatDocsNav", () => {
  it("keeps docs Sections and leaves out the API reference and empty ones", () => {
    const collections: DocsCollection[] = [
      {
        sectionId: "s1",
        name: "Billing",
        slug: "billing",
        base: "/docs",
        items: [
          {
            documentId: "d1",
            slug: "refunds",
            title: "Refunds",
            excerpt: null,
          },
          { documentId: "d2", slug: "invoices", title: null, excerpt: null },
        ],
      },
      { sectionId: "s2", name: "Empty", slug: "empty", base: "/docs", items: [] },
      {
        sectionId: "api:api",
        name: "API Reference",
        slug: "api",
        base: "/docs",
        items: [{ documentId: "op", slug: "api/list", title: "List", excerpt: null }],
        api: { href: "/docs/api", groups: [] },
      },
    ];
    expect(chatDocsNav(collections)).toEqual([
      {
        name: "Billing",
        pages: [
          { slug: "refunds", title: "Refunds" },
          { slug: "invoices", title: "invoices" },
        ],
      },
    ]);
  });
});

describe("docsPageHits", () => {
  const hit = (over: Partial<DocsSearchHit>): DocsSearchHit => ({
    documentId: "d1",
    slug: "refunds",
    title: "Refunds",
    heading: null,
    anchor: null,
    content: "",
    ...over,
  });

  it("keeps one hit per docs page and drops other kinds", () => {
    const hits = docsPageHits([
      hit({}),
      hit({ heading: "Annual plans" }),
      hit({ kind: "blog", documentId: "b1" }),
      hit({ kind: "doc", documentId: "d2", slug: "invoices" }),
    ]);
    expect(hits.map((h) => h.documentId)).toEqual(["d1", "d2"]);
  });
});

describe("searchSnippet", () => {
  it("collapses whitespace and shortens long text", () => {
    expect(searchSnippet("a  b\n c")).toBe("a b c");
    expect(searchSnippet("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("docsLinkTarget", () => {
  const origin = "https://docs.example.com";
  const slugs = new Set(["refunds", "guides/setup"]);

  it("opens the team's docs pages in the widget, with their anchor", () => {
    expect(docsLinkTarget("/docs/refunds#annual-plans", origin, slugs)).toEqual({
      kind: "doc",
      slug: "refunds",
      anchor: "annual-plans",
    });
    expect(docsLinkTarget(`${origin}/docs/guides/setup`, origin, slugs)).toEqual({
      kind: "doc",
      slug: "guides/setup",
      anchor: null,
    });
  });

  it("scrolls for in-page anchors", () => {
    expect(docsLinkTarget("#monthly", origin, slugs)).toEqual({
      kind: "anchor",
      anchor: "monthly",
    });
  });

  it("sends everything else to a new tab", () => {
    expect(docsLinkTarget("/docs/unknown", origin, slugs).kind).toBe("external");
    expect(docsLinkTarget("/pricing", origin, slugs)).toEqual({
      kind: "external",
      href: `${origin}/pricing`,
    });
    expect(docsLinkTarget("https://other.com/docs/refunds", origin, slugs).kind).toBe(
      "external",
    );
  });
});

describe("docsPageUrl and siteOriginFor", () => {
  it("builds the page URL on the team's site", () => {
    expect(docsPageUrl("https://a.com", "guides/set up", "x y")).toBe(
      "https://a.com/docs/guides/set%20up#x%20y",
    );
  });

  it("follows the embed host's protocol and port", () => {
    expect(siteOriginFor("acme.localhost", "http://embed.localhost:3002")).toBe(
      "http://acme.localhost:3002",
    );
    expect(siteOriginFor("docs.acme.com", "https://embed.frontlit.app")).toBe(
      "https://docs.acme.com",
    );
  });
});

describe("opensInDocsTab", () => {
  it("opens doc citations in the widget and the rest in a new tab", () => {
    expect(opensInDocsTab({ kind: "doc" })).toBe(true);
    expect(opensInDocsTab({})).toBe(true);
    expect(opensInDocsTab({ kind: "blog" })).toBe(false);
    expect(opensInDocsTab({ kind: "api-operation" })).toBe(false);
    expect(opensInDocsTab({ kind: "doc", url: "https://example.com" })).toBe(false);
  });
});
