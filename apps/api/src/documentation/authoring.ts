import { publishSingleDocument, rebuildDocumentationRetrieval } from "./publications";
import {
  docSourcePath,
  fileLinkTargets,
  resolveFileLink,
  withoutSourcePath,
} from "./file-links";
import {
  rejectSourceOwnedFields,
  requireTranslationLocale,
  sourceActiveRevision,
} from "./translations";
import { reserveDocumentationValidation } from "./admission";
import { gitDraftSource } from "./github/drafts";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/client";
import { withDbTransaction } from "../db/transaction";
import {
  getSiteLanguages,
  resolveSiteLanguages,
  SiteLanguagesError,
  writeSiteLanguages,
} from "../site/languages";
import {
  documents,
  docSections,
  documentationSettings,
  documentationGitBindings,
  documentationPublications,
  documentationGitFiles,
  media,
} from "../db/schema";
import {
  createDocumentationBodySchema,
  updateDocumentationBodySchema,
  documentationValidationBodySchema,
  updateDocumentationSettingsBodySchema,
} from "@frontlit/api-contract";
import {
  DocsContentError,
  diagnostic,
  sortDiagnostics,
  normalizeDocsSlug,
  parseDocsMarkdown,
  serializeDocsMarkdown,
  hashDocsContent,
  extractDocsHeadings,
  incompleteDocsBlocks,
  type DocsDiagnostic,
} from "@frontlit/text-editor/docs";
import {
  normalizeDocumentationContent,
  validateDocumentationFeaturedImage,
  requireCompleteMarkdownBlocks,
} from "./content-validation";
import { resolveFeaturedImage } from "../documents/featured-image";
import { slugify, uniqueSlug } from "../utils/slug";

export class DraftConflict extends DocsContentError {
  constructor(public currentDraftVersion: number) {
    super([
      diagnostic(
        "STALE_DOCS_DRAFT",
        "This draft changed elsewhere. Reload and compare your local edits before saving.",
      ),
    ]);
  }
}
export async function getDocsSettings(teamId: string) {
  const settings = (await db.query.documentationSettings.findFirst({
    where: eq(documentationSettings.teamId, teamId),
  })) ?? {
    teamId,
    source: "editor" as const,
    draftVersion: 1,
    activePublicationId: null,
    activeApiSpecId: null,
    policyEpoch: 0,
    requestedGeneration: 0,
    purgeGeneration: 0,
    indexing: { enabled: true },
  };
  // Docs use the site's languages (pages i18n PRD P1).
  return { ...settings, ...(await getSiteLanguages(teamId)) };
}
export async function lockSettings(tx: any, teamId: string) {
  await tx.insert(documentationSettings).values({ teamId }).onConflictDoNothing();
  const [settings] = await tx
    .update(documentationSettings)
    .set({ draftVersion: sql`${documentationSettings.draftVersion}` })
    .where(eq(documentationSettings.teamId, teamId))
    .returning();
  return { ...settings, ...(await getSiteLanguages(teamId, tx)) };
}
const scope = (teamId: string, documentId: string) =>
  and(
    eq(documents.teamId, teamId),
    eq(documents.kind, "doc"),
    eq(documents.documentId, documentId),
  );
