import {
  canonicalDocsLocale,
  docsLocaleSegment,
  gitSiteFolders,
  gitSiteRoot,
  isReservedPageSlug,
  UNTRANSLATED_PAGE_SLUGS,
} from "@frontlit/api-contract";
import path from "node:path/posix";
import { and, eq, isNull } from "drizzle-orm";
import { nextDraftVersion } from "../utils/draft-version";
import {
  parsePageFile,
  parseSiteFile,
  SchemaValidationError,
  type PageDocument,
  type SiteDocument,
} from "@frontlit/page-builder/schema";
import {
  diagnostic,
  DocsContentError,
  type DocsDiagnostic,
} from "@frontlit/text-editor/docs";
import { db } from "../db/client";
import {
  documentationGitBindings,
  gitAssets,
  pages,
  siteReleases,
  teamSettings,
  type PageRevisionContent,
  type SharedWidgetsRow,
  type SiteReleaseSnapshot,
} from "../db/schema";
import type { GitTreeEntry } from "../documentation/github/importer";
import { uploadMediaFile } from "../media/service";
import { getTeamSettings } from "../settings/queries";
import {
  activateRelease,
  ensureRevision,
  getActiveRelease,
  insertRelease,
  pageRevisionFile,
  draftLocalizedChrome,
  revisionDraftLayout,
  type ReleasePage,
} from "./releases";
import { writeSiteLanguages } from "../site/languages";
import { getStandardPageBySlug } from "./seed";
import {
  CONTENT_FEED_SOURCES,
  DATA_SLOT_WIDGET_NAME,
  pageRequiresFrontlitContentFeed,
} from "./shared-widgets";
import { slugify } from "../utils/slug";

export const DEFAULT_PAGES_DIRECTORY = "frontlit/pages";
export const PAGES_LIMITS = {
  files: 200,
  bytes: 2 * 1024 * 1024,
  assetBytes: 10 * 1024 * 1024,
};

/** All-or-nothing: any error-severity diagnostic fails the import. */
export class PagesImportError extends Error {
  constructor(readonly diagnostics: DocsDiagnostic[]) {
    super(diagnostics.map((d) => `${d.file ?? ""} ${d.message}`).join("\n"));
    this.name = "PagesImportError";
  }
}

const warning = (code: string, message: string, location: Partial<DocsDiagnostic>) => ({
  ...diagnostic(code, message, location),
  severity: "warning" as const,
  blocksSave: false,
  blocksPublish: false,
});

export interface ImportedPage {
  /** Repo path of the page file. */
  path: string;
  slug: string;
  name: string;
  published: boolean;
  document: PageDocument;
  /** A translation's language (`pages/<locale>/<slug>.json`); null on a
   * default-language page. */
  locale: string | null;
}

/** The languages `site.json` declares (pages i18n PRD P1). */
export interface DeclaredLanguages {
  /** False when site.json names neither field: one language, no translations. */
  declared: boolean;
  defaultLocale?: string;
  locales: string[];
}

export interface PagesManifest {
  commitSha: string;
  directory: string;
  /** The pages tree, `site.json` and each `site.<locale>.json` blob SHA;
   * unchanged key = nothing to do. */
  sourceKey: string;
  pages: ImportedPage[];
  site: SiteDocument | null;
  languages: DeclaredLanguages;
  /** Header and footer from each `site.<locale>.json`. */
  localizedSite: NonNullable<SiteReleaseSnapshot["locales"]>;
  /** Warnings only (errors throw). */
  diagnostics: DocsDiagnostic[];
}

