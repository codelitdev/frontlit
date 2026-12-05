import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam } from "../test/db";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));

import { eq } from "drizzle-orm";
import { db } from "../db/client";
import {
  documentationGitBindings,
  pages as pagesTable,
  teamSettings,
} from "../db/schema";
import type { GitTreeEntry } from "../documentation/github/importer";
import {
  createPagesRelease,
  importPagesTree,
  PagesImportError,
  pagesSourceKey,
} from "./git-import";
import { exportPagesFiles } from "./git-export";
import { activateRelease, getActiveRelease } from "./releases";
import {
  createPageTranslation,
  getPublishedPageBySlug,
  listPages,
  publishPage,
  updatePage,
} from "./queries";
import { seedStandardPages } from "./seed";
import {
  getSiteLanguages,
  languagesFile,
  SiteLanguagesError,
  updateSiteLanguages,
} from "../site/languages";
import { checkDocsLanguages } from "../documentation/github/worker";

// Pages i18n PRD phase 2: translations and per-language chrome from Git.

function repo(files: Record<string, string>) {
  const blobs = new Map<string, Uint8Array>();
  const entries: GitTreeEntry[] = [];
  const dirs = new Set<string>();
  for (const [path, text] of Object.entries(files)) {
    const sha = `${path.replace(/[^a-z0-9]/gi, "")}-${text.length}`;
    blobs.set(sha, new TextEncoder().encode(text));
    entries.push({ path, mode: "100644", type: "blob", sha, size: text.length });
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  for (const dir of dirs)
    entries.push({
      path: dir,
      mode: "040000",
      type: "tree",
      // Changes with the files below it, like a real tree SHA.
      sha: `tree-${dir}-${Object.entries(files)
        .filter(([path]) => path.startsWith(`${dir}/`))
        .map(([path, text]) => `${path}${text.length}`)
        .join()}`,
    });
  return { entries, readBlob: async (sha: string) => blobs.get(sha)! };
}

const page = (title: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    title,
    description: "D",
    layout: [{ name: "hero", settings: { title } }],
    ...extra,
  });

const site = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ defaultLocale: "en", locales: ["fr"], ...extra });

async function importRepo(teamId: string, files: Record<string, string>) {
  const { entries, readBlob } = repo(files);
  return importPagesTree({
    teamId,
    commitSha: "a".repeat(40),
    directory: "frontlit/pages",
    entries,
    readBlob,
    uploadAsset: async (_bytes, fileName) => `https://cdn.test/${fileName}`,
  });
}

async function sync(teamId: string, files: Record<string, string>) {
  const release = await createPagesRelease(teamId, await importRepo(teamId, files));
  await activateRelease(db as any, release);
  return release;
}

async function codes(teamId: string, files: Record<string, string>) {
  try {
    await importRepo(teamId, files);
  } catch (error) {
    if (error instanceof PagesImportError)
      return error.diagnostics.map((d) => [d.code, d.file, d.fieldPath ?? null]);
    throw error;
  }
  throw new Error("expected PagesImportError");
}

const heroTitle = (layout: any[] | undefined) =>
  layout?.find((block) => block.name === "hero")?.settings?.title;
const footerOf = (layout: any[] | undefined) =>
  layout?.find((block) => block.name === "footer")?.settings;

const base = {
  "frontlit/site.json": site({ footer: { copyrightText: "Acme" } }),
  "frontlit/site.fr.json": JSON.stringify({ footer: { copyrightText: "Acme FR" } }),
  "frontlit/pages/index.json": page("Home"),
  "frontlit/pages/pricing.json": page("Pricing"),
  "frontlit/pages/fr/pricing.json": page("Tarifs"),
};

