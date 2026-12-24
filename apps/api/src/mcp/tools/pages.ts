import { StaleDraftError, staleDraftBody } from "../../utils/draft-version";
import type { McpToolRegistrar } from "../tool-registry";
import { z } from "zod";
import { pageSchema, successMessageSchema } from "@frontlit/api-contract";
import {
  countPages,
  createPage,
  createPageTranslation,
  deletePage,
  discardPageDraft,
  draftPageFile,
  editPageDraft,
  getPageByPageId,
  InvalidStoredDraftError,
  listPages,
  PageTranslationError,
  sharedWidgetsHaveChanges,
  publishPage,
  replacePageDraftLayout,
  updatePage,
  type PageView,
} from "../../pages/queries";
import {
  AUTH_ERROR,
  INTERNAL_ERROR,
  NOT_FOUND,
  editableTextResult,
  errorResult,
  jsonResult,
} from "./responses";
import { textEditErrorResult, textEditsField } from "./documents";
import { TextEditError } from "@frontlit/text-editor/blocks";
import { getTeamId, mayRunSiteCodeInTool } from "./auth";
import { listPaging, listPagingInput } from "./paging";
import { omitInternal, serializeDates } from "../../utils/public";
import {
  CHROME_BLOCK_NAMES,
  CONTENT_FEED_BLOCK,
  DATA_SLOT_BLOCK,
  PAGE_SCHEMA_URL,
  PAGE_TEXT_FORMAT,
  SchemaValidationError,
  toFileSettings,
} from "@frontlit/page-builder/schema";
import { ScriptEmbedForbiddenError } from "../../pages/script-embeds";
import { InvalidPageLayoutError } from "../../pages/shared-widgets";
import { PageOwnedByGitError } from "../../pages/git-pr";

const pageSummarySchema = pageSchema
  .pick({
    pageId: true,
    name: true,
    slug: true,
    status: true,
    publishedAt: true,
    updatedAt: true,
    robotsAllowed: true,
    translations: true,
  })
  .extend({
    draftRobotsAllowed: z
      .boolean()
      .describe(
        "Whether search engines may index the page once its draft is published.",
      ),
  });

/** A stored draft that no longer matches the block schemas (saved before a
 * schema change) has no page file. Report why, with the draft layout, so an
 * agent can repair it with update_page. */
function invalidDraftResult(error: SchemaValidationError, page?: PageView) {
  return {
    ...jsonResult({
      error:
        "This page's draft no longer matches the page schema, so it has no page file to edit. layout is the draft in page file form; the listed blocks keep their stored settings. Fix those blocks and send the whole layout to update_page, then use edit_page.",
      code: "INVALID_STORED_DRAFT",
      diagnostics: error.diagnostics,
      ...(page
        ? {
            layout: repairableLayout(page.draftLayout),
            draftTitle: page.draftTitle,
            draftDescription: page.draftDescription,
          }
        : {}),
    }),
    isError: true,
  };
}

/** A stored layout in page file form, as update_page takes it. A block whose
 * settings no longer match its schema keeps its stored settings, for the
 * agent to fix; diagnostics index blocks the same way. */
function repairableLayout(layout: PageView["draftLayout"]) {
  return layout
    .filter((block) => !(CHROME_BLOCK_NAMES as readonly string[]).includes(block.name))
    .map((block) => {
      if (block.name === DATA_SLOT_BLOCK) return { name: CONTENT_FEED_BLOCK };
      try {
        const settings = toFileSettings(block.name, block.settings);
        return Object.keys(settings).length
          ? { name: block.name, settings }
          : { name: block.name };
      } catch (error) {
        if (!(error instanceof SchemaValidationError)) throw error;
        return { name: block.name, settings: block.settings ?? {} };
      }
    });
}

/** get_page: the page with its draft as page file text instead of layouts. */
const pageFileViewSchema = pageSchema
  .omit({
    layout: true,
    draftLayout: true,
    draftTitle: true,
    draftDescription: true,
    draftSocialImage: true,
    draftRobotsAllowed: true,
  })
  .extend({
    draftFile: z
      .string()
      .describe(
        "The draft (layout and SEO) as its page file; edit_page changes exactly this text.",
      ),
  });

const pageEditResultSchema = z.object({
  pageId: z.string(),
  status: pageSchema.shape.status,
  draftVersion: z.number().int(),
  updatedAt: z.string().nullable(),
});

/** List items carry no layouts: those make a list too large for MCP
 * clients, which truncate the result before the status fields. */
function toPageSummary(page: PageView) {
  return serializeDates({
    pageId: page.pageId,
    name: page.name,
    slug: page.slug,
    status: page.status,
    publishedAt: page.publishedAt,
    updatedAt: page.updatedAt,
    robotsAllowed: page.robotsAllowed,
    // Unset means the default: indexable.
    draftRobotsAllowed: page.draftRobotsAllowed !== false,
    translations: page.translations,
  });
}

function toPublicPage<T extends Record<string, unknown>>(page: T) {
  return serializeDates(omitInternal(page, "teamId", "translatedFromRevisionId"));
}

