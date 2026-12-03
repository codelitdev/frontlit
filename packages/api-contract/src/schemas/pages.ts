import { isDocsLocaleSegment } from "../locales";
import { z } from "zod";
import { expectedDraftVersionSchema } from "./common";

/** Matches `@frontlit/page-builder`'s `WidgetInstance` shape (kept loose —
 * `Record<string, any>` — since block settings are intentionally free-form
 * and block-specific). */
export const widgetInstanceSchema = z.object({
  widgetId: z.string(),
  name: z.string(),
  deletable: z.boolean(),
  moveable: z.boolean(),
  shared: z.boolean(),
  settings: z.record(z.any()).optional(),
});

export const pageSeoSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  socialImage: z
    .union([z.string(), z.record(z.any())])
    .nullable()
    .optional(),
  robotsAllowed: z.boolean().optional(),
});

export const pageStatusSchema = z.enum([
  "draft",
  "published",
  "published_with_changes",
]);

export const pageSchema = z.object({
  pageId: z.string(),
  name: z.string(),
  slug: z.string(),
  deletable: z.boolean(),
  status: pageStatusSchema,
  /** The site's draft header/footer differ from the live ones. They are
   * shared by every page, so this is site-wide; publishing any page takes
   * them live and discarding any page's draft resets them. */
  sharedWidgetsHaveChanges: z.boolean(),
  publishedAt: z.string().nullable().optional(),
  // Published fields — what the public site renders.
  layout: z.array(widgetInstanceSchema),
  title: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  socialImage: z
    .union([z.string(), z.record(z.any())])
    .nullable()
    .optional(),
  robotsAllowed: z.boolean().nullable().optional(),
  // Draft fields — what the builder/editor reads and writes.
  /** Increments on every draft write; send it back as `expectedDraftVersion`. */
  draftVersion: z.number().int(),
  draftLayout: z.array(widgetInstanceSchema),
  draftTitle: z.string().nullable().optional(),
  draftDescription: z.string().nullable().optional(),
  draftSocialImage: z
    .union([z.string(), z.record(z.any())])
    .nullable()
    .optional(),
  draftRobotsAllowed: z.boolean().nullable().optional(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  /** A translation's language; null on default-language pages (pages i18n
   * PRD P2). A translation uses its source's name and slug. */
  locale: z.string().nullable().optional(),
  /** A translation's source page. */
  translationOf: z.string().nullable().optional(),
  /** The source's live content changed since this translation was last
   * published or marked up to date. */
  outdated: z.boolean().optional(),
  /** This translation's language has its own draft header or footer. */
  hasLocalizedSharedWidgets: z.boolean().optional(),
  /** The source page's translations in the site's languages. */
  translations: z
    .array(
      z.object({
        locale: z.string(),
        pageId: z.string(),
        status: pageStatusSchema,
        outdated: z.boolean(),
      }),
    )
    .optional(),
  /** Set while pages sync from a Git repository: the page's file there. */
  git: z
    .object({
      path: z.string(),
      editUrl: z.string(),
      repositoryUrl: z.string(),
      branch: z.string(),
      liveSha: z.string().nullable(),
      pullRequest: z
        .object({
          number: z.number(),
          url: z.string(),
          status: z.enum(["open", "merged", "closed"]),
        })
        .nullable(),
    })
    .nullable()
    .optional(),
});

export const pagePullRequestSchema = z.object({ number: z.number(), url: z.string() });

/** A page, or with `translationOf` and `locale` a translation of one: it
 * starts as a copy of the source's live content (or draft when not live). */
export const createPageBodySchema = z.union([
  z.object({ name: z.string().min(1) }),
  z.object({
    translationOf: z.string().min(1).describe("The source page's pageId"),
    locale: z.string().min(1).max(20).describe("One of the site's languages"),
  }),
]);

/** Page content/SEO fields are written to draft columns and promoted by
 * publish. The slug applies immediately. */
export const updatePageBodySchema = z.object({
  name: z.string().optional(),
  slug: z.string().min(1).max(200).optional(),
  layout: z.array(widgetInstanceSchema).optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  socialImage: z
    .union([z.string(), z.record(z.any())])
    .nullable()
    .optional(),
  robotsAllowed: z.boolean().optional(),
  expectedDraftVersion: expectedDraftVersionSchema,
  /** Translation only: it's up to date with its source's live content. */
  markCurrent: z.literal(true).optional(),
  /** Translation only: use the default language's header and footer again. */
  resetSharedWidgets: z.literal(true).optional(),
});

export const listPagesQuerySchema = z.object({
  q: z.string().optional().describe("Search term matched against page name"),
  offset: z.coerce.number().int().min(1).optional(),
  itemsPerPage: z.coerce.number().int().min(1).optional(),
});

/** Page slugs custom pages can't take: they're served by the public site
 * itself (static routes, content feeds' children, previews). */
export const RESERVED_PAGE_SLUGS = [
  "api",
  "embed",
  "opengraph-image",
  "sitemap.xml",
  "robots.txt",
  "favicon.ico",
  "openapi.json",
  "_preview",
  "release-preview",
  "schema",
] as const;

/** Also reserved: language prefixes (`/fr`, `/pt-br`), so enabling a
 * docs language never collides with a page (docs i18n PRD D3). */
export function isReservedPageSlug(slug: string): boolean {
  return (
    (RESERVED_PAGE_SLUGS as readonly string[]).includes(slug) ||
    isDocsLocaleSegment(slug.split("/")[0])
  );
}

/** Standard pages with no translations (pages i18n PRD P4): blog,
 * changelog and the help desk stay single-language, and `/<locale>/docs`
 * is the translated docs area, not a translation of the /docs page. */
export const UNTRANSLATED_PAGE_SLUGS: readonly string[] = [
  "blog",
  "changelog",
  "docs",
  "help",
];

export const siteReleaseSchema = z.object({
  releaseId: z.string(),
  source: z.enum(["builder", "git", "preview"]),
  commitSha: z.string().nullable(),
  summary: z.string().nullable(),
  pageCount: z.number(),
  active: z.boolean(),
  createdAt: z.string(),
});