function parseInput(raw: unknown, create = false) {
  const input = raw as any;
  if (
    (typeof input?.markdown === "string" &&
      Buffer.byteLength(input.markdown) > 1048576) ||
    (input?.content !== undefined &&
      Buffer.byteLength(JSON.stringify(input.content)) > 2097152)
  )
    throw new DocsContentError([
      diagnostic(
        "DOCUMENT_TOO_LARGE",
        "Markdown is limited to 1 MiB and document JSON to 2 MiB.",
      ),
    ]);
  let nodes = 0;
  function plain(value: any, depth = 0): void {
    if (++nodes > 25000 || depth > 64)
      throw new DocsContentError([
        diagnostic("INVALID_REQUEST", "Request exceeds structural limits."),
      ]);
    if (value && typeof value === "object")
      for (const [key, child] of Object.entries(value)) {
        if (["__proto__", "prototype", "constructor"].includes(key))
          throw new DocsContentError([
            diagnostic("INVALID_REQUEST", "Reserved object key."),
          ]);
        plain(child, depth + 1);
      }
  }
  plain(raw);
  const parsed = (
    create ? createDocumentationBodySchema : updateDocumentationBodySchema
  ).safeParse(raw);
  if (!parsed.success)
    throw new DocsContentError(
      parsed.error.issues.map((issue) =>
        diagnostic("INVALID_REQUEST", issue.message, {
          fieldPath: issue.path.join("."),
        }),
      ),
    );
  const patch: any = parsed.data;
  if (patch.content !== undefined && patch.markdown !== undefined)
    throw new DocsContentError([
      diagnostic("INVALID_REQUEST", "Supply content or markdown, never both."),
    ]);
  if (patch.markdown !== undefined) {
    const { content, frontmatter } = parseDocsMarkdown(patch.markdown, {
      frontmatter: patch.markdown.trimStart().startsWith("---"),
    });
    requireCompleteMarkdownBlocks(content);
    const fields: Record<string, string> = {
      title: "title",
      description: "excerpt",
      slug: "slug",
    };
    for (const [key, field] of Object.entries(fields))
      if (frontmatter?.[key] !== undefined) {
        if (patch[field] !== undefined && patch[field] !== frontmatter[key])
          throw new DocsContentError([
            diagnostic(
              "CONFLICTING_METADATA",
              `Frontmatter ${key} conflicts with ${field}.`,
            ),
          ]);
        patch[field] = frontmatter[key];
      }
    if (frontmatter) {
      for (const key of ["indexable", "order", "sectionId"])
        if (frontmatter[key] !== undefined) {
          if (patch.meta?.[key] !== undefined && patch.meta[key] !== frontmatter[key])
            throw new DocsContentError([
              diagnostic(
                "CONFLICTING_METADATA",
                `Frontmatter ${key} conflicts with meta.${key}.`,
              ),
            ]);
          patch.meta = { ...patch.meta, [key]: frontmatter[key] };
        }
      patch.meta = { ...patch.meta, frontmatter };
    }
    patch.content = content;
  }
  if (JSON.stringify(patch.meta ?? {}).length > 32768)
    throw new DocsContentError([
      diagnostic("INVALID_REQUEST", "Metadata exceeds size limit."),
    ]);
  delete patch.markdown;
  return patch;
}
function proposed(existing: any, patch: any) {
  const content = normalizeDocumentationContent(
    patch.content ?? existing?.draftContent ?? { type: "doc", content: [] },
  );
  const featured =
    patch.featuredImage !== undefined
      ? patch.featuredImage
      : (existing?.draftFeaturedImage ?? null);
  validateDocumentationFeaturedImage(featured);
  return {
    draftTitle: patch.title ?? existing?.draftTitle ?? "",
    draftSlug: normalizeDocsSlug(
      patch.slug ?? existing?.draftSlug ?? existing?.slug ?? slugify(patch.title),
    ),
    draftContent: content,
    draftExcerpt:
      patch.excerpt !== undefined ? patch.excerpt : (existing?.draftExcerpt ?? null),
    draftFeaturedImage: featured,
    draftMeta: { ...(existing?.draftMeta ?? {}), ...(patch.meta ?? {}) },
  };
}
export async function draftReport(
  teamId: string,
  draft: any,
  options: {
    documentId?: string;
    candidates?: any[];
    publicationId?: string | null;
    sections?: any[];
    /** The team's Git binding when already read; `null` means it has none. */
    apiBinding?: { apiSpecPath: string | null; apiMount: string } | null;
    executor?: typeof db;
  } = {},
) {
  const diagnostics: DocsDiagnostic[] = [];
  const add = (code: string, message: string, fieldPath: string, warning = false) =>
    diagnostics.push(
      diagnostic(code, message, {
        fieldPath,
        documentId: options.documentId,
        blocksSave: false,
        blocksPublish: !warning,
        severity: warning ? "warning" : "error",
      }),
    );
  if (!draft.draftTitle.trim())
    add("MISSING_TITLE", "A title is required before publication.", "title");
  // Blocks the editor saved before they were filled in (a Button without its
  // link) render nothing; they may stay in the draft but not go live.
  for (const item of incompleteDocsBlocks(draft.draftContent))
    diagnostics.push({ ...item, documentId: options.documentId });
  const sections =
    options.sections ??
    (await (options.executor ?? db).query.docSections.findMany({
      where: eq(docSections.teamId, teamId),
    }));
  if (
    draft.draftMeta.sectionId &&
    !sections.some((x) => x.sectionId === draft.draftMeta.sectionId)
  )
    throw new DocsContentError([
      diagnostic("INVALID_REFERENCE", "Invalid section reference.", {
        fieldPath: "meta.sectionId",
      }),
    ]);
  // Bodies are left out: this runs on every autosave, and only the targets of
  // links with an anchor need theirs (loaded below).
  const rows: any[] =
    options.candidates ??
    (await (options.executor ?? db).query.documents.findMany({
      where: and(eq(documents.teamId, teamId), eq(documents.kind, "doc")),
      columns: {
        documentId: true,
        slug: true,
        draftSlug: true,
        publishedAt: true,
        locale: true,
        translationOf: true,
        meta: true,
        draftMeta: true,
        draftGitSource: true,
      },
    }));
  const route = draft.draftSlug;
  // Routes are unique per locale. A translation without its own slug uses its
  // source's route; one with its own slug must not take another page's route,
  // which that page's fallback already uses in every locale (D3).
  const translation = !!draft.translationOf;
  const ownSlug = draft.draftMeta?.ownSlug === true;
  const competes = (x: any) =>
    translation
      ? x.documentId !== draft.translationOf &&
        (!x.translationOf ||
          (x.locale === draft.locale && x.draftMeta?.ownSlug === true))
      : !x.translationOf;
  if (
    (!translation || ownSlug) &&
    rows.some(
      (x) =>
        x.documentId !== options.documentId &&
        competes(x) &&
        ((x.draftSlug ?? x.slug) === route ||
          (!options.candidates && x.publishedAt && x.slug === route)),
    )
  )
    add("DUPLICATE_ROUTE", "Another draft uses this route.", "slug");
  // The API reference owns /docs/<mount> (docs/openapi-support.md §4).
  const apiBinding =
    options.apiBinding !== undefined
      ? options.apiBinding
      : await (options.executor ?? db).query.documentationGitBindings.findFirst({
          where: eq(documentationGitBindings.teamId, teamId),
          columns: { apiSpecPath: true, apiMount: true },
        });
  const apiMount = apiBinding?.apiSpecPath ? apiBinding.apiMount : null;
  const underApiMount = (slug: string) =>
    !!apiMount && (slug === apiMount || slug.startsWith(`${apiMount}/`));
  if (route && underApiMount(route))
    add(
      "RESERVED_ROUTE",
      `/docs/${apiMount} is used by the API reference. Move this page or change its slug.`,
      "slug",
    );
  const imageUrls: { url: string; path: string }[] = [];
  const links: { href: string; path: string }[] = [];
  let text = "";
  function walk(node: any, path: string) {
    text += node.text ?? "";
    if (node.type === "image") {
      imageUrls.push({ url: node.attrs.src, path });
      if (!node.attrs.alt?.trim())
        add("MISSING_ALT", "Add alt text to this image.", `${path}.attrs.alt`, true);
    }
    for (const mark of node.marks ?? [])
      if (mark.type === "link") links.push({ href: mark.attrs.href, path });
    if (node.type === "card" && node.attrs?.href)
      links.push({ href: node.attrs.href, path: `${path}.attrs.href` });
    for (const [i, child] of (node.content ?? []).entries())
      walk(child, `${path}.content[${i}]`);
  }
  walk(draft.draftContent, "content");
  if (!text.trim() && !imageUrls.length)
    add("EMPTY_ARTICLE", "This article is empty.", "content", true);
  if (draft.draftFeaturedImage?.url)
    imageUrls.push({ url: draft.draftFeaturedImage.url, path: "featuredImage.url" });
  const assets = imageUrls.length
    ? await (options.executor ?? db).query.media.findMany({
        where: and(
          eq(media.teamId, teamId),
          inArray(media.url, [...new Set(imageUrls.map((x) => x.url))]),
        ),
        columns: { url: true },
      })
    : [];
  for (const { url, path } of imageUrls)
    if (!assets.some((x) => x.url === url))
      add(
        "EXTERNAL_MEDIA",
        "External image availability and tracking are unverified.",
        path,
        true,
      );
  const fromPath = docSourcePath(draft);
  const anchors: { doc: any; hash: string; path: string }[] = [];
  for (const { href, path } of links) {
    if (/^https?:|^mailto:/i.test(href)) continue;
    const file = resolveFileLink(href, fromPath ?? "");
    let doc: any;
    let target: URL;
    if (file) {
      // A relative `.md` link targets a file (D13); only Git-owned pages have one.
      if (!fromPath) {
        add(
          "BROKEN_LINK",
          "Links to .md files work only in Git-connected docs. Use /docs/<slug>.",
          path,
        );
        continue;
      }
      // Anchors are checked on the page the link lands on (D6).
      doc =
        file.path === fromPath
          ? draft
          : fileLinkTargets(file.path, draft.locale)
              .map((path) => rows.find((x) => docSourcePath(x) === path))
              .find(Boolean);
      target = new URL(file.hash || "#", "https://docs.invalid");
    } else {
      const base = new URL(`/docs/${route}`, "https://docs.invalid");
      target = new URL(href, base);
      if (!target.pathname.startsWith("/docs/")) continue;
      const slug = target.pathname.slice(6).replace(/\/$/, "");
      // Links to API reference pages aren't validated in v1.
      if (underApiMount(slug)) continue;
      doc =
        slug === route
          ? draft
          : rows.find(
              (x) =>
                !x.translationOf &&
                (options.candidates
                  ? (x.draftSlug ?? x.slug)
                  : x.publishedAt
                    ? x.slug
                    : (x.draftSlug ?? x.slug)) === slug,
            );
    }
    if (!doc) {
      add("BROKEN_LINK", "The target documentation page does not exist.", path);
      continue;
    }
    // From a translation, a link to a source page lands on that language's
    // published translation when there is one; its anchor is checked there (D6).
    if (draft.locale && doc !== draft && !doc.translationOf) {
      const localized = rows.find(
        (x) =>
          x.translationOf === doc.documentId &&
          x.locale === draft.locale &&
          (options.candidates || x.publishedAt),
      );
      if (localized)
        doc = localized.documentId === options.documentId ? draft : localized;
    }
    if (target.hash) anchors.push({ doc, hash: target.hash, path });
  }
  const unloaded = options.candidates
    ? []
    : anchors.filter((x) => x.doc !== draft).map((x) => x.doc.documentId);
  const bodies = new Map(
    unloaded.length
      ? (
          await (options.executor ?? db).query.documents.findMany({
            where: and(
              eq(documents.teamId, teamId),
              eq(documents.kind, "doc"),
              inArray(documents.documentId, [...new Set(unloaded)]),
            ),
            columns: { documentId: true, draftContent: true },
          })
        ).map((x) => [x.documentId, x.draftContent])
      : [],
  );
  for (const { doc, hash, path } of anchors)
    if (
      !extractDocsHeadings(
        doc.draftContent ?? doc.content ?? bodies.get(doc.documentId),
      ).some((h: any) => h.id === decodeURIComponent(hash.slice(1)))
    )
      add("BROKEN_ANCHOR", "The target heading does not exist.", path);
  return {
    saved: false,
    publishable: !diagnostics.some((x) => x.blocksPublish),
    diagnostics: sortDiagnostics(diagnostics),
    validatedAgainstPublicationId: options.publicationId ?? null,
  };
}
async function derived(draft: any) {
  return {
    draftMarkdown: serializeDocsMarkdown(draft.draftContent),
    draftHash: await hashDocsContent({
      content: draft.draftContent,
      metadata: {
        title: draft.draftTitle,
        slug: draft.draftSlug,
        description: draft.draftExcerpt,
        ...withoutSourcePath(draft.draftMeta),
      },
      embeddingConfigurationVersion: "authoring-v1",
    }),
  };
}
/**
 * Translation rules shared by the editor, REST and MCP (docs i18n PRD D9.1).
 * Normalizes `patch` in place and returns what the save needs to know.
 */
