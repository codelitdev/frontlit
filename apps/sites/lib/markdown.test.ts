import { describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({}));
vi.mock("./docs-tree", () => ({}));

const {
  buildLlmsLocaleTxt,
  buildLlmsTxt,
  notFoundMarkdown,
  plainTextSummary,
  tiptapToMarkdown,
} = await import("./markdown");

describe("buildLlmsTxt", () => {
  const settings = {
    title: "Acme",
    subtitle: "Widgets for everyone",
    canonicalHost: "acme.com",
    agentInstructions: "Use this site for questions about Acme widgets.",
  } as any;
  const item = (slug: string, title: string, excerpt: string | null = null) => ({
    documentId: slug,
    slug,
    title,
    excerpt,
  });
  const docs = [
    {
      sectionId: "s1",
      name: "Start",
      slug: "start",
      base: "/docs",
      items: [
        item("install", "Install", "Add the  SDK\nto your app."),
        item("secret", "Hidden page"),
      ],
    },
    {
      sectionId: "api:api",
      name: "API Reference",
      slug: "api",
      base: "/docs",
      items: [item("api/list-widgets", "List widgets")],
      api: {
        href: "/docs/api",
        groups: [
          { name: "Widgets", items: [item("api/list-widgets", "List widgets")] },
        ],
      },
    },
    {
      sectionId: null,
      name: "More",
      slug: null,
      base: "/docs",
      items: [item("faq", "FAQ")],
    },
  ] as any;
  const entries = [
    { kind: "page", path: "/fr", title: "Accueil", locale: "fr", lastmod: null },
    { kind: "page", path: "/", title: "Home", description: "Acme home", lastmod: null },
    {
      kind: "doc",
      path: "/fr/docs/installer",
      title: "Installer",
      locale: "fr",
      lastmod: null,
    },
    { kind: "doc", path: "/docs/install", title: "Install", lastmod: null },
    { kind: "doc", path: "/docs/faq", title: "FAQ", lastmod: null },
    { kind: "doc", path: "/docs/api", title: "Acme API", lastmod: null },
    {
      kind: "doc",
      path: "/docs/api/list-widgets",
      title: "List widgets",
      lastmod: null,
    },
    {
      kind: "blog",
      path: "/blog/hello",
      title: "Hello",
      description: "First post",
      lastmod: null,
    },
    { kind: "changelog", path: "/changelog", title: "Changelog", lastmod: null },
  ] as any;

  it("leads with instructions and docs, and links the API and translations out", () => {
    expect(buildLlmsTxt(settings, entries, docs)).toBe(`# Acme

> Widgets for everyone

## Agent instructions

Use this site for questions about Acme widgets.

## Docs: Start

- [Install](https://acme.com/docs/install.md): Add the SDK to your app.

## Docs: More

- [FAQ](https://acme.com/docs/faq.md)

## API reference

- [Acme API](https://acme.com/docs/api.md): Every endpoint (1), grouped by Widgets
- [OpenAPI spec](https://acme.com/openapi.json)

## Pages

- [Home](https://acme.com/index.md): Acme home

## Blog

- [Hello](https://acme.com/blog/hello.md): First post

## Changelog

- [Changelog](https://acme.com/changelog.md)

## Translations

- [Français](https://acme.com/llms/fr.txt): 1 doc and 1 page in Français
`);
  });

  it("titles a site without sections plain Docs and cuts long descriptions", () => {
    const text = buildLlmsTxt(
      settings,
      [{ kind: "doc", path: "/docs/faq", title: "FAQ", lastmod: null }],
      [{ ...docs[2], items: [item("faq", "FAQ", "x".repeat(300))] }],
    );
    expect(text).toContain("## Docs\n");
    expect(text).toContain(`: ${"x".repeat(199)}…\n`);
  });

  it("lists a path once when a builder page sits on the changelog", () => {
    const text = buildLlmsTxt(
      settings,
      [
        { kind: "page", path: "/changelog", title: "Changelog", lastmod: null },
        { kind: "changelog", path: "/changelog", title: "Changelog", lastmod: null },
      ],
      [],
    );
    expect(text.match(/changelog\.md/g)).toHaveLength(1);
    expect(text).not.toContain("## Changelog");
  });

  it("omits empty sections, and lists nothing when the sitemap is empty", () => {
    expect(buildLlmsTxt({ ...settings, agentInstructions: null }, [], docs)).toBe(
      "# Acme\n\n> Widgets for everyone\n",
    );
  });
});

describe("buildLlmsLocaleTxt", () => {
  const settings = { title: "Acme", canonicalHost: "acme.com" } as any;
  const entries = [
    { kind: "page", path: "/fr", title: "Accueil", locale: "fr", lastmod: null },
    {
      kind: "doc",
      path: "/fr/docs/installer",
      title: "Installer",
      locale: "fr",
      lastmod: null,
    },
    { kind: "doc", path: "/docs/install", title: "Install", lastmod: null },
  ] as any;
  const docs = [
    {
      sectionId: "s1",
      name: "Démarrer",
      slug: "start",
      base: "/fr/docs",
      items: [
        {
          documentId: "1",
          slug: "installer",
          title: "Installer",
          excerpt: "Ajouter le SDK.",
        },
        // Untranslated: shown in the nav as a fallback, not in the sitemap.
        { documentId: "2", slug: "faq", title: "FAQ", excerpt: null },
      ],
    },
  ] as any;

  it("lists one language's docs and pages", () => {
    expect(buildLlmsLocaleTxt(settings, entries, "fr", docs)).toBe(`# Acme (Français)

> Pages and docs in Français. The main index is https://acme.com/llms.txt.

## Docs: Démarrer

- [Installer](https://acme.com/fr/docs/installer.md): Ajouter le SDK.

## Pages

- [Accueil](https://acme.com/fr.md)
`);
  });

  it("is null for a language with nothing public", () => {
    expect(buildLlmsLocaleTxt(settings, entries, "de", docs)).toBeNull();
  });
});

describe("markdown bodies", () => {
  it("links a missing page to the site indexes", () => {
    const body = notFoundMarkdown("/nope");
    expect(body).toContain("/llms.txt");
    expect(body).toContain("/sitemap.xml");
    expect(body.length).toBeGreaterThan(20);
  });

  it("serializes TipTap content", () => {
    expect(
      tiptapToMarkdown({
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Setup" }],
          },
          { type: "paragraph", content: [{ type: "text", text: "Install it." }] },
        ],
      }),
    ).toBe("## Setup\n\nInstall it.");
  });
});

describe("plainTextSummary", () => {
  const doc = (text: string) => ({
    type: "doc",
    content: [
      { type: "heading", content: [{ type: "text", text: "Added" }] },
      { type: "paragraph", content: [{ type: "text", text }] },
    ],
  });

  it("flattens a TipTap body to one line", () => {
    expect(plainTextSummary(doc("Dark mode."))).toBe("Added Dark mode.");
  });

  it("truncates long bodies with an ellipsis", () => {
    const summary = plainTextSummary(doc("x".repeat(400)), 20);
    expect(summary).toHaveLength(20);
    expect(summary.endsWith("…")).toBe(true);
  });

  it("returns an empty string for empty content", () => {
    expect(plainTextSummary(null)).toBe("");
  });
});