/** A broken translation rule, with its code (pages i18n PRD P2). */
function translationErrorResult(error: PageTranslationError) {
  return { ...jsonResult({ error: error.message, code: error.code }), isError: true };
}

export function registerPageTools(server: McpToolRegistrar): void {
  server.registerTool(
    "list_pages",
    {
      description:
        "Lists the team's pages, most recently edited first, as summaries: status (draft, published or published_with_changes, for the page's own content), publishedAt, robotsAllowed (live page; null when unpublished) and draftRobotsAllowed, without layouts. Translations aren't listed on their own: each page's translations lists them per language with their status and outdated (the source's live content changed since the translation was last published or marked up to date). sharedWidgetsHaveChanges is true when the site's shared header/footer have unpublished edits; publishing any page takes them live. Use get_page for a page's layout. Results are paged; total is the number of matching pages.",
      inputSchema: {
        q: z.string().optional().describe("Search term matched against page name"),
        ...listPagingInput,
      },
      outputSchema: z.object({
        items: z.array(pageSummarySchema),
        total: z.number(),
        sharedWidgetsHaveChanges: z
          .boolean()
          .describe("The shared header/footer have unpublished edits."),
      }),
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        const [items, total, sharedChanges] = await Promise.all([
          listPages({ teamId, q: args.q, ...listPaging(args) }),
          countPages({ teamId, q: args.q }),
          sharedWidgetsHaveChanges(teamId),
        ]);
        return jsonResult({
          items: items.map(toPageSummary),
          total,
          sharedWidgetsHaveChanges: sharedChanges,
        });
      } catch {
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "create_page",
    {
      description:
        "Creates a new page with the team's required shared header and footer. With translationOf and locale instead of name, creates that page's translation in one of the site's languages (see get_team_settings locales): it uses the source's name and URL, served at /<locale>/<slug>, and starts as a copy of the source's live content (its draft when not live). Translate its text with edit_page, then publish_page; the source must be live first.",
      inputSchema: {
        name: z.string().min(1).optional(),
        translationOf: z.string().optional().describe("The source page's pageId"),
        locale: z.string().optional().describe("The translation's language, e.g. fr"),
      },
      outputSchema: pageSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        if (args.translationOf || args.locale) {
          if (!args.translationOf || !args.locale)
            return errorResult("Pass both translationOf and locale.");
          const page = await createPageTranslation({
            teamId,
            sourcePageId: args.translationOf,
            locale: args.locale,
          });
          if (!page) return NOT_FOUND;
          return jsonResult(toPublicPage(page));
        }
        if (!args.name) return errorResult("Pass a name.");
        const page = await createPage({
          teamId,
          name: args.name,
        });
        return jsonResult(toPublicPage(page));
      } catch (error) {
        if (error instanceof PageTranslationError) return translationErrorResult(error);
        if (error instanceof PageOwnedByGitError) return errorResult(error.message);
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "get_page",
    {
      description: `Fetches a single page by id: name, slug, status, draftVersion and the published SEO fields, plus draftFile, the draft as its page file (${PAGE_SCHEMA_URL}: layout and SEO, rich text as Markdown, defaults omitted), also returned verbatim as its own text block. Copy old_str values for edit_page from it; inside JSON strings, line breaks are \\n and quotes are \\". To change part of the page, use edit_page; update_page replaces whole fields. The shared header/footer are not part of the page file.`,
      inputSchema: { pageId: z.string() },
      outputSchema: pageFileViewSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        const page = await getPageByPageId(args.pageId);
        if (!page || page.teamId !== teamId) return NOT_FOUND;
        const {
          layout: _layout,
          draftLayout: _draftLayout,
          draftTitle: _title,
          draftDescription: _description,
          draftSocialImage: _socialImage,
          draftRobotsAllowed: _robots,
          ...rest
        } = toPublicPage(page) as Record<string, unknown>;
        let file: string;
        try {
          file = draftPageFile(page);
        } catch (error) {
          if (error instanceof SchemaValidationError)
            return invalidDraftResult(error, page);
          throw error;
        }
        return editableTextResult(rest, "draftFile", file);
      } catch {
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "edit_page",
    {
      description: `Changes part of a page's draft (layout and SEO) with exact-match replacements on the draftFile get_page returns, without resending the layout. Each old_str must match exactly once (JSON escaping included); all edits apply or none do. Blocks can be changed, added, removed or reordered; only the team owner can add or change script embeds. A failed match returns EDIT_NOT_FOUND or EDIT_AMBIGUOUS with the edit's index (re-read with get_page); an invalid page returns the schema errors. Edits made at the same moment as another save are re-applied to the newer draft. Writes only the draft; call publish_page to make it live. Replies without the page. ${PAGE_TEXT_FORMAT}`,
      inputSchema: { pageId: z.string(), edits: textEditsField },
      outputSchema: pageEditResultSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        const page = await editPageDraft(teamId, args.pageId, args.edits, {
          allowScripts: mayRunSiteCodeInTool(extra),
        });
        if (!page) return NOT_FOUND;
        const view = toPublicPage(page) as Record<string, unknown>;
        return jsonResult({
          pageId: view.pageId,
          status: view.status,
          draftVersion: view.draftVersion,
          updatedAt: view.updatedAt,
        });
      } catch (error) {
        if (error instanceof TextEditError) return textEditErrorResult(error);
        if (error instanceof InvalidStoredDraftError)
          return invalidDraftResult(error.cause);
        if (error instanceof SchemaValidationError)
          return {
            ...jsonResult({ error: error.message, diagnostics: error.diagnostics }),
            isError: true,
          };
        if (error instanceof StaleDraftError)
          return { ...jsonResult(staleDraftBody(error)), isError: true };
        if (
          error instanceof InvalidPageLayoutError ||
          error instanceof ScriptEmbedForbiddenError
        )
          return errorResult(error.message);
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "update_page",
    {
      description: `Updates a page's name, SEO fields and/or its whole block layout. Writes only the page's draft state — call publish_page to make changes live. \`layout\` is the layout array of the page file (the same form as draftFile from get_page: https://frontlit.app/schema/page.v1.json, rich text as Markdown, no header or footer) and replaces the whole draft layout; only the team owner can add or change script embeds. It also repairs a draft get_page reports as INVALID_STORED_DRAFT. To change part of the page (blocks, text or SEO), use edit_page instead. ${PAGE_TEXT_FORMAT}`,
      inputSchema: {
        pageId: z.string(),
        name: z.string().optional(),
        layout: z
          .array(z.record(z.any()))
          .optional()
          .describe(
            'The page file\'s layout: blocks as { "name", "settings" }, as in draftFile.',
          ),
        title: z.string().optional(),
        description: z.string().optional(),
        robotsAllowed: z.boolean().optional(),
        markCurrent: z
          .literal(true)
          .optional()
          .describe(
            "Translation only: mark it up to date with its source's live content without republishing.",
          ),
        expectedDraftVersion: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "The draftVersion you read. If the draft changed since, nothing is saved and STALE_DRAFT is returned. Omit to overwrite unconditionally.",
          ),
      },
      outputSchema: pageSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        const { pageId, layout, name, ...patch } = args;
        let page: Awaited<ReturnType<typeof updatePage>> | undefined;
        if (layout === undefined) {
          page = await updatePage(teamId, pageId, { name, ...patch });
        } else {
          // The page file holds layout and SEO; the name is not part of it.
          const { title, description, robotsAllowed, expectedDraftVersion } = patch;
          page = await replacePageDraftLayout(
            teamId,
            pageId,
            { layout, title, description, robotsAllowed },
            expectedDraftVersion,
            { allowScripts: mayRunSiteCodeInTool(extra) },
          );
          if (page && name !== undefined)
            page = await updatePage(teamId, pageId, { name });
        }
        if (!page) return NOT_FOUND;
        return jsonResult(toPublicPage(page));
      } catch (error) {
        if (error instanceof SchemaValidationError)
          return {
            ...jsonResult({ error: error.message, diagnostics: error.diagnostics }),
            isError: true,
          };
        if (
          error instanceof InvalidPageLayoutError ||
          error instanceof ScriptEmbedForbiddenError ||
          error instanceof PageOwnedByGitError
        ) {
          return errorResult(error.message);
        }
        if (error instanceof PageTranslationError) return translationErrorResult(error);
        if (error instanceof StaleDraftError)
          return { ...jsonResult(staleDraftBody(error)), isError: true };
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "delete_page",
    {
      description:
        "Permanently deletes a page. Standard (non-deletable) pages cannot be deleted.",
      inputSchema: { pageId: z.string() },
      outputSchema: successMessageSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        const result = await deletePage(teamId, args.pageId);
        if (!result.ok && result.reason === "not_found") return NOT_FOUND;
        if (!result.ok && result.reason === "not_deletable") {
          return errorResult("This is a standard page and can't be deleted.");
        }
        return jsonResult({ message: "Page deleted." });
      } catch (error) {
        if (error instanceof PageOwnedByGitError) return errorResult(error.message);
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "publish_page",
    {
      description:
        "Publishes a page: copies its draft block layout and SEO fields into the published fields the public site renders. A translation can be published only once its source is live (TRANSLATION_SOURCE_NOT_PUBLISHED); publishing it also marks it up to date.",
      inputSchema: { pageId: z.string() },
      outputSchema: pageSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        const page = await publishPage(teamId, args.pageId);
        if (!page) return NOT_FOUND;
        return jsonResult(toPublicPage(page));
      } catch (error) {
        if (error instanceof PageOwnedByGitError) return errorResult(error.message);
        if (error instanceof PageTranslationError) return translationErrorResult(error);
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "discard_page_draft",
    {
      description:
        "Discards a page's draft changes, resetting the draft layout and SEO fields back to whatever is currently published.",
      inputSchema: { pageId: z.string() },
      outputSchema: pageSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        const page = await discardPageDraft(teamId, args.pageId);
        if (!page) return NOT_FOUND;
        return jsonResult(toPublicPage(page));
      } catch {
        return INTERNAL_ERROR;
      }
    },
  );
}
