import { z } from "zod";
import { textEditorContentSchema } from "./documents";
import { featuredImageSchema } from "./featured-image";
import { widgetInstanceSchema } from "./pages";

/** Published-only projection of a document, served by the unauthenticated
 * `/public/*` API group (architecture.md §5.4). Never includes `draft*`
 * fields or internal ids. */
export function makePublicDocumentSchema<M extends z.ZodTypeAny>(metaSchema: M) {
  return z.object({
    documentId: z.string(),
    slug: z.string(),
    title: z.string().nullable(),
    content: textEditorContentSchema.nullable(),
    excerpt: z.string().nullable(),
    featuredImage: featuredImageSchema.nullable(),
    meta: metaSchema,
    createdAt: z.string().nullable(),
    publishedAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
  });
}

export const publicArticleAuthorSchema = z.object({
  name: z.string(),
  imageUrl: z.string().nullable(),
});

/** Published-only projection of a page, served by `GET
 * /public/:teamId/pages/:slug` (architecture.md §5.4). */
export const publicPageSchema = z.object({
  pageId: z.string(),
  name: z.string(),
  slug: z.string(),
  layout: z.array(widgetInstanceSchema),
  title: z.string().nullable(),
  description: z.string().nullable(),
  socialImage: z.record(z.any()).nullable(),
  robotsAllowed: z.boolean().nullable(),
  publishedAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const sitemapEntryKindSchema = z.enum(["page", "blog", "doc", "changelog"]);

export const sitemapEntrySchema = z.object({
  kind: sitemapEntryKindSchema,
  path: z.string(),
  /** Page or document title, for link lists like `/llms.txt`. */
  title: z.string().nullable().optional(),
  lastmod: z.string().nullable(),
  /** Docs translations: the language of this URL (docs i18n PRD D8). */
  locale: z.string().nullable().optional(),
  /** hreflang → path for every language of this page, plus `x-default`. */
  alternates: z.record(z.string()).optional(),
});

export const sitemapResponseSchema = z.object({
  items: z.array(sitemapEntrySchema),
});