describe("pages from Git: translations (pages i18n PRD P8)", () => {
  let teamId: string;
  beforeEach(async () => {
    teamId = (await seedTeam(db as any)).team.id;
  });

  it("reads language folders and site.<locale>.json", async () => {
    const manifest = await importRepo(teamId, base);
    expect(manifest.languages).toEqual({
      declared: true,
      defaultLocale: "en",
      locales: ["fr"],
    });
    expect(manifest.pages.map((p) => [p.path, p.slug, p.locale]).sort()).toEqual([
      ["frontlit/pages/fr/pricing.json", "pricing", "fr"],
      ["frontlit/pages/index.json", "", null],
      ["frontlit/pages/pricing.json", "pricing", null],
    ]);
    expect(manifest.localizedSite).toEqual({
      fr: { footer: { copyrightText: "Acme FR" } },
    });
  });

  it("publishes translations with their language's chrome and sets the languages", async () => {
    await sync(teamId, base);
    expect(await getSiteLanguages(teamId)).toEqual({
      defaultLocale: "en",
      locales: ["fr"],
    });
    const fr = await getPublishedPageBySlug(teamId, "pricing", null, "fr");
    expect(heroTitle(fr?.layout)).toBe("Tarifs");
    expect(footerOf(fr?.layout)).toMatchObject({ copyrightText: "Acme FR" });
    const en = await getPublishedPageBySlug(teamId, "pricing");
    expect(heroTitle(en?.layout)).toBe("Pricing");
    expect(footerOf(en?.layout)).toMatchObject({ copyrightText: "Acme" });

    const rows = await db.query.pages.findMany({
      where: eq(pagesTable.teamId, teamId),
    });
    const source = rows.find((row) => row.slug === "pricing" && !row.locale)!;
    const translation = rows.find(
      (row) => row.slug === "pricing" && row.locale === "fr",
    )!;
    expect(translation.translationOf).toBe(source.id);
    expect(translation.name).toBe(source.name);
    const settings = await db.query.teamSettings.findFirst({
      where: eq(teamSettings.teamId, teamId),
    });
    expect(settings?.draftLocalizedWidgets.fr?.footer?.settings).toMatchObject({
      copyrightText: "Acme FR",
    });
    const listed = (await listPages({ teamId })).find((p) => p.slug === "pricing")!;
    expect(listed.translations).toEqual([
      expect.objectContaining({ locale: "fr", status: "published", outdated: false }),
    ]);
  });

  it("flags a translation outdated when only its source changes, until its file changes", async () => {
    await sync(teamId, base);
    const outdated = async () =>
      (await listPages({ teamId })).find((p) => p.slug === "pricing")!.translations[0]
        .outdated;
    await sync(teamId, { ...base, "frontlit/pages/pricing.json": page("Pricing v2") });
    expect(await outdated()).toBe(true);
    // An unrelated push keeps it outdated.
    await sync(teamId, {
      ...base,
      "frontlit/pages/pricing.json": page("Pricing v2"),
      "frontlit/pages/index.json": page("Home v2"),
    });
    expect(await outdated()).toBe(true);
    await sync(teamId, {
      ...base,
      "frontlit/pages/pricing.json": page("Pricing v2"),
      "frontlit/pages/index.json": page("Home v2"),
      "frontlit/pages/fr/pricing.json": page("Tarifs v2"),
    });
    expect(await outdated()).toBe(false);
  });

  it("rejects files that don't fit the language list", async () => {
    expect(
      await codes(teamId, {
        "frontlit/site.json": site({
          locales: ["fr", "xx"],
          redirects: [{ from: "/fr/old", to: "/pricing" }],
        }),
        "frontlit/site.fr.json": JSON.stringify({ theme: {}, footer: {} }),
        "frontlit/site.de.json": JSON.stringify({ footer: {} }),
        "frontlit/pages/pricing.json": page("Pricing"),
        "frontlit/pages/hidden.json": page("Hidden", { published: false }),
        "frontlit/pages/fr/about.json": page("À propos"),
        "frontlit/pages/fr/blog.json": page("Blog"),
        "frontlit/pages/fr/hidden.json": page("Caché"),
        "frontlit/pages/fr/deep/x.json": page("X"),
        "frontlit/pages/de/pricing.json": page("Preise"),
        "frontlit/pages/en/pricing.json": page("Pricing"),
        "frontlit/pages/misc/pricing.json": page("Pricing"),
      }),
    ).toEqual(
      expect.arrayContaining([
        ["INVALID_LOCALE", "frontlit/site.json", "/locales/1"],
        ["INVALID_REDIRECT", "frontlit/site.json", "/redirects/0/from"],
        ["FIELD_NOT_TRANSLATABLE", "frontlit/site.fr.json", "/theme"],
        ["INVALID_LOCALE", "frontlit/site.de.json", null],
        ["ORPHAN_TRANSLATION", "frontlit/pages/fr/about.json", null],
        ["NOT_TRANSLATABLE", "frontlit/pages/fr/blog.json", null],
        [
          "TRANSLATION_SOURCE_NOT_PUBLISHED",
          "frontlit/pages/fr/hidden.json",
          "/published",
        ],
        ["NESTED_PAGES", "frontlit/pages/fr/deep", null],
        ["INVALID_LOCALE", "frontlit/pages/de", null],
        ["INVALID_LOCALE", "frontlit/pages/en", null],
        ["NESTED_PAGES", "frontlit/pages/misc", null],
      ]),
    );
  });

  it("treats every subfolder as nested pages when site.json declares no languages", async () => {
    expect(
      await codes(teamId, {
        "frontlit/pages/pricing.json": page("Pricing"),
        "frontlit/pages/fr/pricing.json": page("Tarifs"),
      }),
    ).toEqual([["INVALID_LOCALE", "frontlit/pages/fr", null]]);
  });

  it("keys the source by site.<locale>.json too", () => {
    const { entries } = repo({
      "x/pages/a.json": "{}",
      "x/site.json": "{}",
      "x/site.fr.json": "{}",
    });
    expect(pagesSourceKey(entries, "x/pages")).toMatch(/:fr=/);
  });

  it("exports builder translations and re-imports them unchanged", async () => {
    await seedStandardPages(teamId);
    await updateSiteLanguages(teamId, { locales: ["fr"] });
    const home = (await listPages({ teamId })).find((p) => p.slug === "")!;
    const fr = await createPageTranslation({
      teamId,
      sourcePageId: home.pageId,
      locale: "fr",
    });
    const draft = fr!.draftLayout.map((block: any) =>
      block.name === "footer"
        ? { ...block, settings: { ...block.settings, copyrightText: "Acme FR" } }
        : block,
    );
    await updatePage(teamId, fr!.pageId, {
      layout: draft,
      expectedDraftVersion: fr!.draftVersion,
    } as any);
    await publishPage(teamId, fr!.pageId);
    const before = (await getActiveRelease(teamId))!;
    expect(before.site.locales?.fr?.footer).toMatchObject({ copyrightText: "Acme FR" });

    const files = await exportPagesFiles(teamId, "frontlit/pages");
    const paths = files.map((f) => f.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "frontlit/pages/index.json",
        "frontlit/pages/fr/index.json",
        "frontlit/site.json",
        "frontlit/site.fr.json",
      ]),
    );
    expect(
      JSON.parse(files.find((f) => f.path === "frontlit/site.json")!.content),
    ).toMatchObject({
      defaultLocale: "en",
      locales: ["fr"],
    });

    await sync(teamId, Object.fromEntries(files.map((f) => [f.path, f.content])));
    const after = (await getActiveRelease(teamId))!;
    const revisions = (r: typeof before) =>
      Object.fromEntries(
        r.pages.map((p) => [`${p.locale ?? ""}:${p.slug}`, p.revision.hash]),
      );
    expect(revisions(after)).toEqual(revisions(before));
    expect(after.site.locales).toEqual(before.site.locales);
    expect(await exportPagesFiles(teamId, "frontlit/pages")).toEqual(files);
  });
});