async function prepareTranslation(
  tx: any,
  teamId: string,
  settings: any,
  existing: any,
  patch: any,
) {
  const { translationOf, locale: requested, markCurrent } = patch;
  const pinHeadingIds = (content: any) => {
    if (!content) return content;
    const ids = extractDocsHeadings(content).map((h) => h.id);
    let next = 0;
    const walk = (node: any): any =>
      node.type === "heading"
        ? { ...node, attrs: { ...node.attrs, id: ids[next++] } }
        : node.content
          ? { ...node, content: node.content.map(walk) }
          : node;
    return walk(content);
  };
  delete patch.translationOf;
  delete patch.locale;
  delete patch.markCurrent;
  const creating =
    !existing && (translationOf !== undefined || requested !== undefined);
  if (!creating && !existing?.translationOf) {
    if (markCurrent)
      throw new DocsContentError([
        diagnostic("INVALID_REQUEST", "markCurrent applies to translations only."),
      ]);
    return null;
  }
  // The create schema defaults `meta.order` to 0; only an explicit order counts.
  if (creating && patch.meta?.order === 0) delete patch.meta.order;
  rejectSourceOwnedFields(patch);
  let result: { source?: any; locale?: string; markCurrent?: boolean } = {
    markCurrent: !!markCurrent,
  };
  if (creating) {
    if (!translationOf || !requested)
      throw new DocsContentError([
        diagnostic(
          "INVALID_REQUEST",
          "A translation needs both translationOf and locale.",
        ),
      ]);
    const locale = requireTranslationLocale(settings, requested);
    const source = await tx.query.documents.findFirst({
      where: scope(teamId, translationOf),
    });
    if (!source || source.translationOf)
      throw new DocsContentError([
        diagnostic(
          "INVALID_REFERENCE",
          "Translations are created from a default-language documentation page.",
          { fieldPath: "translationOf" },
        ),
      ]);
    const duplicate = await tx.query.documents.findFirst({
      where: and(
        eq(documents.teamId, teamId),
        eq(documents.translationOf, source.documentId),
        eq(documents.locale, locale),
      ),
    });
    if (duplicate)
      throw new DocsContentError([
        diagnostic(
          "TRANSLATION_EXISTS",
          "This page already has a translation in that language.",
          {
            documentId: duplicate.documentId,
          },
        ),
      ]);
    if (settings.source === "git")
      throw new DocsContentError([
        diagnostic(
          "SOURCE_REQUIRES_GIT",
          "Add translations of Git-owned docs as files in the repository.",
        ),
      ]);
    // The body starts as a copy of the source (rule 3), with each heading's
    // anchor pinned as `{#id}` so translating the text keeps links working.
    if (patch.content === undefined)
      patch.content = pinHeadingIds(
        source.publishedAt ? source.content : source.draftContent,
      );
    result = { ...result, source, locale };
  }
  // A translation uses its source's route unless it sets its own slug (D3).
  if (patch.slug !== undefined) {
    const own = patch.slug.trim() !== "";
    patch.meta = { ...patch.meta, ownSlug: own };
    if (!own) patch.slug = (result.source ?? existing).slug;
  } else if (creating) {
    patch.slug = result.source.draftSlug ?? result.source.slug;
    patch.meta = { ...patch.meta, ownSlug: false };
  }
  return result;
}