export function normalizePagesDirectory(value: string | null | undefined): string {
  const trimmed = (value ?? DEFAULT_PAGES_DIRECTORY).trim().replace(/^\/+|\/+$/g, "");
  if (
    !trimmed ||
    trimmed.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new DocsContentError([
      diagnostic("INVALID_PAGES_DIRECTORY", "Choose a folder inside the repository."),
    ]);
  return trimmed;
}

/** Pages always sync from `<root>/pages` of the connection's site folder. */
export function pagesFolder(binding: { directory: string }) {
  return gitSiteFolders(gitSiteRoot(binding.directory)).pages;
}

/** `site.json` sits next to the pages folder: `frontlit/pages` → `frontlit/site.json`. */
export function siteFilePath(directory: string): string {
  const parent = path.dirname(directory);
  return parent === "." ? "site.json" : `${parent}/site.json`;
}

/** `site.<suffix>.json` files beside `site.json`, by suffix. Only suffixes
 * that name a supported language are a language's site file. */
export function siteLocaleFiles(entries: GitTreeEntry[], directory: string) {
  const parent = path.dirname(directory);
  const prefix = parent === "." ? "" : `${parent}/`;
  const files: { entry: GitTreeEntry; suffix: string }[] = [];
  for (const entry of entries) {
    if (entry.type !== "blob" || !entry.path.startsWith(prefix)) continue;
    const match = /^site\.([^./]+)\.json$/.exec(entry.path.slice(prefix.length));
    if (match) files.push({ entry, suffix: match[1] });
  }
  return files.sort((a, b) => a.entry.path.localeCompare(b.entry.path));
}

/** The subtree/blob SHAs a pages import depends on. */
export function pagesSourceKey(
  entries: GitTreeEntry[],
  directory: string,
): string | null {
  const tree = entries.find(
    (entry) => entry.path === directory && entry.type === "tree",
  );
  if (!tree) return null;
  const site = entries.find(
    (entry) => entry.path === siteFilePath(directory) && entry.type === "blob",
  );
  const localized = siteLocaleFiles(entries, directory).map(
    ({ entry, suffix }) => `:${suffix}=${entry.sha}`,
  );
  return `${tree.sha}:${site?.sha ?? ""}${localized.join("")}`;
}

/** Where a page's file lives: `pages/pricing.json`, or `pages/fr/pricing.json`
 * for a translation (pages i18n PRD P8). */
export function pageFilePath(directory: string, slug: string, locale?: string | null) {
  const folder = locale ? `${directory}/${docsLocaleSegment(locale)}` : directory;
  return `${folder}/${slug || "index"}.json`;
}

/** Where a language's header and footer live: `frontlit/site.fr.json`. */
export function siteLocaleFilePath(directory: string, locale: string): string {
  return siteFilePath(directory).replace(
    /site\.json$/,
    `site.${docsLocaleSegment(locale)}.json`,
  );
}

/** Canonical languages from site.json; unsupported codes are errors. */
function declaredLanguages(
  site: SiteDocument | null,
  sitePath: string,
  errors: DocsDiagnostic[],
): DeclaredLanguages {
  if (site?.defaultLocale === undefined && site?.locales === undefined)
    return { declared: false, locales: [] };
  const invalid = (code: string, fieldPath: string) =>
    errors.push(
      diagnostic("INVALID_LOCALE", `"${code}" is not a supported language.`, {
        file: sitePath,
        fieldPath,
      }),
    );
  let defaultLocale: string | undefined;
  if (site.defaultLocale !== undefined) {
    defaultLocale = canonicalDocsLocale(site.defaultLocale) ?? undefined;
    if (!defaultLocale) invalid(site.defaultLocale, "/defaultLocale");
  }
  const locales: string[] = [];
  (site.locales ?? []).forEach((code, index) => {
    const locale = canonicalDocsLocale(code);
    if (!locale) return invalid(code, `/locales/${index}`);
    if (locale !== (defaultLocale ?? "en") && !locales.includes(locale))
      locales.push(locale);
  });
  return { declared: true, defaultLocale, locales };
}

/** Fields only `site.json` may set; a language's file holds its chrome. */
const SITE_ONLY_FIELDS = [
  "defaultLocale",
  "locales",
  "theme",
  "redirects",
  "agentInstructions",
] as const;

/** `pricing.json` → `pricing`, `index.json` → `` (the homepage). */
export function slugForPageFile(fileName: string): string {
  const base = fileName.replace(/\.json$/, "");
  return base === "index" ? "" : base;
}

function displayName(slug: string, title?: string) {
  const standard = getStandardPageBySlug(slug);
  if (standard) return standard.name;
  const words = slug.replace(/-/g, " ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : (title ?? "Homepage");
}

const LINK_KEYS = new Set(["href", "buttonAction", "secondaryButtonAction", "ctaHref"]);

/** Every internal link in block settings (including Markdown links in rich
 * text), with its JSON pointer. */
function internalLinks(
  value: unknown,
  pointer: string,
  out: { href: string; pointer: string }[] = [],
) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => internalLinks(item, `${pointer}/${index}`, out));
  } else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.type === "link" && typeof (record.attrs as any)?.href === "string") {
      out.push({ href: (record.attrs as any).href, pointer });
    }
    for (const [key, nested] of Object.entries(record)) {
      if (LINK_KEYS.has(key) && typeof nested === "string") {
        out.push({ href: nested, pointer: `${pointer}/${key}` });
      } else {
        internalLinks(nested, `${pointer}/${key}`, out);
      }
    }
  }
  return out.filter(({ href }) => href.startsWith("/") && !href.startsWith("//"));
}

