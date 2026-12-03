import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalDocsLocale, docsLocaleSegment } from "@frontlit/api-contract";
import { parseStrictJson } from "./strict-json";
import {
  DOCS_LIMITS,
  DocsContentError,
  type DocsDiagnostic,
  diagnostic,
  normalizeDocsSourceDirectory,
  parseDocsMarkdown,
  resolveDocsSourcePath,
} from "@frontlit/text-editor/docs";

export type GitTreeEntry = {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
};

export const GIT_DOCS_LIMITS = {
  files: 1000,
  bytes: 10 * 1024 * 1024,
  entries: 100_000,
};
const sectionsSchema = z
  .object({
    version: z.literal(1),
    sections: z
      .array(
        z
          .object({
            folder: z
              .string()
              .regex(/^[a-z0-9-]+$/)
              .max(512),
            name: z.string().trim().min(1).max(200),
            order: z.number().int().safe(),
            /** Section name per declared locale (docs i18n PRD D5). */
            labels: z.record(z.string(), z.string().trim().max(200)).optional(),
          })
          .strict(),
      )
      .max(1000),
    /** The repository declares its languages (docs i18n PRD D6). */
    defaultLocale: z.string().max(20).optional(),
    locales: z.array(z.string().max(20)).max(50).optional(),
  })
  .strict();

function fail(code: string, message: string, file?: string): never {
  throw new DocsContentError([diagnostic(code, message, { file })]);
}