export async function saveDocumentation(
  teamId: string,
  documentId: string | null,
  raw: unknown,
  authorAccountId?: string,
  executor?: typeof db,
) {
  if (
    documentId &&
    !(await (executor ?? db).query.documents.findFirst({
      where: scope(teamId, documentId),
    }))
  )
    return null;
  const patch = parseInput(raw, !documentId);
  if (patch.featuredImage !== undefined)
    patch.featuredImage = await resolveFeaturedImage(teamId, patch.featuredImage);
  return withDbTransaction(async (tx) => {
    const settings = await lockSettings(tx, teamId);
    const existing = documentId
      ? await tx.query.documents.findFirst({ where: scope(teamId, documentId) })
      : null;
    if (documentId && !existing) return null;
    if (existing && patch.expectedDraftVersion !== existing.draftVersion)
      throw new DraftConflict(existing.draftVersion);
    const translation = await prepareTranslation(tx, teamId, settings, existing, patch);
    if (settings.source === "editor" && patch.gitSourcePath !== undefined)
      throw new DocsContentError([
        diagnostic(
          "SOURCE_REQUIRES_GIT",
          "Source paths apply to Git-owned documentation.",
        ),
      ]);
    const draft: any = proposed(existing, patch);
    draft.translationOf =
      existing?.translationOf ?? translation?.source?.documentId ?? null;
    draft.locale = existing?.locale ?? translation?.locale ?? null;
    const source =
      settings.source === "git"
        ? await gitDraftSource(tx, teamId, existing, patch.gitSourcePath)
        : null;
    if (source?.sourcePath)
      draft.draftMeta = { ...draft.draftMeta, sourcePath: source.sourcePath };
    const report = await draftReport(teamId, draft, {
      documentId: existing?.documentId,
      executor: tx,
      publicationId: settings.activePublicationId,
    });
    const computed = await derived(draft);
    let row: any;
    if (existing)
      [row] = await tx
        .update(documents)
        .set({
          ...draft,
          ...computed,
          draftGitSource: source,
          draftVersion: existing.draftVersion + 1,
          ...(translation?.markCurrent
            ? {
                translatedFromRevisionId: await sourceActiveRevision(
                  teamId,
                  existing.translationOf!,
                  tx,
                ),
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            scope(teamId, documentId!),
            eq(documents.draftVersion, patch.expectedDraftVersion),
          ),
        )
        .returning();
    else if (translation?.source) {
      [row] = await tx
        .insert(documents)
        .values({
          teamId,
          kind: "doc",
          slug: translation.source.slug,
          authorAccountId,
          ...draft,
          ...computed,
          draftGitSource: source,
          locale: translation.locale,
          translationOf: translation.source.documentId,
          translatedFromRevisionId: await sourceActiveRevision(
            teamId,
            translation.source.documentId,
            tx,
          ),
        })
        .returning();
    } else {
      const slug = await uniqueSlug(slugify(draft.draftTitle), async (candidate) =>
        Boolean(
          await tx.query.documents.findFirst({
            where: and(
              eq(documents.teamId, teamId),
              eq(documents.kind, "doc"),
              eq(documents.slug, candidate),
            ),
          }),
        ),
      );
      [row] = await tx
        .insert(documents)
        .values({
          teamId,
          kind: "doc",
          slug,
          authorAccountId,
          ...draft,
          ...computed,
          draftGitSource: source,
        })
        .returning();
    }
    await tx
      .update(documentationSettings)
      .set({ draftVersion: settings.draftVersion + 1 })
      .where(eq(documentationSettings.teamId, teamId));
    return { ...row, ...report, source: settings.source, saved: true };
  }, executor);
}
export async function validateDocumentation(
  teamId: string,
  input: any,
  principal?: string | null,
) {
  const parsed = documentationValidationBodySchema.safeParse(input);
  if (!parsed.success)
    throw new DocsContentError(
      parsed.error.issues.map((issue) =>
        diagnostic("INVALID_REQUEST", issue.message, {
          fieldPath: issue.path.join("."),
        }),
      ),
    );
  input = parsed.data;
  if (principal)
    await db.transaction(async (tx) => {
      await lockSettings(tx, teamId);
      await reserveDocumentationValidation(tx, teamId, principal);
    });
  const settings = await getDocsSettings(teamId);
  if (input.mode === "document") {
    const existing = input.documentId
      ? await db.query.documents.findFirst({ where: scope(teamId, input.documentId) })
      : null;
    if (input.documentId && !existing) return null;
    const patch = parseInput({ expectedDraftVersion: 1, ...input.draft });
    if (patch.featuredImage !== undefined)
      patch.featuredImage = await resolveFeaturedImage(teamId, patch.featuredImage);
    return draftReport(teamId, proposed(existing, patch), {
      documentId: input.documentId,
      publicationId: settings.activePublicationId,
    });
  }
  const rows = await db.query.documents.findMany({
    where: and(eq(documents.teamId, teamId), eq(documents.kind, "doc")),
  });
  const candidates = rows
    .filter((x) => x.publishedAt && !input.removals.includes(x.documentId))
    .map((x) => ({
      ...x,
      draftSlug: x.slug,
      draftTitle: x.title,
      draftContent: x.content,
      draftMeta: x.meta,
      draftFeaturedImage: x.featuredImage,
    }));
  for (const selected of input.selected) {
    const row = rows.find((x) => x.documentId === selected.documentId);
    if (!row) return null;
    if (row.draftVersion !== selected.expectedDraftVersion)
      throw new DraftConflict(row.draftVersion);
    const i = candidates.findIndex((x) => x.documentId === row.documentId);
    if (i >= 0) candidates.splice(i, 1);
    candidates.push(row as any);
  }
  for (const id of input.removals)
    if (!rows.some((x) => x.documentId === id)) return null;
  const active =
    input.includeSectionChanges === false && settings.activePublicationId
      ? await db.query.documentationPublications.findFirst({
          where: eq(
            documentationPublications.publicationId,
            settings.activePublicationId,
          ),
        })
      : null;
  const sections =
    input.includeSectionChanges === false
      ? (active?.navigation ?? [])
      : await db.query.docSections.findMany({ where: eq(docSections.teamId, teamId) });
  if (
    input.includeSectionChanges === false &&
    candidates.some(
      (row) =>
        row.draftMeta.sectionId &&
        !sections.some((s: any) => s.sectionId === row.draftMeta.sectionId),
    )
  )
    return {
      saved: false,
      publishable: false,
      diagnostics: [
        diagnostic(
          "SECTION_NOT_PUBLISHED",
          "Include Section changes for documents in new Sections.",
          { blocksSave: false, blocksPublish: true },
        ),
      ],
      validatedAgainstPublicationId: settings.activePublicationId,
    };
  const reports = await Promise.all(
    candidates.map((row) =>
      draftReport(
        teamId,
        { ...row, draftSlug: row.draftSlug ?? row.slug },
        {
          documentId: row.documentId,
          candidates,
          sections,
          publicationId: settings.activePublicationId,
        },
      ),
    ),
  );
  // Same rule as publishing: a translation goes live with or after its source.
  const orphans = candidates
    .filter(
      (row) =>
        row.translationOf &&
        input.selected.some((s: any) => s.documentId === row.documentId) &&
        !candidates.some((c) => c.documentId === row.translationOf),
    )
    .map((row) =>
      diagnostic(
        "TRANSLATION_SOURCE_NOT_PUBLISHED",
        "Publish the source page before, or together with, its translation.",
        { documentId: row.documentId, blocksSave: false, blocksPublish: true },
      ),
    );
  return {
    saved: false,
    publishable: !orphans.length && reports.every((x) => x.publishable),
    diagnostics: sortDiagnostics([
      ...orphans,
      ...reports.flatMap((x) => x.diagnostics),
    ]),
    validatedAgainstPublicationId: settings.activePublicationId,
  };
}
export async function updateDocsSettings(teamId: string, input: any) {
  const parsed = updateDocumentationSettingsBodySchema.safeParse(input);
  if (!parsed.success)
    throw new DocsContentError(
      parsed.error.issues.map((issue) =>
        diagnostic("INVALID_REQUEST", issue.message, {
          fieldPath: issue.path.join("."),
        }),
      ),
    );
  input = parsed.data;
  return withDbTransaction(async (tx) => {
    const settings = await lockSettings(tx, teamId);
    if (input.expectedDocsDraftVersion !== settings.draftVersion)
      throw new DraftConflict(settings.draftVersion);
    let languages;
    try {
      languages = await resolveSiteLanguages(tx, teamId, input);
    } catch (error) {
      if (!(error instanceof SiteLanguagesError)) throw error;
      throw new DocsContentError([
        diagnostic(error.code, error.message, { fieldPath: error.fieldPath }),
      ]);
    }
    if (languages) await writeSiteLanguages(tx, teamId, languages);
    const [row] = await tx
      .update(documentationSettings)
      .set({
        ...(input.indexing ? { indexing: input.indexing } : {}),
        draftVersion: settings.draftVersion + 1,
      })
      .where(eq(documentationSettings.teamId, teamId))
      .returning();
    if (input.indexing) await rebuildDocumentationRetrieval(teamId, tx);
    return { ...row, ...(languages ?? (await getSiteLanguages(teamId, tx))) };
  });
}

export async function changeDocumentation(
  teamId: string,
  documentId: string,
  expectedDraftVersion: number | undefined,
  action: "publish" | "discard" | "delete",
) {
  if (action === "publish") {
    return publishSingleDocument(teamId, documentId, expectedDraftVersion);
  }
  return withDbTransaction(async (tx) => {
    const settings = await lockSettings(tx, teamId);
    const existing = await tx.query.documents.findFirst({
      where: scope(teamId, documentId),
    });
    if (!existing) return null;
    if (expectedDraftVersion !== existing.draftVersion)
      throw new DraftConflict(existing.draftVersion);
    if (settings.source !== "editor" && action !== "discard")
      throw new DocsContentError([
        diagnostic("SOURCE_REQUIRES_GIT", "This documentation area is owned by Git."),
      ]);
    if (action === "delete") {
      // Deleting a source page deletes its translations (D9.1 rule 5).
      const translations = existing.translationOf
        ? []
        : await tx.query.documents.findMany({
            where: and(
              eq(documents.teamId, teamId),
              eq(documents.translationOf, documentId),
            ),
          });
      if (existing.publishedAt || translations.some((t: any) => t.publishedAt))
        throw new DocsContentError([
          diagnostic(
            "DOCUMENT_STILL_PUBLISHED",
            "Unpublish documentation before deleting it.",
            { documentId },
          ),
        ]);
      if (translations.length)
        await tx
          .delete(documents)
          .where(
            and(eq(documents.teamId, teamId), eq(documents.translationOf, documentId)),
          );
      await tx
        .delete(documents)
        .where(
          and(
            scope(teamId, documentId),
            eq(documents.draftVersion, expectedDraftVersion),
          ),
        );
      await tx
        .update(documentationSettings)
        .set({ draftVersion: settings.draftVersion + 1 })
        .where(eq(documentationSettings.teamId, teamId));
      return existing;
    }
    const imported =
      settings.source === "git"
        ? await tx.query.documentationGitFiles.findFirst({
            where: and(
              eq(documentationGitFiles.teamId, teamId),
              eq(documentationGitFiles.documentId, documentId),
              isNull(documentationGitFiles.removedAt),
            ),
          })
        : null;
    if (settings.source === "git" && !imported)
      return {
        ...existing,
        source: settings.source,
        saved: false,
        diagnostics: [
          diagnostic(
            "NO_PUBLISHED_REVISION",
            "This draft has no current accepted Git revision to restore.",
            { severity: "warning", blocksSave: false, blocksPublish: false },
          ),
        ],
      };
    if (action === "discard" && settings.source === "editor" && !existing.publishedAt)
      return {
        ...existing,
        source: settings.source,
        saved: false,
        diagnostics: [
          diagnostic(
            "NO_PUBLISHED_REVISION",
            "This draft has no published revision to restore.",
            { severity: "warning", blocksSave: false, blocksPublish: false },
          ),
        ],
      };
    let patch: any;
    let draft: any;
    {
      draft = imported
        ? {
            draftTitle: imported.snapshot.draftTitle,
            draftSlug: imported.snapshot.draftSlug,
            draftContent: imported.snapshot.draftContent,
            draftExcerpt: imported.snapshot.draftExcerpt,
            draftFeaturedImage: imported.snapshot.draftFeaturedImage,
            draftMeta: imported.snapshot.draftMeta,
          }
        : proposed(existing, {
            title: existing.title,
            slug: existing.slug,
            content: existing.content,
            excerpt: existing.excerpt,
            featuredImage: existing.featuredImage,
            meta: existing.meta,
          });
      if (!imported) draft.draftMeta = existing.meta;
      patch = {
        ...draft,
        ...(imported
          ? {
              draftMarkdown: imported.markdown,
              draftHash: imported.snapshot.draftHash,
              draftGitSource: {
                sourcePath: imported.sourcePath,
                base: {
                  commitSha: imported.commitSha,
                  sourcePath: imported.sourcePath,
                  sourceHash: imported.sourceHash,
                },
              },
            }
          : await derived(draft)),
        draftVersion: existing.draftVersion + 1,
      };
      await tx
        .update(documentationSettings)
        .set({ draftVersion: settings.draftVersion + 1 })
        .where(eq(documentationSettings.teamId, teamId));
    }
    const [row] = await tx
      .update(documents)
      .set({ ...patch, updatedAt: new Date() })
      .where(
        and(
          scope(teamId, documentId),
          eq(documents.draftVersion, expectedDraftVersion),
        ),
      )
      .returning();
    return {
      ...row,
      ...(await draftReport(teamId, draft, { documentId })),
      source: settings.source,
      saved: action === "discard",
    };
  });
}
