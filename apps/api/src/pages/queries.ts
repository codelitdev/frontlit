import { and, count, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import {
  canonicalDocsLocale,
  isReservedPageSlug,
  UNTRANSLATED_PAGE_SLUGS,
} from "@frontlit/api-contract";
import { getSiteLanguages, type SiteLanguages } from "../site/languages";
import { db } from "../db/client";
import {
  pages,
  type SharedWidgetsRow,
  teamSettings,
  type WidgetInstanceRow,
} from "../db/schema";
import { getTeamSettings } from "../settings/queries";
import { isSlugTakenForTeam, slugify, uniqueSlugForTeam } from "./slug";
import {
  InvalidSlugError,
  isUniqueConstraintViolation,
  normalizeEditableSlug,
  SlugConflictError,
} from "../utils/slug";
import {
  canonicalPageLayout,
  createRequiredSharedWidgetPlaceholders,
  hydrateSharedWidgets,
  repairStoredLayout,
  splitSubmittedLayout,
} from "./shared-widgets";
import {
  parsePageFile,
  SchemaValidationError,
  serializePageFile,
  type PageDocument,
} from "@frontlit/page-builder/schema";
import { assertScriptEmbedsAllowed } from "./script-embeds";
import { applyTextEdits, type TextEdit } from "@frontlit/text-editor/blocks";
import { normalizeSocialImage } from "./social-image";
import { getPagesGitBinding, pageGitInfo, PageOwnedByGitError } from "./git-pr";
import {
  assertDraftVersion,
  nextDraftVersion,
  retryOnStaleDraft,
  StaleDraftError,
} from "../utils/draft-version";
import {
  draftChrome,
  draftDocument,
  draftLocalizedChrome,
  draftReleasePage,
  getActiveRelease,
  pageRevisionFile,
  publishBuilderRelease,
  revisionDraftLayout,
  revisionLayout,
  type LoadedRelease,
} from "./releases";

/** Draft/publish status, derived from the page's draft and its entry in
 * the active release (architecture.md §3). */
export type PageStatus = "draft" | "published" | "published_with_changes";

type PageRow = typeof pages.$inferSelect;
type ReleaseEntry = LoadedRelease["pages"][number];

/** A page translation rule was broken (pages i18n PRD P2). */
export class PageTranslationError extends Error {
  constructor(
    readonly code:
      | "INVALID_LOCALE"
      | "TRANSLATION_EXISTS"
      | "NOT_TRANSLATABLE"
      | "SOURCE_OWNED_FIELD"
      | "TRANSLATION_SOURCE_NOT_PUBLISHED",
    message: string,
    readonly status: 400 | 409 = 400,
  ) {
    super(message);
    this.name = "PageTranslationError";
  }
}

function releaseEntry(release: LoadedRelease | null, page: { id: string }) {
  return release?.pages.find((entry) => entry.pageId === page.id) ?? null;
}

export function derivePageStatus(
  page: PageRow,
  entry: ReleaseEntry | null,
): PageStatus {
  if (!entry) return "draft";
  try {
    return pageRevisionFile(draftDocument(page)).hash === entry.revision.hash
      ? "published"
      : "published_with_changes";
  } catch {
    // A draft saved before a schema change no longer validates; it can't
    // equal a release, and the page must still open so it can be fixed.
    return "published_with_changes";
  }
}

/** JSON with object keys sorted, so equal settings compare equal whatever
 * order they were saved in. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/** The draft header/footer differ from the live ones. They are shared by
 * every page and go live with any page's publish, so this is reported
 * once for the site, not folded into each page's own status. */
function sharedWidgetsChanged(
  release: LoadedRelease | null,
  settings: ChromeSettings,
): boolean {
  if (!release) return false;
  const draft = settings.draftSharedWidgets;
  return (
    (["header", "footer"] as const).some(
      (name) =>
        stableJson(draft[name].settings ?? {}) !== stableJson(release.site[name] ?? {}),
    ) ||
    stableJson(draftLocalizedChrome(settings)) !==
      stableJson(release.site.locales ?? {})
  );
}

type ChromeSettings = Pick<
  typeof teamSettings.$inferSelect,
  "draftSharedWidgets" | "draftLocalizedWidgets"
>;

async function getRawPageByPageId(pageId: string) {
  return db.query.pages.findFirst({ where: eq(pages.pageId, pageId) });
}

interface ViewContext {
  release: LoadedRelease | null;
  settings: typeof teamSettings.$inferSelect;
  languages: SiteLanguages;
  /** The viewed pages' sources and translations, for translation summaries. */
  all: PageRow[];
}

/** Covers every page of the team, or only `related` when it's given. */
async function viewContext(teamId: string, related?: PageRow[]): Promise<ViewContext> {
  const [settings, release, languages, all] = await Promise.all([
    getTeamSettings(teamId),
    getActiveRelease(
      teamId,
      db,
      related?.map((row) => row.id),
    ),
    getSiteLanguages(teamId),
    related ?? db.query.pages.findMany({ where: eq(pages.teamId, teamId) }),
  ]);
  return { settings, release, languages, all };
}

/** A translation is outdated when its source's live revision isn't the one
 * it was last brought up to date with (pages i18n PRD P2, docs D10). */
function isOutdated(page: PageRow, release: LoadedRelease | null): boolean {
  if (!page.translationOf) return false;
  const source = release?.pages.find((entry) => entry.pageId === page.translationOf);
  return Boolean(source && page.translatedFromRevisionId !== source.revisionId);
}

/** The admin view of a page: its draft (with draft chrome) plus whatever
 * the active release publishes for it. */
function toPageView(page: PageRow, ctx: ViewContext) {
  const { release, settings } = ctx;
  const entry = releaseEntry(release, page);
  const content = entry?.revision.content;
  const sourceId = page.translationOf ?? page.id;
  const source = ctx.all.find((row) => row.id === sourceId);
  return {
    ...page,
    status: derivePageStatus(page, entry),
    sharedWidgetsHaveChanges: sharedWidgetsChanged(release, settings),
    publishedAt: entry ? release!.createdAt : null,
    layout:
      entry && release
        ? revisionLayout(entry.revision.content, entry.slug, release.site, page.locale)
        : [],
    title: content?.title ?? null,
    description: content?.description ?? null,
    socialImage: (content?.socialImage as Record<string, unknown> | undefined) ?? null,
    robotsAllowed: content ? content.robotsAllowed !== false : null,
    draftLayout: hydrateSharedWidgets(
      page.draftLayout,
      draftChrome(settings, page.locale),
      page.slug,
    ),
    // Pages i18n PRD P2/P7.
    locale: page.locale,
    translationOf: page.translationOf ? (source?.pageId ?? null) : null,
    outdated: isOutdated(page, release),
    /** This language has its own draft header or footer. */
    hasLocalizedSharedWidgets: Boolean(
      page.locale && settings.draftLocalizedWidgets?.[page.locale],
    ),
    /** The source's translations in the site's languages. */
    translations: ctx.all
      .filter(
        (row) =>
          row.translationOf === sourceId &&
          row.locale &&
          ctx.languages.locales.includes(row.locale),
      )
      .map((row) => ({
        locale: row.locale!,
        pageId: row.pageId,
        status: derivePageStatus(row, releaseEntry(release, row)),
        outdated: isOutdated(row, release),
      })),
  };
}

export type PageView = ReturnType<typeof toPageView>;

/** Whether the team's draft header/footer differ from the live ones. */
export async function sharedWidgetsHaveChanges(teamId: string) {
  const [settings, release] = await Promise.all([
    getTeamSettings(teamId),
    getActiveRelease(teamId),
  ]);
  return sharedWidgetsChanged(release, settings);
}

async function viewPages(teamId: string, rows: PageRow[]) {
  const ctx = await viewContext(teamId);
  return rows.map((row) => toPageView(row, ctx));
}

export async function createPage(input: { teamId: string; name: string }) {
  const slug = await uniqueSlugForTeam(input.teamId, slugify(input.name));
  const [page] = await db
    .insert(pages)
    .values({
      teamId: input.teamId,
      name: input.name,
      slug,
      draftLayout: createRequiredSharedWidgetPlaceholders(),
    })
    .returning();
  const [view] = await viewPages(input.teamId, [page]);
  return view;
}

/**
 * Creates `locale`'s translation of a page (pages i18n PRD P2): a page row
 * with the source's slug and name, starting as a copy of the source's live
 * content, or its draft when it isn't live.
 */
export async function createPageTranslation(input: {
  teamId: string;
  sourcePageId: string;
  locale: string;
}) {
  const source = await getRawPageByPageId(input.sourcePageId);
  if (!source || source.teamId !== input.teamId) return null;
  const { locales } = await getSiteLanguages(input.teamId);
  const locale = canonicalDocsLocale(input.locale);
  if (!locale || !locales.includes(locale))
    throw new PageTranslationError(
      "INVALID_LOCALE",
      `Add "${input.locale}" to the site's languages first. Enabled: ${locales.join(", ") || "none"}.`,
    );
  if (source.translationOf)
    throw new PageTranslationError(
      "NOT_TRANSLATABLE",
      "Translate the source page, not a translation.",
    );
  if (UNTRANSLATED_PAGE_SLUGS.includes(source.slug))
    throw new PageTranslationError(
      "NOT_TRANSLATABLE",
      `/${source.slug} isn't translated as a page: blog, changelog and help desk stay in the default language, and docs translate in Docs.`,
    );
  const entry = releaseEntry(await getActiveRelease(input.teamId), source);
  const content = entry?.revision.content;
  try {
    const [page] = await db
      .insert(pages)
      .values({
        teamId: input.teamId,
        name: source.name,
        slug: source.slug,
        locale,
        translationOf: source.id,
        translatedFromRevisionId: entry?.revisionId ?? null,
        ...(content
          ? {
              draftLayout: revisionDraftLayout(content, source.slug),
              draftTitle: content.title ?? null,
              draftDescription: content.description ?? null,
              draftSocialImage:
                (content.socialImage as Record<string, unknown> | undefined) ?? null,
              draftRobotsAllowed: content.robotsAllowed ?? null,
            }
          : {
              draftLayout: source.draftLayout,
              draftTitle: source.draftTitle,
              draftDescription: source.draftDescription,
              draftSocialImage: source.draftSocialImage,
              draftRobotsAllowed: source.draftRobotsAllowed,
            }),
      })
      .returning();
    return getPageByPageId(page.pageId);
  } catch (error) {
    if (isUniqueConstraintViolation(error))
      throw new PageTranslationError(
        "TRANSLATION_EXISTS",
        `This page already has a ${locale} translation.`,
        409,
      );
    throw error;
  }
}

export async function listPages(input: {
  teamId: string;
  q?: string;
  offset?: number;
  itemsPerPage?: number;
}) {
  // Translations are listed with their source (`translations`).
  const conditions = [eq(pages.teamId, input.teamId), isNull(pages.translationOf)];
  if (input.q) conditions.push(ilike(pages.name, `%${input.q}%`));

  const offset = ((input.offset ?? 1) - 1) * (input.itemsPerPage ?? 20);
  const limit = input.itemsPerPage ?? 20;

  const items = await db.query.pages.findMany({
    where: and(...conditions),
    limit,
    offset,
    orderBy: (row, { desc }) => desc(row.updatedAt),
  });
  return viewPages(input.teamId, items);
}

export async function countPages(input: { teamId: string; q?: string }) {
  const conditions = [eq(pages.teamId, input.teamId), isNull(pages.translationOf)];
  if (input.q) conditions.push(ilike(pages.name, `%${input.q}%`));

  const [{ value }] = await db
    .select({ value: count() })
    .from(pages)
    .where(and(...conditions));
  return value;
}

export async function getPageByPageId(pageId: string) {
  const page = await getRawPageByPageId(pageId);
  if (!page) return undefined;
  // The builder reads this after every autosave: load only the page, its
  // source and the source's translations, not the whole site.
  const sourceId = page.translationOf ?? page.id;
  const related = await db.query.pages.findMany({
    where: and(
      eq(pages.teamId, page.teamId),
      or(eq(pages.id, sourceId), eq(pages.translationOf, sourceId)),
    ),
  });
  const view = toPageView(page, await viewContext(page.teamId, related));
  return { ...view, git: await pageGitInfo(page) };
}

export interface PageWriteOptions {
  /** The caller may add script embeds (`mayRunSiteCode`). Off by default. */
  allowScripts?: boolean;
}

/** Someone who may not add scripts can still keep, move or restore the ones
 * already in the page's draft or live version. */
async function checkScriptEmbeds(
  page: PageRow,
  layout: WidgetInstanceRow[],
  { allowScripts = false }: PageWriteOptions,
) {
  if (allowScripts) return;
  const live = releaseEntry(await getActiveRelease(page.teamId, db, [page.id]), page);
  assertScriptEmbedsAllowed(layout, [
    ...page.draftLayout,
    ...(live ? revisionDraftLayout(live.revision.content, page.slug) : []),
  ]);
}

/** Writes builder/SEO fields to draft columns. The slug is intentionally
 * immediate: renaming a published page publishes a release that moves it,
 * without publishing unrelated draft content. */
export async function updatePage(
  teamId: string,
  pageId: string,
  patch: Partial<{
    name: string;
    slug: string;
    layout: WidgetInstanceRow[];
    title: string;
    description: string;
    socialImage: string | Record<string, unknown> | null;
    robotsAllowed: boolean;
    expectedDraftVersion: number;
    /** Translation only: it's up to date with its source's live content. */
    markCurrent: boolean;
    /** Translation only: drop this language's own header and footer. */
    resetSharedWidgets: boolean;
  }>,
  options: PageWriteOptions = {},
) {
  const existing = await getRawPageByPageId(pageId);
  if (!existing || existing.teamId !== teamId) return null;
  if (patch.layout) await checkScriptEmbeds(existing, patch.layout, options);
  const { expectedDraftVersion } = patch;
  if (
    existing.translationOf &&
    ((patch.name !== undefined && patch.name !== existing.name) ||
      (patch.slug !== undefined && patch.slug !== existing.slug))
  )
    throw new PageTranslationError(
      "SOURCE_OWNED_FIELD",
      "A translation's name and URL come from its source page.",
    );
  // Checked before the slug move below, which commits on its own.
  assertDraftVersion(existing.draftVersion, expectedDraftVersion);

  const {
    name,
    slug: requestedSlug,
    layout,
    title,
    description,
    socialImage,
    robotsAllowed,
  } = patch;

  const normalizedSocialImage =
    socialImage !== undefined
      ? socialImage
        ? normalizeSocialImage(socialImage)
        : null
      : undefined;

  let slug: string | undefined;
  if (
    requestedSlug !== undefined &&
    requestedSlug !== existing.slug &&
    (await getPagesGitBinding(teamId))
  )
    throw new PageOwnedByGitError();
  if (requestedSlug !== undefined && !existing.translationOf) {
    if (existing.slug === "" || !existing.deletable) {
      throw new InvalidSlugError(
        `The ${existing.name} URL is fixed at /${existing.slug}.`,
      );
    }
    slug = normalizeEditableSlug(requestedSlug);
    if (isReservedPageSlug(slug)) {
      throw new InvalidSlugError(`/${slug} is reserved by the site.`);
    }
    if (await isSlugTakenForTeam(teamId, slug, existing.id)) {
      throw new SlugConflictError("That slug is already in use.");
    }
  }
  const settings =
    layout !== undefined || patch.resetSharedWidgets
      ? await getTeamSettings(teamId)
      : null;
  const splitLayout =
    layout !== undefined && settings
      ? splitSubmittedLayout(
          canonicalPageLayout(layout),
          draftChrome(settings, existing.locale),
          existing.slug,
        )
      : null;
  const chromeUpdate =
    settings && (splitLayout || patch.resetSharedWidgets)
      ? chromeDraftUpdate(
          settings,
          existing.locale,
          splitLayout?.sharedWidgets ?? null,
          Boolean(patch.resetSharedWidgets),
        )
      : null;
  const markCurrent =
    patch.markCurrent && existing.translationOf
      ? {
          translatedFromRevisionId:
            (await getActiveRelease(teamId))?.pages.find(
              (entry) => entry.pageId === existing.translationOf,
            )?.revisionId ?? null,
        }
      : {};

  // A published page's new URL goes live with a release that moves it, in
  // the same transaction as the slug change.
  const moved =
    slug !== undefined &&
    slug !== existing.slug &&
    releaseEntry(await getActiveRelease(teamId), existing) !== null;
  try {
    if (moved) {
      const summary = `Moved ${existing.name} to /${slug}`;
      await publishBuilderRelease(
        teamId,
        { summary, publishChrome: false },
        async (entries, tx) => {
          // Translations use their source's slug (pages i18n PRD P2).
          const moving = [existing.id, ...(await translationIds(tx, existing.id))];
          await tx
            .update(pages)
            .set({ slug, updatedAt: new Date() })
            .where(inArray(pages.id, moving));
          return entries.map((entry) =>
            entry.pageId && moving.includes(entry.pageId)
              ? { ...entry, slug: slug! }
              : entry,
          );
        },
      );
    }
    await db.transaction(async (tx) => {
      if (chromeUpdate && settings) {
        await tx
          .update(teamSettings)
          .set({ ...chromeUpdate, updatedAt: new Date() })
          .where(eq(teamSettings.id, settings.id));
      }
      if (slug !== undefined && !moved && !existing.translationOf)
        await tx
          .update(pages)
          .set({ slug, updatedAt: new Date() })
          .where(eq(pages.translationOf, existing.id));
      const changesDraft =
        splitLayout !== null ||
        title !== undefined ||
        description !== undefined ||
        normalizedSocialImage !== undefined ||
        robotsAllowed !== undefined;
      const [row] = await tx
        .update(pages)
        .set({
          ...(changesDraft
            ? { draftVersion: nextDraftVersion(pages.draftVersion) }
            : {}),
          ...(name !== undefined ? { name } : {}),
          ...(slug !== undefined && !moved ? { slug } : {}),
          ...(splitLayout ? { draftLayout: splitLayout.storedLayout } : {}),
          ...(title !== undefined ? { draftTitle: title } : {}),
          ...(description !== undefined ? { draftDescription: description } : {}),
          ...(normalizedSocialImage !== undefined
            ? { draftSocialImage: normalizedSocialImage }
            : {}),
          ...(robotsAllowed !== undefined ? { draftRobotsAllowed: robotsAllowed } : {}),
          ...markCurrent,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(pages.id, existing.id),
            // Only a draft change is compared here: a slug-only save already
            // passed the check above, and a slug move has committed by now.
            changesDraft && expectedDraftVersion !== undefined
              ? eq(pages.draftVersion, expectedDraftVersion)
              : undefined,
          ),
        )
        .returning({ draftVersion: pages.draftVersion });
      // Someone wrote the draft between the check above and this update.
      if (!row) {
        const current = await tx.query.pages.findFirst({
          where: eq(pages.id, existing.id),
        });
        throw new StaleDraftError(current?.draftVersion ?? existing.draftVersion);
      }
    });
  } catch (error) {
    if (slug !== undefined && isUniqueConstraintViolation(error)) {
      throw new SlugConflictError("That slug is already in use.");
    }
    throw error;
  }
  return getPageByPageId(pageId);
}

async function translationIds(
  executor: Pick<typeof db, "query">,
  sourceId: string,
): Promise<string[]> {
  const rows = await executor.query.pages.findMany({
    where: eq(pages.translationOf, sourceId),
    columns: { id: true },
  });
  return rows.map((row) => row.id);
}

/**
 * The `team_settings` change for a saved header and footer (pages i18n PRD
 * P3). A default-language page edits the default chrome. A translation
 * keeps its own version once it differs from the default one, and
 * `reset` drops it.
 */
function chromeDraftUpdate(
  settings: ChromeSettings,
  locale: string | null,
  saved: SharedWidgetsRow | null,
  reset: boolean,
): Partial<ChromeSettings> {
  if (!locale) return saved ? { draftSharedWidgets: saved } : {};
  const { [locale]: own, ...others } = settings.draftLocalizedWidgets ?? {};
  if (reset) return { draftLocalizedWidgets: others };
  if (!saved) return {};
  const next: Partial<SharedWidgetsRow> = {};
  for (const name of ["header", "footer"] as const) {
    const differs =
      stableJson(saved[name].settings ?? {}) !==
      stableJson(settings.draftSharedWidgets[name].settings ?? {});
    if (own?.[name] || differs) next[name] = saved[name];
  }
  return {
    draftLocalizedWidgets: Object.keys(next).length
      ? { ...others, [locale]: next }
      : others,
  };
}

/** The stored draft no longer matches the block schemas (saved before a
 * schema change), so it has no page file to edit. */
export class InvalidStoredDraftError extends Error {
  constructor(readonly cause: SchemaValidationError) {
    super(cause.message);
    this.name = "InvalidStoredDraftError";
  }
}

/** The page's draft as its canonical page file: what `editPageDraft` edits. */
export function draftPageFile(page: Parameters<typeof draftDocument>[0]): string {
  return serializePageFile(draftDocument(page));
}

type RawPage = NonNullable<Awaited<ReturnType<typeof getRawPageByPageId>>>;

/**
 * Writes the page's draft (layout and SEO) from page file text that
 * `toFile` builds from the stored page. Block bookkeeping is rebuilt as Git
 * sync and rollback do: positional widget ids and the required header/footer
 * and data slot. The shared header/footer are not part of the file and stay
 * untouched. Saves only if nobody wrote the draft since it was read
 * (`StaleDraftError`).
 */
async function writeDraftPageFile(
  teamId: string,
  pageId: string,
  toFile: (existing: RawPage) => string,
  options: PageWriteOptions,
  expectedDraftVersion?: number,
) {
  const existing = await getRawPageByPageId(pageId);
  if (!existing || existing.teamId !== teamId) return null;
  assertDraftVersion(existing.draftVersion, expectedDraftVersion);
  const edited: PageDocument = parsePageFile(toFile(existing));
  const draftLayout = repairStoredLayout(
    revisionDraftLayout(edited as never, existing.slug),
    existing.slug,
  );
  await checkScriptEmbeds(existing, draftLayout, options);
  const [row] = await db
    .update(pages)
    .set({
      draftLayout,
      draftTitle: edited.title ?? null,
      draftDescription: edited.description ?? null,
      draftSocialImage: (edited.socialImage as Record<string, unknown>) ?? null,
      draftRobotsAllowed: edited.robotsAllowed ?? null,
      draftVersion: nextDraftVersion(pages.draftVersion),
      updatedAt: new Date(),
    })
    .where(
      and(eq(pages.id, existing.id), eq(pages.draftVersion, existing.draftVersion)),
    )
    .returning({ id: pages.id });
  if (!row) {
    const current = await getRawPageByPageId(pageId);
    throw new StaleDraftError(current?.draftVersion ?? existing.draftVersion);
  }
  return getPageByPageId(pageId);
}

/**
 * Applies exact-match `edits` to the page's draft through its page file
 * (`draftPageFile`). The edits are re-applied to the current draft when
 * another write lands first, so `StaleDraftError` means the draft kept
 * changing.
 */
export function editPageDraft(
  teamId: string,
  pageId: string,
  edits: readonly TextEdit[],
  options: PageWriteOptions = {},
) {
  return retryOnStaleDraft(() =>
    writeDraftPageFile(
      teamId,
      pageId,
      (existing) => {
        let file: string;
        try {
          file = draftPageFile(existing);
        } catch (error) {
          if (error instanceof SchemaValidationError)
            throw new InvalidStoredDraftError(error);
          throw error;
        }
        return applyTextEdits(file, edits);
      },
      options,
    ),
  );
}

/** Page file fields `replacePageDraftLayout` sets whole; the layout is in
 * page file form (rich text as Markdown, no header or footer). */
export interface PageFileFields {
  layout: unknown[];
  title?: string;
  description?: string;
  robotsAllowed?: boolean;
}

/**
 * Replaces the draft layout, and any SEO fields given, from page file form:
 * what MCP update_page writes. The current layout is not read, so this also
 * repairs a stored draft that no longer matches the block schemas. Without
 * `expectedDraftVersion` it overwrites whatever draft is current.
 */
export function replacePageDraftLayout(
  teamId: string,
  pageId: string,
  fields: PageFileFields,
  expectedDraftVersion?: number,
  options: PageWriteOptions = {},
) {
  const given = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );
  const write = () =>
    writeDraftPageFile(
      teamId,
      pageId,
      (existing) =>
        JSON.stringify({
          ...JSON.parse(serializePageFile({ ...draftDocument(existing), layout: [] })),
          ...given,
        }),
      options,
      expectedDraftVersion,
    );
  return expectedDraftVersion === undefined ? retryOnStaleDraft(write) : write();
}

