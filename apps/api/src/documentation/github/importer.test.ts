import { describe, expect, it } from "vitest";
import { importDocumentationTree, type GitTreeEntry } from "./importer";

const sha = "a".repeat(40);
async function fixture(
  files: Record<string, string | Uint8Array>,
  entries: GitTreeEntry[] = [],
) {
  const blobs = new Map<string, Uint8Array>();
  const tree: GitTreeEntry[] = [{ path: "docs", mode: "040000", type: "tree", sha }];
  for (const [path, value] of Object.entries(files)) {
    const id = (tree.length + 1).toString(16).padStart(40, "0");
    const data = typeof value === "string" ? new TextEncoder().encode(value) : value;
    blobs.set(id, data);
    tree.push({
      path: `docs/${path}`,
      mode: "100644",
      type: "blob",
      sha: id,
      size: data.length,
    });
  }
  return importDocumentationTree({
    commitSha: sha,
    directory: "docs/",
    entries: [...tree, ...entries],
    readBlob: async (id) => {
      const data = blobs.get(id);
      if (!data) throw Error("missing");
      return data;
    },
  });
}
const md = (fields = "", body = "# Heading\n\nSafe content.\n") =>
  `---\ntitle: Guide\n${fields}---\n\n${body}`;
describe("immutable Git documentation manifest", () => {
  it("imports more than 500 managed files completely and rejects its explicit file limit (V27)", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 501 }, (_, i) => [
        `guide-${i.toString().padStart(4, "0")}.md`,
        md(),
      ]),
    );
    const manifest = await fixture(files);
    expect(manifest.docs).toHaveLength(501);
    expect(new Set(manifest.docs.map((doc) => doc.sourcePath)).size).toBe(501);
    expect(manifest.docs[500]).toMatchObject({
      sourcePath: "docs/guide-0500.md",
      route: "/docs/guide-0500",
    });
    const oversized = Object.fromEntries(
      Array.from({ length: 1001 }, (_, i) => [`guide-${i}.md`, md()]),
    );
    await expect(fixture(oversized)).rejects.toMatchObject({
      diagnostics: [expect.objectContaining({ code: "CANDIDATE_LIMIT" })],
    });
  });
  it("derives deep routes, flat Sections, root index, defaults and inert unknown metadata", async () => {
    const manifest = await fixture({
      "a/b/c/intro.md": md("custom:\n  labels: [one, two]\n"),
      "index.md": md(),
      "a/index.md": md(),
      "private.md": md("published: false\nindexable: false\n"),
    });
    expect(manifest.docs.map((d) => d.route)).toEqual([
      "/docs/a/b/c/intro",
      "/docs/a",
      "/docs/index",
      "/docs/private",
    ]);
    expect(manifest.sections).toEqual([{ folder: "a", name: "a", order: 0 }]);
    expect(manifest.docs[0].frontmatter.custom).toEqual({ labels: ["one", "two"] });
    expect(manifest.docs[0].markdown).toContain("labels: [one, two]");
    expect(manifest.docs[3]).toMatchObject({ published: false, indexable: false });
    expect(manifest.docs[0]).toMatchObject({ published: true, indexable: true });
  });
  it("imports strict Section labels and empty Sections without generating nested Sections", async () => {
    const manifest = await fixture({
      "a/b/intro.md": md(),
      "_sections.json": JSON.stringify({
        version: 1,
        sections: [
          { folder: "empty", name: "Empty Section", order: -1 },
          { folder: "a", name: "Custom A", order: 20 },
        ],
      }),
    });
    expect(manifest.sections).toEqual([
      { folder: "empty", name: "Empty Section", order: -1 },
      { folder: "a", name: "Custom A", order: 20 },
    ]);
    for (const sections of [
      { version: 2, sections: [] },
      { version: 1, sections: [], extra: true },
      { version: 1, sections: [{ folder: "a/b", name: "A", order: 1 }] },
      {
        version: 1,
        sections: [
          { folder: "a", name: "A", order: 1 },
          { folder: "a", name: "B", order: 2 },
        ],
      },
    ]) {
      await expect(
        fixture({ "_sections.json": JSON.stringify(sections) }),
      ).rejects.toMatchObject({ diagnostics: [{ code: "INVALID_SECTIONS" }] });
    }
  });
  it("fails folder normalization collisions even when explicit slugs are distinct", async () => {
    await expect(
      fixture({
        "Support/one.md": md("slug: one\n"),
        "support/two.md": md("slug: two\n"),
      }),
    ).rejects.toMatchObject({ diagnostics: [{ code: "SECTION_COLLISION" }] });
    await expect(
      fixture({ "invalid_folder/one.md": md("slug: valid\n") }),
    ).rejects.toMatchObject({ diagnostics: [{ code: "INVALID_SLUG" }] });
  });
  it("rejects duplicate JSON metadata keys, including escaped keys", async () => {
    for (const text of [
      '{"version":1,"version":1,"sections":[]}',
      '{"version":1,"sections":[{"folder":"a","name":"A","na\\u006de":"B","order":1}]}',
    ]) {
      await expect(fixture({ "_sections.json": text })).rejects.toMatchObject({
        diagnostics: [{ code: "INVALID_SECTIONS" }],
      });
    }
  });
  it("allows verified complete directory deletion only after a prior populated import", async () => {
    const empty = {
      commitSha: sha,
      directory: "docs",
      entries: [],
      readBlob: async () => new Uint8Array(),
    };
    await expect(importDocumentationTree(empty)).rejects.toMatchObject({
      diagnostics: [{ code: "SOURCE_DIRECTORY_UNAVAILABLE" }],
    });
    expect(
      (await importDocumentationTree({ ...empty, previouslyPopulated: true })).docs,
    ).toEqual([]);
    await expect(
      importDocumentationTree({
        ...empty,
        previouslyPopulated: true,
        entries: [{ path: "docs", mode: "120000", type: "blob", sha }],
      }),
    ).rejects.toMatchObject({
      diagnostics: [{ code: "SOURCE_DIRECTORY_UNAVAILABLE" }],
    });
  });
  it("checks public collisions while preserving unpublished files for private import", async () => {
    await expect(
      fixture({ "one.md": md("slug: same\n"), "two.md": md("slug: same\n") }),
    ).rejects.toMatchObject({
      diagnostics: [{ code: "DUPLICATE_ROUTE", relatedFiles: ["docs/one.md"] }],
    });
    expect(
      (
        await fixture({
          "one.md": md("slug: same\n"),
          "two.md": md("slug: same\npublished: false\n"),
        })
      ).docs,
    ).toHaveLength(2);
    await expect(
      fixture({ "private.md": md("published: false\n", "<script>bad()</script>") }),
    ).rejects.toMatchObject({ name: "DocsContentError" });
  });
  it("distinguishes deliberate complete emptiness from missing directories, MDX and truncated resources", async () => {
    expect((await fixture({ "README.txt": "unrelated" })).docs).toEqual([]);
    await expect(fixture({ "only.mdx": "# Hidden" })).rejects.toMatchObject({
      diagnostics: [{ code: "UNSUPPORTED_NODE" }],
    });
    await expect(
      importDocumentationTree({
        commitSha: sha,
        directory: "missing",
        entries: [],
        readBlob: async () => new Uint8Array(),
      }),
    ).rejects.toMatchObject({
      diagnostics: [{ code: "SOURCE_DIRECTORY_UNAVAILABLE" }],
    });
    await expect(
      fixture({}, [{ path: "docs/link", type: "blob", mode: "120000", sha }]),
    ).rejects.toMatchObject({ diagnostics: [{ code: "INVALID_REFERENCE" }] });
    await expect(
      fixture({}, [{ path: "docs/module", type: "commit", mode: "160000", sha }]),
    ).rejects.toMatchObject({ diagnostics: [{ code: "INVALID_REFERENCE" }] });
  });
  it("reports every broken page in one pass, each with its file and line", async () => {
    await expect(
      fixture({
        "a-list.md": md("", "- 1. Step\n"),
        "b-fine.md": md(),
        "c-html.md": md("", "Intro\n\n<script>bad()</script>\n"),
        "d-frontmatter.md": "---\ndescription: no title\n---\n\nBody\n",
        "e-one.md": md("slug: same\n"),
        "f-two.md": md("slug: same\n"),
      }),
    ).rejects.toMatchObject({
      name: "DocsContentError",
      diagnostics: [
        { code: "INVALID_DOCUMENT", file: "docs/a-list.md", line: 5 },
        { code: "UNSUPPORTED_NODE", file: "docs/c-html.md", line: 7 },
        { code: "INVALID_FRONTMATTER", file: "docs/d-frontmatter.md" },
        {
          code: "DUPLICATE_ROUTE",
          file: "docs/f-two.md",
          relatedFiles: ["docs/e-one.md"],
        },
      ],
    });
  });
  it("rejects path traversal, non-UTF8 and binary referenced images", async () => {
    await expect(fixture({ "../escape.md": md() })).rejects.toMatchObject({
      diagnostics: [{ code: "INVALID_REFERENCE" }],
    });
    await expect(
      fixture({ "bad.md": new Uint8Array([0xff, 0xfe]) }),
    ).rejects.toMatchObject({ diagnostics: [{ code: "UNMANAGED_BINARY" }] });
    await expect(
      fixture({ "bad.md": md("", "![local](image.png)") }),
    ).rejects.toMatchObject({ diagnostics: [{ code: "UNMANAGED_BINARY" }] });
  });
  describe("translations (docs i18n PRD D6, I13, I14, I19)", () => {
    const sections = (extra: object) =>
      JSON.stringify({
        version: 1,
        sections: [
          {
            folder: "support",
            name: "Support",
            order: 0,
            labels: { fr: "Assistance" },
          },
        ],
        ...extra,
      });
    it("pairs folder and suffix translations of declared locales with their sources", async () => {
      const manifest = await fixture({
        "_sections.json": sections({ defaultLocale: "en", locales: ["fr", "pt_BR"] }),
        "x.md": md("nav_order: 3\n"),
        "fr/x.md": md("description: En français\nnav_order: 9\n"),
        "support/z.md": md("slug: zed\n"),
        "support/z.fr.md": md(),
        "pt-BR/support/z.md": md("slug: zed-br\n"),
      });
      expect(manifest).toMatchObject({ defaultLocale: "en", locales: ["fr", "pt-BR"] });
      expect(manifest.sections).toEqual([
        { folder: "support", name: "Support", order: 0, labels: { fr: "Assistance" } },
      ]);
      const by = Object.fromEntries(manifest.docs.map((d) => [d.sourcePath, d]));
      expect(by["docs/fr/x.md"]).toMatchObject({
        locale: "fr",
        translationOf: "docs/x.md",
        slug: "x",
        navOrder: 3,
        ownSlug: false,
      });
      // The source's own slug is the translation's route unless it sets one.
      expect(by["docs/support/z.fr.md"]).toMatchObject({
        locale: "fr",
        translationOf: "docs/support/z.md",
        slug: "zed",
        sectionSlug: "support",
      });
      expect(by["docs/pt-BR/support/z.md"]).toMatchObject({
        locale: "pt-BR",
        slug: "zed-br",
        ownSlug: true,
      });
      // Sources come first, so the sync stores them before their translations.
      expect(manifest.docs.map((d) => !!d.locale)).toEqual([
        false,
        false,
        true,
        true,
        true,
      ]);
    });
    it("reports orphan and duplicate translations", async () => {
      const failure = await fixture({
        "_sections.json": sections({ locales: ["fr"] }),
        "z.md": md(),
        "fr/y.md": md(),
        "fr/z.md": md(),
        "z.fr.md": md(),
      }).catch((error) => error);
      expect(failure.diagnostics.map((d: any) => [d.code, d.file]).sort()).toEqual([
        ["DUPLICATE_TRANSLATION", "docs/z.fr.md"],
        ["ORPHAN_TRANSLATION", "docs/fr/y.md"],
      ]);
    });
    it("keeps routes unique per language", async () => {
      const failure = await fixture({
        "_sections.json": sections({ locales: ["fr"] }),
        "a.md": md(),
        "b.md": md(),
        "fr/a.md": md(),
        "fr/b.md": md("slug: a\n"),
      }).catch((error) => error);
      expect(failure.diagnostics.map((d: any) => [d.code, d.file])).toEqual([
        ["DUPLICATE_ROUTE", "docs/fr/b.md"],
      ]);
      // The same slug in another language is fine.
      const manifest = await fixture({
        "_sections.json": sections({ locales: ["fr"] }),
        "a.md": md(),
        "b.md": md(),
        "fr/b.md": md("slug: b\n"),
      });
      expect(manifest.docs).toHaveLength(3);
    });
    it("leaves undeclared codes alone and rejects unsupported languages", async () => {
      const manifest = await fixture({ "fr/x.md": md(), "y.md": md() });
      expect(manifest.docs.every((d) => d.locale === null)).toBe(true);
      expect(manifest.sections.map((s) => s.folder)).toEqual(["fr"]);
      expect(manifest).not.toHaveProperty("locales");
      await expect(
        fixture({ "_sections.json": sections({ locales: ["xx"] }), "y.md": md() }),
      ).rejects.toMatchObject({
        diagnostics: [expect.objectContaining({ code: "INVALID_LOCALE" })],
      });
    });
  });
});