/** Routes a release serves beyond its pages: content feeds' children and
 * the site's own static routes. */
const DYNAMIC_PREFIXES = ["/blog/", "/docs/", "/changelog/", "/help/"];

export function routeExists(href: string, routes: Set<string>): boolean {
  const target = href.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (routes.has(target)) return true;
  if (DYNAMIC_PREFIXES.some((prefix) => target.startsWith(prefix))) return true;
  return isReservedPageSlug(target.slice(1));
}

/** Media objects (`{ url, alt? }`) anywhere in a document. */
export function mediaRefs(
  value: unknown,
  pointer: string,
  out: { media: { url: string }; pointer: string }[] = [],
) {
  if (Array.isArray(value))
    value.forEach((item, i) => mediaRefs(item, `${pointer}/${i}`, out));
  else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const [key, nested] of Object.entries(record)) {
      const next = `${pointer}/${key}`;
      if (
        (key === "media" || key === "socialImage") &&
        nested &&
        typeof (nested as any).url === "string"
      )
        out.push({ media: nested as { url: string }, pointer: next });
      else mediaRefs(nested, next, out);
    }
  }
  return out;
}

/** A repo-relative media URL as a repository path: relative to the file,
 * or to the repository root when it starts with "/". */
export function resolveRepoPath(file: string, url: string) {
  return url.startsWith("/")
    ? url.slice(1)
    : path.normalize(path.join(path.dirname(file), url));
}

export const isRepoPath = (url: string) =>
  !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("//");

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

/**
 * Reads `<directory>/*.json` (and `site.json` beside it) from a commit's
 * tree into a validated manifest. Repo-relative images are uploaded to
 * MediaLit (once per blob). Throws `PagesImportError` with every error.
 */