/** Publishes the page's draft (and the draft header/footer) as a new
 * active site release. */
export async function publishPage(teamId: string, pageId: string) {
  const existing = await getRawPageByPageId(pageId);
  if (!existing || existing.teamId !== teamId) return null;
  if (await getPagesGitBinding(teamId)) throw new PageOwnedByGitError();

  if (existing.locale) {
    const { locales } = await getSiteLanguages(teamId);
    if (!locales.includes(existing.locale))
      throw new PageTranslationError(
        "INVALID_LOCALE",
        `Add "${existing.locale}" to the site's languages to publish this translation.`,
      );
  }

  const summary = `Published ${existing.name}${existing.locale ? ` (${existing.locale})` : ""}`;
  await publishBuilderRelease(
    teamId,
    { summary, publishChrome: true },
    async (entries, tx) => {
      if (existing.translationOf) {
        // A translation goes live with or after its source (P2).
        const source = entries.find((entry) => entry.pageId === existing.translationOf);
        if (!source)
          throw new PageTranslationError(
            "TRANSLATION_SOURCE_NOT_PUBLISHED",
            "Publish the source page before its translation.",
            409,
          );
        await tx
          .update(pages)
          .set({ translatedFromRevisionId: source.revisionId })
          .where(eq(pages.id, existing.id));
      }
      const next = await draftReleasePage(tx, existing);
      return [...entries.filter((entry) => entry.pageId !== existing.id), next];
    },
  );
  return getPageByPageId(pageId);
}