/** A complete tree and blobs from one immutable commit, never a webhook patch. */
export async function importDocumentationTree(input: {
  commitSha: string;
  directory: string;
  entries: GitTreeEntry[];
  previouslyPopulated?: boolean;
  readBlob: (sha: string) => Promise<Uint8Array>;
}) {
  if (!/^[a-f0-9]{40}$/.test(input.commitSha))
    fail("INVALID_REFERENCE", "An immutable Git commit SHA is required.");
  const directory = normalizeDocsSourceDirectory(input.directory);
  if (input.entries.length > GIT_DOCS_LIMITS.entries)
    fail("CANDIDATE_LIMIT", "Repository tree exceeds the supported size.");
  const paths = new Set<string>();
  for (const entry of input.entries) {
    if (paths.has(entry.path))
      fail("INVALID_REFERENCE", "Duplicate Git tree path.", entry.path);
    paths.add(entry.path);
    if (
      !entry.path ||
      entry.path.startsWith("/") ||
      /[\\\x00-\x1f]/.test(entry.path) ||
      entry.path.split("/").some((p) => !p || p === "." || p === "..") ||
      !/^[a-f0-9]{40}$/.test(entry.sha)
    )
      fail("INVALID_REFERENCE", "Invalid Git tree entry.", entry.path);
  }
  // Checking every ancestor prevents a configured directory traversing a symlink.
  const ancestors = directory
    .split("/")
    .map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  for (const ancestor of ancestors) {
    const entry = input.entries.find((e) => e.path === ancestor);
    if (!entry && input.previouslyPopulated) continue;
    if (!entry || entry.type !== "tree" || entry.mode !== "040000")
      fail(
        "SOURCE_DIRECTORY_UNAVAILABLE",
        "The configured source directory must exist as a Git directory.",
        ancestor,
      );
  }
  const managed = input.entries.filter((e) => e.path.startsWith(`${directory}/`));
  if (managed.length && !paths.has(directory))
    fail(
      "INVALID_REFERENCE",
      "The complete Git tree is missing an ancestor directory.",
      directory,
    );
  for (const entry of managed) {
    if (entry.mode === "120000" || entry.mode === "160000" || entry.type === "commit")
      fail(
        "INVALID_REFERENCE",
        "Symlinks and submodules are unsupported inside docs.",
        entry.path,
      );
    if (/\.mdx$/i.test(entry.path))
      fail(
        "UNSUPPORTED_NODE",
        "MDX files are unsupported; use safe Markdown.",
        entry.path,
      );
  }
  const files = managed.filter(
    (e) =>
      e.type !== "tree" &&
      (e.path.endsWith(".md") || e.path === `${directory}/_sections.json`),
  );
  if (files.filter((e) => e.path.endsWith(".md")).length > GIT_DOCS_LIMITS.files)
    fail("CANDIDATE_LIMIT", "Documentation contains too many files.");
  let bytes = 0;
  async function read(entry: GitTreeEntry) {
    if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode))
      fail(
        "INVALID_REFERENCE",
        "Managed documentation must be a regular Git file.",
        entry.path,
      );
    const limit = entry.path.endsWith(".md")
      ? DOCS_LIMITS.bytes
      : DOCS_LIMITS.metadataBytes;
    if (entry.size !== undefined && entry.size > limit)
      fail("CANDIDATE_LIMIT", "Managed file exceeds its size limit.", entry.path);
    const data = await input.readBlob(entry.sha);
    bytes += data.byteLength;
    if (data.byteLength > limit || bytes > GIT_DOCS_LIMITS.bytes)
      fail("CANDIDATE_LIMIT", "Documentation text exceeds its size limit.", entry.path);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
      if (text.includes("\0"))
        fail("UNMANAGED_BINARY", "Managed files must contain UTF-8 text.", entry.path);
      return text;
    } catch (error) {
      if (error instanceof DocsContentError) throw error;
      return fail(
        "UNMANAGED_BINARY",
        "Managed files must contain UTF-8 text.",
        entry.path,
      );
    }
  }
  const metadataFile = files.find((e) => e.path === `${directory}/_sections.json`);
  let configuredSections: z.infer<typeof sectionsSchema>["sections"] = [];
  let declared: { defaultLocale?: string; locales?: string[] } = {};
  if (metadataFile) {
    const text = await read(metadataFile);
    try {
      const parsed = sectionsSchema.parse(parseStrictJson(text));
      configuredSections = parsed.sections;
      declared = parsed;
    } catch {
      fail(
        "INVALID_SECTIONS",
        "Expected strict version 1 Section metadata.",
        metadataFile.path,
      );
    }
    if (
      new Set(configuredSections.map((s) => s.folder)).size !==
      configuredSections.length
    )
      fail("INVALID_SECTIONS", "Section folders must be unique.", metadataFile.path);
  }
  const languages = declaredLanguages(declared, metadataFile?.path);
  for (const section of configuredSections)
    if (section.labels)
      section.labels = Object.fromEntries(
        Object.entries(section.labels).flatMap(([code, label]) => {
          const locale = canonicalDocsLocale(code);
          return locale && languages.locales.includes(locale) && label
            ? [[locale, label]]
            : [];
        }),
      );
  const folderNames = new Map<string, string>();
  const docs = [];
  // Page problems are collected so one check reports every broken page;
  // tree-level problems above (entries, sections file, limits) fail fast.
  const problems: DocsDiagnostic[] = [];
  for (const entry of files
    .filter((e) => e.path.endsWith(".md"))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const markdown = await read(entry);
    const pairing = translationPath(entry.path, directory, languages.locales);
    let parsed: ReturnType<typeof parseDocsMarkdown>;
    let resolved: ReturnType<typeof resolveDocsSourcePath>;
    try {
      parsed = parseDocsMarkdown(markdown, { file: entry.path });
      // A translation takes its source's route (set once paired below)
      // unless it sets a slug, so its file name needn't be a valid slug.
      const slug = parsed.frontmatter!.slug as string | undefined;
      resolved = resolveDocsSourcePath(
        pairing?.sourcePath ?? entry.path,
        directory,
        pairing && slug === undefined ? "translation" : slug,
      );
    } catch (error) {
      if (!(error instanceof DocsContentError)) throw error;
      problems.push(
        ...error.diagnostics.map((item) => ({
          ...item,
          file: item.file ?? entry.path,
        })),
      );
      continue;
    }
    const frontmatter = parsed.frontmatter!;
    if (resolved.sectionSlug && !pairing) {
      const name = resolved.relativePath.split("/")[0];
      const previous = folderNames.get(resolved.sectionSlug);
      if (previous && previous !== name) {
        problems.push(
          diagnostic(
            "SECTION_COLLISION",
            "Distinct folders resolve to the same Section slug.",
            { file: entry.path },
          ),
        );
        continue;
      }
      folderNames.set(resolved.sectionSlug, name);
    }
    docs.push({
      sourcePath: entry.path,
      blobSha: entry.sha,
      sourceHash: createHash("sha256").update(markdown).digest("hex"),
      markdown,
      frontmatter,
      content: parsed.content,
      ...resolved,
      published: frontmatter.published !== false,
      indexable: frontmatter.indexable !== false,
      title: (frontmatter.title as string).trim(),
      description: (frontmatter.description as string | undefined) ?? "",
      navTitle:
        (frontmatter.nav_title as string | undefined) ?? (frontmatter.title as string),
      navOrder: (frontmatter.nav_order as number | undefined) ?? 0,
      locale: pairing?.locale ?? null,
      /** The source file's path, for a translation. */
      translationOf: pairing?.sourcePath ?? null,
      ownSlug: !!pairing && typeof frontmatter.slug === "string",
    });
  }
  // Pair translations with their sources: order, section and (unless it
  // sets its own) route come from the source page (D3, D5, D6).
  const bySource = new Map(docs.filter((d) => !d.locale).map((d) => [d.sourcePath, d]));
  const paired = new Map<string, string>();
  for (const doc of docs.filter((d) => d.locale)) {
    const source = bySource.get(doc.translationOf!);
    const key = `${doc.translationOf}\0${doc.locale}`;
    if (!source) {
      problems.push(
        diagnostic(
          "ORPHAN_TRANSLATION",
          "This translation has no source page. Add the default-language file it translates.",
          { file: doc.sourcePath, relatedFiles: [doc.translationOf!] },
        ),
      );
      continue;
    }
    if (paired.has(key)) {
      problems.push(
        diagnostic(
          "DUPLICATE_TRANSLATION",
          "A page has two translations in this language.",
          { file: doc.sourcePath, relatedFiles: [paired.get(key)!] },
        ),
      );
      continue;
    }
    paired.set(key, doc.sourcePath);
    if (!doc.ownSlug) {
      doc.slug = source.slug;
      doc.route = source.route;
    }
    doc.sectionSlug = source.sectionSlug;
    doc.navOrder = source.navOrder;
    // A translation is live only alongside its source (D9.1 rule 5).
    doc.published = doc.published && source.published;
  }
  // Routes are unique per language; a translation's own slug counts too.
  const routes = new Map<string, string>();
  const placed = new Set(paired.values());
  for (const doc of docs.filter(
    (d) => d.published && (!d.locale || placed.has(d.sourcePath)),
  )) {
    const key = `${doc.locale ?? ""}\0${doc.route}`;
    const previous = routes.get(key);
    if (previous)
      problems.push(
        diagnostic(
          "DUPLICATE_ROUTE",
          "Published documents resolve to the same route.",
          {
            file: doc.sourcePath,
            route: doc.route,
            relatedFiles: [previous],
          },
        ),
      );
    else routes.set(key, doc.sourcePath);
  }
  if (problems.length) throw new DocsContentError(problems);
  const sections = [...folderNames].map(([folder, name], order) => ({
    folder,
    name,
    order,
  }));
  for (const section of configuredSections) {
    const index = sections.findIndex((s) => s.folder === section.folder);
    if (index < 0) sections.push(section);
    else sections[index] = section;
  }
  sections.sort(
    (a, b) =>
      a.order - b.order || (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0),
  );
  // Sources first, so a translation's source is known when it is stored.
  docs.sort(
    (a, b) =>
      Number(!!a.locale) - Number(!!b.locale) ||
      a.navOrder - b.navOrder ||
      (a.sourcePath < b.sourcePath ? -1 : a.sourcePath > b.sourcePath ? 1 : 0),
  );
  return {
    commitSha: input.commitSha,
    directory,
    docs,
    sections,
    bytes,
    ...(languages.declared
      ? { defaultLocale: languages.defaultLocale, locales: languages.locales }
      : {}),
  };
}