export async function importPagesTree(input: {
  teamId: string;
  commitSha: string;
  directory: string;
  entries: GitTreeEntry[];
  readBlob: (sha: string) => Promise<Uint8Array>;
  /** Uploads a repo image; injected in tests. */
  uploadAsset?: (
    bytes: Uint8Array,
    fileName: string,
    mimeType: string,
  ) => Promise<string>;
  /** Validate only: repo images are checked but not uploaded. */
  dryRun?: boolean;
}): Promise<PagesManifest> {
  const directory = normalizePagesDirectory(input.directory);
  const sourceKey = pagesSourceKey(input.entries, directory);
  if (!sourceKey)
    throw new PagesImportError([
      diagnostic(
        "PAGES_DIRECTORY_MISSING",
        `The folder ${directory}/ doesn't exist on this branch.`,
        {
          file: directory,
        },
      ),
    ]);
  const errors: DocsDiagnostic[] = [];
  const warnings: DocsDiagnostic[] = [];
  const decoder = new TextDecoder();
  const byPath = new Map(input.entries.map((entry) => [entry.path, entry]));
  const files = input.entries.filter((entry) => entry.path.startsWith(`${directory}/`));
  if (files.length > PAGES_LIMITS.files)
    throw new PagesImportError([
      diagnostic(
        "PAGES_LIMIT",
        `More than ${PAGES_LIMITS.files} files in ${directory}/.`,
      ),
    ]);

  // site.json first: its languages decide which subfolders are translations.
  let site: SiteDocument | null = null;
  const sitePath = siteFilePath(directory);
  const siteEntry = byPath.get(sitePath);
  const parseSite = async (file: string, sha: string) => {
    try {
      return parseSiteFile(decoder.decode(await input.readBlob(sha)));
    } catch (error) {
      if (!(error instanceof SchemaValidationError)) throw error;
      for (const d of error.diagnostics)
        errors.push(
          diagnostic("INVALID_SITE", d.message, {
            file,
            fieldPath: d.path,
            line: d.line,
            column: d.column,
          }),
        );
      return null;
    }
  };
  if (siteEntry?.type === "blob") site = await parseSite(sitePath, siteEntry.sha);
  const languages = declaredLanguages(site, sitePath, errors);
  const defaultLocale = languages.defaultLocale ?? "en";

  /** A pages subfolder's language, or null (with an error) when the folder
   * isn't a declared translation language. */
  const folderLocale = new Map<string, string | null>();
  const localeOfFolder = (folder: string) => {
    if (folderLocale.has(folder)) return folderLocale.get(folder)!;
    const file = `${directory}/${folder}`;
    const locale = canonicalDocsLocale(folder);
    let result: string | null = null;
    if (locale && languages.locales.includes(locale)) result = locale;
    else if (locale)
      errors.push(
        diagnostic(
          "INVALID_LOCALE",
          locale === defaultLocale
            ? `${folder}/ is the default language; its pages go directly in ${directory}/.`
            : `${folder}/ is a language folder, but "${locale}" isn't in site.json's "locales".`,
          { file },
        ),
      );
    else
      errors.push(
        diagnostic(
          "NESTED_PAGES",
          `Pages sit directly in ${directory}/, or in a language folder such as ${directory}/fr/.`,
          { file },
        ),
      );
    folderLocale.set(folder, result);
    return result;
  };

  const imported: ImportedPage[] = [];
  const fileRoutes = new Set<string>();
  const seen = new Set<string>();
  for (const entry of files) {
    const relative = entry.path.slice(directory.length + 1);
    if (entry.mode === "120000" || entry.type === "commit") {
      errors.push(
        diagnostic("UNSUPPORTED_ENTRY", "Symlinks and submodules aren't supported.", {
          file: entry.path,
        }),
      );
      continue;
    }
    const parts = relative.split("/");
    if (entry.type === "tree") {
      if (parts.length === 1) localeOfFolder(parts[0]);
      else if (localeOfFolder(parts[0]))
        errors.push(
          diagnostic(
            "NESTED_PAGES",
            "Translations sit directly in their language folder, e.g. fr/pricing.json.",
            { file: entry.path },
          ),
        );
      continue;
    }
    if (!relative.endsWith(".json") || entry.type !== "blob") continue;
    if (parts.length > 2) continue; // reported on the folder
    const locale = parts.length === 2 ? localeOfFolder(parts[0]) : null;
    if (parts.length === 2 && !locale) continue;
    const fileName = parts[parts.length - 1];
    const slug = slugForPageFile(fileName);
    if (slug && slugify(slug) !== slug) {
      errors.push(
        diagnostic(
          "INVALID_PAGE_PATH",
          "Page file names are lowercase letters, numbers and hyphens, e.g. pricing.json.",
          { file: entry.path },
        ),
      );
      continue;
    }
    if (isReservedPageSlug(slug)) {
      errors.push(
        diagnostic("RESERVED_ROUTE", `/${slug} is reserved by the site.`, {
          file: entry.path,
        }),
      );
      continue;
    }
    if (locale && UNTRANSLATED_PAGE_SLUGS.includes(slug)) {
      errors.push(
        diagnostic(
          "NOT_TRANSLATABLE",
          `/${slug} isn't translated as a page: blog, changelog and help desk stay in the default language, and docs translate in the docs folder.`,
          { file: entry.path },
        ),
      );
      continue;
    }
    const key = `${locale ?? ""}:${slug}`;
    if (seen.has(key)) {
      errors.push(
        diagnostic(
          "DUPLICATE_TRANSLATION",
          `Another file is already the ${locale} translation of /${slug}.`,
          { file: entry.path },
        ),
      );
      continue;
    }
    seen.add(key);
    if ((entry.size ?? 0) > PAGES_LIMITS.bytes) {
      errors.push(
        diagnostic("PAGE_TOO_LARGE", "Page files must be under 2 MB.", {
          file: entry.path,
        }),
      );
      continue;
    }
    // Counts as a route even if it fails to parse, so links to it don't
    // add noise to that file's own error.
    if (!locale) fileRoutes.add(slug ? `/${slug}` : "/");
    let document: PageDocument;
    try {
      document = parsePageFile(decoder.decode(await input.readBlob(entry.sha)));
    } catch (error) {
      if (!(error instanceof SchemaValidationError)) throw error;
      for (const d of error.diagnostics)
        errors.push(
          diagnostic("INVALID_PAGE", d.message, {
            file: entry.path,
            fieldPath: d.path,
            line: d.line,
            column: d.column,
          }),
        );
      continue;
    }
    const feeds = document.layout.filter(
      (block) => block.name === DATA_SLOT_WIDGET_NAME,
    );
    if (pageRequiresFrontlitContentFeed(slug) && feeds.length !== 1) {
      errors.push(
        diagnostic(
          "CONTENT_FEED_REQUIRED",
          `/${slug} needs exactly one { "name": "content-feed" } block.`,
          { file: entry.path, fieldPath: "/layout" },
        ),
      );
      continue;
    }
    if (!pageRequiresFrontlitContentFeed(slug) && feeds.length) {
      errors.push(
        diagnostic(
          "CONTENT_FEED_NOT_ALLOWED",
          "Only the blog, docs and changelog pages can have a content-feed block.",
          { file: entry.path, fieldPath: "/layout" },
        ),
      );
      continue;
    }
    for (const feed of feeds) {
      feed.settings = {
        slot: "content-feed",
        source: CONTENT_FEED_SOURCES[slug as keyof typeof CONTENT_FEED_SOURCES],
      };
    }
    const { published = true, ...content } = document;
    if (!content.description)
      warnings.push(
        warning(
          "SEO_DESCRIPTION_MISSING",
          "Add a description for search results and link previews.",
          { file: entry.path, fieldPath: "/description" },
        ),
      );
    if ((content.title?.length ?? 0) > 60)
      warnings.push(
        warning(
          "SEO_TITLE_LONG",
          "Titles over 60 characters get cut off in search results.",
          { file: entry.path, fieldPath: "/title" },
        ),
      );
    if ((content.description?.length ?? 0) > 160)
      warnings.push(
        warning(
          "SEO_DESCRIPTION_LONG",
          "Descriptions over 160 characters get cut off in search results.",
          { file: entry.path, fieldPath: "/description" },
        ),
      );
    imported.push({
      path: entry.path,
      slug,
      name: displayName(slug, content.title),
      published,
      document: content,
      locale,
    });
  }

  // A translation pairs with the default-language file of the same name, and
  // goes live only with it (PRD P2, P8).
  const sourcePages = new Map(
    imported.filter((page) => !page.locale).map((page) => [page.slug, page]),
  );
  for (const page of imported) {
    if (!page.locale) continue;
    const source = sourcePages.get(page.slug);
    if (!source)
      errors.push(
        diagnostic(
          "ORPHAN_TRANSLATION",
          `No ${pageFilePath(directory, page.slug)} to translate. A translation uses its source's file name.`,
          { file: page.path },
        ),
      );
    else if (page.published && !source.published)
      errors.push(
        diagnostic(
          "TRANSLATION_SOURCE_NOT_PUBLISHED",
          `${source.path} is "published": false, so its translation can't go live. Publish the source too, or set "published": false here.`,
          { file: page.path, fieldPath: "/published" },
        ),
      );
  }

  // Each language's header and footer (PRD P3).
  const localizedSite: PagesManifest["localizedSite"] = {};
  const siteFiles: { file: string; target: SiteDocument }[] = site
    ? [{ file: sitePath, target: site }]
    : [];
  for (const { entry, suffix } of siteLocaleFiles(input.entries, directory)) {
    const locale = canonicalDocsLocale(suffix);
    if (!locale) continue;
    if (!languages.locales.includes(locale)) {
      errors.push(
        diagnostic(
          "INVALID_LOCALE",
          `"${locale}" isn't in site.json's "locales", so ${path.basename(entry.path)} isn't used.`,
          { file: entry.path },
        ),
      );
      continue;
    }
    // Checked on the raw file, so a misplaced theme reads as misplaced
    // rather than as an invalid theme.
    let raw: unknown = null;
    try {
      raw = JSON.parse(decoder.decode(await input.readBlob(entry.sha)));
    } catch {
      // parseSite reports it below.
    }
    const extra = SITE_ONLY_FIELDS.filter(
      (field) => raw && typeof raw === "object" && field in raw,
    );
    for (const field of extra)
      errors.push(
        diagnostic(
          "FIELD_NOT_TRANSLATABLE",
          `"${field}" goes in site.json only; a language's file holds its header and footer.`,
          { file: entry.path, fieldPath: `/${field}` },
        ),
      );
    if (extra.length) continue;
    const parsed = await parseSite(entry.path, entry.sha);
    if (!parsed) continue;
    localizedSite[locale] = {
      ...(parsed.header ? { header: parsed.header } : {}),
      ...(parsed.footer ? { footer: parsed.footer } : {}),
    };
    siteFiles.push({ file: entry.path, target: parsed });
  }
  for (const [index, redirect] of (site?.redirects ?? []).entries()) {
    const segment = redirect.from.split("/")[1] ?? "";
    const locale = canonicalDocsLocale(segment);
    if (locale && languages.locales.includes(locale))
      errors.push(
        diagnostic(
          "INVALID_REDIRECT",
          `Redirects apply to default-language paths; remove the /${segment} prefix.`,
          { file: sitePath, fieldPath: `/redirects/${index}/from` },
        ),
      );
  }

  // Links resolve against what this release will serve.
  const routes = new Set(fileRoutes);
  for (const page of imported)
    if (!page.published && !page.locale)
      routes.delete(page.slug ? `/${page.slug}` : "/");
  for (const redirect of site?.redirects ?? [])
    routes.add(redirect.from.replace(/\/+$/, "") || "/");
  for (const { file, target } of siteFiles) {
    for (const part of ["header", "footer"] as const) {
      for (const link of internalLinks(target[part], `/${part}`)) {
        if (!routeExists(link.href, routes))
          errors.push(
            diagnostic(
              "LINK_TARGET_MISSING",
              `${link.href} isn't a page in this release.`,
              { file, fieldPath: link.pointer },
            ),
          );
      }
    }
  }
  for (const page of imported) {
    for (const link of internalLinks(page.document.layout, "/layout")) {
      if (!routeExists(link.href, routes))
        warnings.push(
          warning("LINK_TARGET_MISSING", `${link.href} isn't a page in this release.`, {
            file: page.path,
            fieldPath: link.pointer,
          }),
        );
    }
  }

  // Repo images → MediaLit, once per blob.
  const upload =
    input.uploadAsset ??
    (async (bytes: Uint8Array, fileName: string, mimeType: string) =>
      (await uploadMediaFile({ bytes, fileName, mimeType, group: input.teamId })).file);
  const sources: { file: string; target: unknown }[] = [
    ...imported.map((page) => ({ file: page.path, target: page.document })),
    ...siteFiles,
  ];
  for (const source of sources) {
    for (const ref of mediaRefs(source.target, "")) {
      if (!isRepoPath(ref.media.url)) {
        if (!/^https:\/\//i.test(ref.media.url))
          errors.push(
            diagnostic(
              "ASSET_URL",
              "Images must be an https:// URL or a path in the repository.",
              { file: source.file, fieldPath: ref.pointer },
            ),
          );
        continue;
      }
      const repoPath = resolveRepoPath(source.file, ref.media.url);
      const blob = byPath.get(repoPath);
      const mimeType = MIME[path.extname(repoPath).toLowerCase()];
      if (!blob || blob.type !== "blob" || !mimeType) {
        errors.push(
          diagnostic(
            "ASSET_MISSING",
            `${ref.media.url} isn't an image in the repository.`,
            { file: source.file, fieldPath: ref.pointer },
          ),
        );
        continue;
      }
      if ((blob.size ?? 0) > PAGES_LIMITS.assetBytes) {
        errors.push(
          diagnostic("ASSET_TOO_LARGE", "Images must be under 10 MB.", {
            file: source.file,
            fieldPath: ref.pointer,
          }),
        );
        continue;
      }
      if (errors.length || input.dryRun) continue;
      ref.media.url = await assetUrl(input.teamId, blob.sha, async () =>
        upload(await input.readBlob(blob.sha), path.basename(repoPath), mimeType),
      );
    }
  }

  if (errors.length) throw new PagesImportError(errors);
  return {
    commitSha: input.commitSha,
    directory,
    sourceKey,
    pages: imported,
    site,
    languages,
    localizedSite,
    diagnostics: warnings,
  };
}

async function assetUrl(
  teamId: string,
  blobSha: string,
  upload: () => Promise<string>,
) {
  const existing = await db.query.gitAssets.findFirst({
    where: and(eq(gitAssets.teamId, teamId), eq(gitAssets.blobSha, blobSha)),
  });
  if (existing) return existing.url;
  const url = await upload();
  await db.insert(gitAssets).values({ teamId, blobSha, url }).onConflictDoNothing();
  return url;
}

/**
 * Writes an imported manifest: page rows mirror the repo (drafts = files),
 * and an inactive release holds the published pages plus site chrome
 * (`site.json`, or the live chrome when there's none). The caller activates it.
 */
export async function createPagesRelease(
  teamId: string,
  manifest: PagesManifest,
  options: {
    docsPublicationId?: string | null;
    /** A pull request preview: no page rows or drafts are touched. */
    preview?: { number: number };
    /** Run inside the caller's transaction; `settings` must then be read
     * beforehand (it would wait on the open transaction otherwise). */
    executor?: any;
    settings?: Awaited<ReturnType<typeof getTeamSettings>>;
  } = {},
) {
  const settings = options.settings ?? (await getTeamSettings(teamId));
  const run = async (tx: any) => {
    const active = await getActiveRelease(teamId, tx);
    const liveSite: SiteReleaseSnapshot = active?.site ?? {
      header: settings.draftSharedWidgets.header.settings ?? {},
      footer: settings.draftSharedWidgets.footer.settings ?? {},
      locales: draftLocalizedChrome(settings),
    };
    const localized = manifest.site ? manifest.localizedSite : liveSite.locales;
    const site: SiteReleaseSnapshot = {
      ...(manifest.site
        ? {
            header: manifest.site.header ?? {},
            footer: manifest.site.footer ?? {},
            ...(manifest.site.theme
              ? { theme: manifest.site.theme as unknown as Record<string, unknown> }
              : {}),
            ...(manifest.site.redirects ? { redirects: manifest.site.redirects } : {}),
            ...(manifest.site.agentInstructions
              ? { agentInstructions: manifest.site.agentInstructions }
              : {}),
          }
        : { header: liveSite.header, footer: liveSite.footer }),
      ...(localized && Object.keys(localized).length ? { locales: localized } : {}),
    };

    // Sources first, so each translation can link to its source's row and
    // the revision it was translated from.
    const ordered = [...manifest.pages].sort(
      (a, b) => Number(Boolean(a.locale)) - Number(Boolean(b.locale)),
    );
    const sourceRows = new Map<string, { id: string; name: string }>();
    const sourceRevisions = new Map<string, string>();
    const releasePages: ReleasePage[] = [];
    for (const page of ordered) {
      const locale = page.locale;
      const draft = {
        draftLayout: revisionDraftLayout(
          page.document as PageRevisionContent,
          page.slug,
        ),
        draftTitle: page.document.title ?? null,
        draftDescription: page.document.description ?? null,
        draftSocialImage:
          (page.document.socialImage as Record<string, unknown>) ?? null,
        draftRobotsAllowed: page.document.robotsAllowed ?? null,
        updatedAt: new Date(),
      };
      if (options.preview) {
        if (!page.published) continue;
        const revision = await ensureRevision(tx, teamId, page.document);
        releasePages.push({
          pageId: null,
          slug: page.slug,
          name: page.name,
          revisionId: revision.id,
          locale,
        });
        continue;
      }
      const existing = await tx.query.pages.findFirst({
        where: and(
          eq(pages.teamId, teamId),
          eq(pages.slug, page.slug),
          locale ? eq(pages.locale, locale) : isNull(pages.locale),
        ),
      });
      // Only pages whose file changed take the repo's version as their
      // draft, so builder edits on other pages survive unrelated pushes.
      const live = active?.pages.find(
        (entry: { slug: string; locale?: string | null }) =>
          entry.slug === page.slug && (entry.locale ?? null) === locale,
      );
      const changed =
        !live || live.revision.hash !== pageRevisionFile(page.document).hash;
      const source = locale ? sourceRows.get(page.slug) : undefined;
      // Editing a translation file brings it up to date with its source as
      // of this sync; an untouched file keeps what it was translated from,
      // so it shows as outdated once the source changes (PRD P2).
      const translation = source
        ? {
            name: source.name,
            translationOf: source.id,
            translatedFromRevisionId:
              changed || !existing?.translatedFromRevisionId
                ? (sourceRevisions.get(page.slug) ?? null)
                : existing.translatedFromRevisionId,
          }
        : {};
      const [row] = existing
        ? changed || source
          ? await tx
              .update(pages)
              .set({
                ...(changed
                  ? { ...draft, draftVersion: nextDraftVersion(pages.draftVersion) }
                  : {}),
                ...translation,
              })
              .where(eq(pages.id, existing.id))
              .returning()
          : [existing]
        : await tx
            .insert(pages)
            .values({
              teamId,
              slug: page.slug,
              name: page.name,
              locale,
              deletable: Boolean(locale) || !getStandardPageBySlug(page.slug),
              ...draft,
              ...translation,
            })
            .returning();
      if (!locale) sourceRows.set(page.slug, { id: row.id, name: row.name });
      if (!page.published) continue;
      const revision = await ensureRevision(tx, teamId, page.document);
      if (!locale) sourceRevisions.set(page.slug, revision.id);
      releasePages.push({
        pageId: row.id,
        slug: page.slug,
        name: row.name,
        revisionId: revision.id,
        locale,
      });
    }
    const chrome = (snapshot?: SiteReleaseSnapshot) =>
      JSON.stringify([snapshot?.header, snapshot?.footer, snapshot?.locales ?? {}]);
    if (manifest.site && !options.preview && chrome(site) !== chrome(active?.site)) {
      const widget = (name: "header" | "footer", value: Record<string, unknown>) => ({
        ...settings.draftSharedWidgets[name],
        settings: value,
      });
      const draftLocalizedWidgets: Record<string, Partial<SharedWidgetsRow>> = {};
      for (const [locale, own] of Object.entries(site.locales ?? {}))
        draftLocalizedWidgets[locale] = {
          ...(own.header ? { header: widget("header", own.header) } : {}),
          ...(own.footer ? { footer: widget("footer", own.footer) } : {}),
        };
      await tx
        .update(teamSettings)
        .set({
          draftSharedWidgets: {
            header: widget("header", site.header),
            footer: widget("footer", site.footer),
          },
          draftLocalizedWidgets,
          updatedAt: new Date(),
        })
        .where(eq(teamSettings.id, settings.id));
    }
    // With pages in Git, site.json declares the site's languages (PRD P1).
    if (!options.preview)
      await writeSiteLanguages(tx, teamId, {
        defaultLocale: manifest.languages.defaultLocale ?? settings.defaultLocale,
        locales: manifest.languages.locales,
      });
    return insertRelease(tx, {
      teamId,
      source: options.preview ? "preview" : "git",
      site,
      pages: releasePages,
      commitSha: manifest.commitSha,
      sourceKey: manifest.sourceKey,
      docsPublicationId: options.docsPublicationId ?? null,
      summary: options.preview
        ? `Preview of pull request #${options.preview.number}`
        : `Synced ${manifest.commitSha.slice(0, 7)} from Git`,
    });
  };
  return options.executor ? run(options.executor) : db.transaction(run);
}

/** Activates a Git pages release and records what's now live. */
export async function activatePagesRelease(
  teamId: string,
  release: typeof siteReleases.$inferSelect,
  executor: any = db,
) {
  // Pages were handed back to the builder while this sync was running.
  const binding = await executor.query.documentationGitBindings.findFirst({
    where: eq(documentationGitBindings.teamId, teamId),
  });
  if (!binding?.pagesDirectory) return;
  await activateRelease(executor, release);
  await executor
    .update(documentationGitBindings)
    .set({ pagesSourceKey: release.sourceKey, updatedAt: new Date() })
    .where(eq(documentationGitBindings.teamId, teamId));
}

/** The Git release built from the same commit as a docs publication goes
 * live with it. Called inside the docs activation transaction. */
export async function activateGitRelease(
  tx: any,
  teamId: string,
  publicationId: string,
) {
  const release = await tx.query.siteReleases.findFirst({
    where: and(
      eq(siteReleases.teamId, teamId),
      eq(siteReleases.docsPublicationId, publicationId),
    ),
  });
  if (release) await activatePagesRelease(teamId, release, tx);
  return Boolean(release);
}