/** Resets the page's draft (and the draft header/footer) to what's live. */
export async function discardPageDraft(teamId: string, pageId: string) {
  const existing = await getRawPageByPageId(pageId);
  if (!existing || existing.teamId !== teamId) return null;
  const [settings, release] = await Promise.all([
    getTeamSettings(teamId),
    getActiveRelease(teamId),
  ]);
  const entry = releaseEntry(release, existing);
  if (!release) return getPageByPageId(pageId);

  await db.transaction(async (tx) => {
    await tx
      .update(teamSettings)
      .set({
        draftSharedWidgets: {
          header: {
            ...settings.draftSharedWidgets.header,
            settings: release.site.header,
          },
          footer: {
            ...settings.draftSharedWidgets.footer,
            settings: release.site.footer,
          },
        },
        draftLocalizedWidgets: Object.fromEntries(
          Object.entries(release.site.locales ?? {}).map(([locale, chrome]) => [
            locale,
            {
              ...(chrome.header
                ? {
                    header: {
                      ...settings.draftSharedWidgets.header,
                      settings: chrome.header,
                    },
                  }
                : {}),
              ...(chrome.footer
                ? {
                    footer: {
                      ...settings.draftSharedWidgets.footer,
                      settings: chrome.footer,
                    },
                  }
                : {}),
            },
          ]),
        ),
        updatedAt: new Date(),
      })
      .where(eq(teamSettings.id, settings.id));
    if (entry) {
      const content = entry.revision.content;
      await tx
        .update(pages)
        .set({
          draftLayout: revisionDraftLayout(content, existing.slug),
          draftTitle: content.title ?? null,
          draftDescription: content.description ?? null,
          draftSocialImage: (content.socialImage as Record<string, unknown>) ?? null,
          draftRobotsAllowed: content.robotsAllowed ?? null,
          draftVersion: nextDraftVersion(pages.draftVersion),
          updatedAt: new Date(),
        })
        .where(eq(pages.id, existing.id));
    }
  });
  return getPageByPageId(pageId);
}