describe("languages owned by the repository", () => {
  let teamId: string;
  beforeEach(async () => {
    teamId = (await seedTeam(db as any)).team.id;
  });

  async function connect(pagesDirectory: string | null) {
    await db.insert(documentationGitBindings).values({
      teamId,
      installationId: "1",
      repositoryId: "2",
      ownerId: "3",
      ownerLogin: "acme",
      repositoryName: "site",
      repositoryPrivate: true,
      branch: "main",
      directory: "frontlit/docs",
      pagesDirectory,
      docsEnabled: false,
      status: "connected",
      grantActorAccountId: "account",
      grantGithubUserId: "4",
      repositoryAdminVerified: true,
      capabilities: { read: true, proposals: true, directCommit: false },
    });
  }

  it("locks the admin list while site.json declares it", async () => {
    expect(await languagesFile(teamId)).toBeNull();
    await connect("frontlit/pages");
    expect(await languagesFile(teamId)).toBe("frontlit/site.json");
    await expect(
      updateSiteLanguages(teamId, { locales: ["fr"] }),
    ).rejects.toBeInstanceOf(SiteLanguagesError);
  });

  it("requires docs' _sections.json to match site.json", async () => {
    await updateSiteLanguages(teamId, { locales: ["fr"] });
    await expect(
      checkDocsLanguages(
        teamId,
        "docs",
        { defaultLocale: "en", locales: ["fr"] },
        null,
      ),
    ).resolves.toBeUndefined();
    await expect(checkDocsLanguages(teamId, "docs", {}, null)).resolves.toBeUndefined();
    await expect(
      checkDocsLanguages(teamId, "docs", { locales: ["fr", "de"] }, null),
    ).rejects.toMatchObject({
      diagnostics: [
        expect.objectContaining({
          code: "LOCALES_MISMATCH",
          file: "docs/_sections.json",
        }),
      ],
    });
    // The pages manifest of the same commit wins over stored languages.
    const manifest = await importRepo(teamId, {
      "frontlit/site.json": site({ locales: ["fr", "de"] }),
      "frontlit/pages/index.json": page("Home"),
    });
    await expect(
      checkDocsLanguages(teamId, "docs", { locales: ["de", "fr"] }, manifest),
    ).resolves.toBeUndefined();
  });
});