/** The languages `_sections.json` declares; none declared means no translations. */
function declaredLanguages(
  declared: { defaultLocale?: string; locales?: string[] },
  file?: string,
) {
  const defaultLocale =
    declared.defaultLocale === undefined
      ? "en"
      : canonicalDocsLocale(declared.defaultLocale);
  if (!defaultLocale)
    fail("INVALID_LOCALE", "Unsupported docs language in defaultLocale.", file);
  const locales: string[] = [];
  for (const code of declared.locales ?? []) {
    const locale = canonicalDocsLocale(code);
    if (!locale) fail("INVALID_LOCALE", `Unsupported docs language "${code}".`, file);
    if (locale !== defaultLocale && !locales.includes(locale)) locales.push(locale);
  }
  return {
    declared: declared.defaultLocale !== undefined || declared.locales !== undefined,
    defaultLocale,
    locales,
  };
}

/**
 * The source file a translation file translates, by folder (`fr/x.md`) or
 * suffix (`x.fr.md`). Only declared locales count, so other files keep their
 * meaning (D6). Case-insensitive: a ported `pt-BR/` folder matches `pt-BR`.
 */
export function translationPath(path: string, directory: string, locales: string[]) {
  if (!locales.length || !path.startsWith(`${directory}/`)) return null;
  const relative = path.slice(directory.length + 1);
  const bySegment = (segment: string) =>
    locales.find(
      (code) => docsLocaleSegment(code) === segment.replace(/_/g, "-").toLowerCase(),
    );
  const [first, ...rest] = relative.split("/");
  const folder = rest.length ? bySegment(first) : undefined;
  if (folder) return { locale: folder, sourcePath: `${directory}/${rest.join("/")}` };
  const suffix = /^(.+)\.([A-Za-z]{2}(?:[-_][A-Za-z]{2})?)\.md$/.exec(relative);
  const locale = suffix && bySegment(suffix[2]);
  return locale ? { locale, sourcePath: `${directory}/${suffix[1]}.md` } : null;
}

export type DocumentationGitManifest = Awaited<
  ReturnType<typeof importDocumentationTree>
>;