/** Unauthenticated, published-only read for public rendering: the page at
 * `slug` in the team's active release. With a `locale` other than the
 * default one it's that language's translation, or the default-language
 * page in that language's header and footer (`fallback`, pages i18n PRD P4). */
export async function getPublishedPageBySlug(
  teamId: string,
  slug: string,
  /** Render this release instead of the active one (signed previews). */
  releaseOverride?: LoadedRelease | null,
  locale?: string | null,
) {
  const [release, languages] = await Promise.all([
    releaseOverride ?? getActiveRelease(teamId),
    getSiteLanguages(teamId),
  ]);
  const requested = locale ? canonicalDocsLocale(locale) : null;
  if (locale && !requested) return null;
  const target = requested && requested !== languages.defaultLocale ? requested : null;
  if (target && !languages.locales.includes(target)) return null;
  const source = release?.pages.find((page) => page.slug === slug && !page.locale);
  if (!release || !source) return null;
  const live = release.pages.filter(
    (page) =>
      page.slug === slug && page.locale && languages.locales.includes(page.locale),
  );
  const translated = target ? live.find((page) => page.locale === target) : undefined;
  const entry = translated ?? source;
  const page = entry.pageId
    ? await db.query.pages.findFirst({ where: eq(pages.id, entry.pageId) })
    : undefined;
  const content = entry.revision.content;
  return {
    pageId: page?.pageId ?? "",
    name: entry.name,
    slug: entry.slug,
    layout: revisionLayout(content, entry.slug, release.site, target),
    title: content.title ?? null,
    description: content.description ?? null,
    socialImage: (content.socialImage as Record<string, unknown> | undefined) ?? null,
    robotsAllowed: content.robotsAllowed !== false,
    publishedAt: release.createdAt,
    updatedAt: release.createdAt,
    /** The language shown; null for the default one. */
    locale: target,
    /** No live translation in `locale`: this is the default-language page. */
    fallback: Boolean(target && !translated),
    /** Languages this page is live in, default first, for hreflang. */
    translatedLocales: [languages.defaultLocale, ...live.map((page) => page.locale!)],
  };
}

/** Every page in the active release, for the sitemap. Translations carry
 * their language; ones in a language the site dropped are left out. */
export async function listPublishedPages(teamId: string) {
  const [release, languages] = await Promise.all([
    getActiveRelease(teamId),
    getSiteLanguages(teamId),
  ]);
  return (release?.pages ?? [])
    .filter((entry) => !entry.locale || languages.locales.includes(entry.locale))
    .map((entry) => ({
      slug: entry.slug,
      locale: entry.locale ?? null,
      title: entry.revision.content.title || entry.name,
      description: entry.revision.content.description ?? null,
      robotsAllowed: entry.revision.content.robotsAllowed !== false,
      // A revision is created when its content first appears, so this only
      // moves when the page itself changes.
      publishedAt: entry.revision.createdAt,
      updatedAt: entry.revision.createdAt,
    }));
}

export async function deletePage(teamId: string, pageId: string) {
  const existing = await getRawPageByPageId(pageId);
  if (!existing || existing.teamId !== teamId)
    return { ok: false as const, reason: "not_found" as const };
  // A translation can always go; a standard page's source can't.
  if (!existing.deletable && !existing.translationOf)
    return { ok: false as const, reason: "not_deletable" as const };
  if (await getPagesGitBinding(teamId)) throw new PageOwnedByGitError();
  const active = await getActiveRelease(teamId);
  // Deleting a source deletes its translations (FK cascade) too.
  const removed = [existing.id, ...(await translationIds(db, existing.id))];
  if (active?.pages.some((entry) => entry.pageId && removed.includes(entry.pageId))) {
    // Unpublish and delete together.
    const summary = `Deleted ${existing.name}${existing.locale ? ` (${existing.locale})` : ""}`;
    await publishBuilderRelease(
      teamId,
      { summary, publishChrome: false },
      async (entries, tx) => {
        await tx.delete(pages).where(eq(pages.id, existing.id));
        return entries.filter(
          (entry) => !entry.pageId || !removed.includes(entry.pageId),
        );
      },
    );
  } else {
    await db.delete(pages).where(eq(pages.id, existing.id));
  }
  return { ok: true as const };
}
