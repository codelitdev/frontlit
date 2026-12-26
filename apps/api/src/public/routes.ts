import { readDocumentation } from "../documentation/publications";
import { readLocalizedDocumentation } from "../documentation/localized";
import { getSiteLanguages } from "../site/languages";
import { servedFeaturedImage } from "../documents/featured-image";
import { searchForVisitors } from "../search/search";
import { DocsContentError } from "@frontlit/text-editor/docs";
import { documentationErrorBody } from "../documentation/content-validation";
import { Router } from "express";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import { eq, inArray } from "drizzle-orm";
import {
  canonicalDocsLocale,
  contract,
  docsLocaleSegment,
} from "@frontlit/api-contract";
import { db } from "../db/client";
import { accounts, authUser } from "../db/schema";
import {
  countPublishedDocuments,
  getPublishedDocumentBySlug,
  listPublishedDocuments,
} from "../documents/queries";
import {
  readApiOperation,
  readApiReference,
  readApiSpec,
} from "../documentation/openapi/service";
import { getChatbotSettings } from "../chatbot/queries";
import { INTERNAL_TICKET_COLUMNS, toPublicMessage } from "../tickets/public";
import { getTeamChannel } from "../channels/connections";
import { rateBotAnswer } from "../chatbot/feedback";
import { findTeamById, findTeamByPublicId } from "../team/queries";
import { needsHuman, runInboxAi } from "../inbox-ai/generate";
import { MAX_MESSAGE_CHARS } from "../inbox-ai/config";
import {
  attachFilesToMessage,
  attachmentsByMessage,
  createChatConversation,
  registerTicketAttachment,
  signatureForTicketAttachments,
  toPublicAttachment,
} from "../tickets/attachments";
import { omitInternal, serializeDates } from "../utils/public";
import {
  findOpenSessionTicket,
  findSupportSession,
  openSupportSession,
  refreshTicketContext,
  sessionTicketFields,
  type SupportSession,
} from "../support/sessions";
import { mintAccessGrant } from "../inbox-ai/grants";
import { enqueueOutboxJob } from "../email/outbox";
import { raiseEvent, raiseTicketCreated } from "../mcp-connections/events";
import {
  addTicketMessage,
  createTicket,
  getTicketByTicketId,
  getTicketMessages,
  getTicketNotificationRecipient,
  escalateByRequester,
  setAnonymousRequesterEmail,
  markRequesterRead,
  markdownTicketMessage,
  notifyUnanswered,
  textTicketMessage,
  verifyTicketAccess,
} from "../tickets/queries";
import { notifyTeamOfRequesterMessage } from "../tickets/notify";
import {
  getDomainSettings,
  getEmbedHost,
  normalizeHost,
  resolveHost,
} from "../domains/queries";
import { getTeamSettings } from "../settings/queries";
import { codeSnippetsDto } from "../settings/code-snippets";
import {
  DEFAULT_COOKIE_POLICY_URL,
  publicCookieConsent,
  withInitialCookieConsentRevision,
} from "../settings/cookie-consent";
import {
  COOKIE_CONSENT_RATE_LIMIT,
  COOKIE_CONSENT_RATE_WINDOW_MS,
  CookieConsentRecordError,
  recordCookieConsent,
} from "../settings/cookie-consent-log";
import { getPublishedPageBySlug, listPublishedPages } from "../pages/queries";
import { getActiveRelease, getReleaseByReleaseId } from "../pages/releases";
import { verifyPreview } from "../pages/git-preview";
import { getThemeByThemeId } from "../themes/queries";
import { verifyCaptcha } from "../services/captcha";
import {
  clientIp,
  isSitesRead,
  postgresPublicLimit,
  publicTeamIdFromPath,
} from "../inbox-ai/rate-limit";

const MINUTE = 60_000;

const SESSION_EXPIRED = {
  status: 401 as const,
  body: { error: "This support session has expired. Open Help again to continue." },
};
const DAY = 24 * 60 * 60 * 1000;

const chatLimiter = postgresPublicLimit({
  route: "chat",
  limits: (req) => [
    {
      key: `chat:${clientIp(req)}:${publicTeamIdFromPath(req)}`,
      windowMs: MINUTE,
      max: 10,
    },
  ],
  message: "Too many chat requests. Please wait a moment and try again.",
});

const leadLimiter = postgresPublicLimit({
  route: "leads",
  limits: (req) => [
    {
      key: `lead:${clientIp(req)}:${publicTeamIdFromPath(req)}`,
      windowMs: MINUTE,
      max: 5,
    },
    {
      key: `lead-day:${publicTeamIdFromPath(req)}`,
      windowMs: DAY,
      max: 100,
    },
  ],
});

const docsSearchLimiter = postgresPublicLimit({
  route: "docs_search",
  limits: (req) => [
    {
      key: `docs:${clientIp(req)}:${publicTeamIdFromPath(req)}`,
      windowMs: MINUTE,
      max: 60,
    },
  ],
});

const ticketLimiter = postgresPublicLimit({
  route: "tickets",
  limits: (req) => [
    {
      key: `ticket:${clientIp(req)}:${publicTeamIdFromPath(req)}`,
      windowMs: MINUTE,
      max: 5,
    },
    {
      key: `ticket-day:${publicTeamIdFromPath(req)}`,
      windowMs: DAY,
      max: 100,
    },
  ],
});

const cookieConsentLimiter = postgresPublicLimit({
  route: "cookie_consent",
  limits: (req) => [
    {
      key: `cookie-consent:${clientIp(req)}:${publicTeamIdFromPath(req)}`,
      windowMs: COOKIE_CONSENT_RATE_WINDOW_MS,
      max: COOKIE_CONSENT_RATE_LIMIT,
    },
  ],
});

const publicReadLimiter = postgresPublicLimit({
  route: "public_read",
  limits: async (req) => {
    const byIp = { key: `read:${clientIp(req)}`, windowMs: MINUTE, max: 300 };
    if (!isSitesRead(req)) return [byIp];
    // Every tenant's visitors reach the API from the address of apps/sites, so
    // its reads count per team instead.
    const teamId = publicTeamIdFromPath(req);
    // One bucket for all tenants. apps/sites remembers a host for a minute, so
    // this allows 6000 active hosts, and caps a flood of made-up ones at 100
    // lookups a second.
    if (teamId === "resolve-host")
      return [{ key: "read:sites:resolve-host", windowMs: MINUTE, max: 6000 }];
    // The embed host takes the team ID from the visitor's URL. Only real teams
    // get a bucket, or made-up IDs would each add a row and a fresh allowance.
    if (!(await findTeamByPublicId(teamId))) return [byIp];
    return [{ key: `read:sites:${teamId}`, windowMs: MINUTE, max: 300 }];
  },
});

const ticketThreadLimiter = postgresPublicLimit({
  route: "ticket_thread",
  limits: (req) => {
    const token =
      String(
        (req.query as { token?: string })?.token ||
          (req.body as { token?: string } | undefined)?.token ||
          "",
      ) || "none";
    return [
      {
        key: `thread:${clientIp(req)}:${token}`,
        windowMs: MINUTE,
        max: 30,
      },
    ];
  },
});

/** Unauthenticated, published-only reads for public site rendering
 * (architecture.md \u00a75.4). Resolved by the team's public id \u2014 no
 * session/API key, no `requireAuth`/`requireTeam`. Only published fields
 * are ever selected by the queries this delegates to, so there's no
 * draft-leak risk even without an explicit field-level strip. */
const router = Router();
router.use((req, res, next) => {
  if (
    req.path.includes("/content/documentation") ||
    req.path.includes("/content/api-reference") ||
    req.path.endsWith("/sitemap")
  )
    res.setHeader("Cache-Control", "no-store");
  next();
});

const s = initServer();

type PublicDocumentFields =
  | "documentId"
  | "slug"
  | "title"
  | "content"
  | "excerpt"
  | "featuredImage"
  | "meta"
  | "createdAt"
  | "publishedAt"
  | "updatedAt";
type PublicDocumentSource<T extends Record<PublicDocumentFields, unknown>> = Pick<
  T,
  PublicDocumentFields
>;
type PublicDocumentProjection<T extends Record<PublicDocumentFields, unknown>> =
  ReturnType<typeof serializeDates<PublicDocumentSource<T>>>;
type PublicArticleAuthor = { name: string; imageUrl: string | null };

function toPublicDocumentProjection<T extends Record<PublicDocumentFields, unknown>>(
  doc: T,
): PublicDocumentProjection<T>;
function toPublicDocumentProjection<T extends Record<PublicDocumentFields, unknown>>(
  doc: T,
  author: PublicArticleAuthor | null,
): PublicDocumentProjection<T> & { author: PublicArticleAuthor | null };
function toPublicDocumentProjection<T extends Record<PublicDocumentFields, unknown>>(
  doc: T,
  author?: PublicArticleAuthor | null,
): PublicDocumentProjection<T> & { author?: PublicArticleAuthor | null } {
  const {
    documentId,
    slug,
    title,
    content,
    excerpt,
    featuredImage,
    meta,
    createdAt,
    publishedAt,
    updatedAt,
  } = doc;
  return serializeDates({
    documentId,
    slug,
    title,
    content,
    excerpt,
    featuredImage: servedFeaturedImage(featuredImage),
    meta,
    createdAt,
    publishedAt,
    updatedAt,
    ...("publicationId" in doc
      ? {
          publicationId: doc.publicationId,
          policyEpoch: (doc as any).policyEpoch,
          revisionId: (doc as any).revisionId,
          revisionHash: (doc as any).revisionHash,
        }
      : {}),
    ...(author !== undefined ? { author } : {}),
  }) as PublicDocumentProjection<T> & {
    author?: PublicArticleAuthor | null;
  };
}

function toPublicDocumentationProjection(doc: any) {
  return {
    ...toPublicDocumentProjection(doc),
    publicationId: doc.publicationId as string | null,
    policyEpoch: doc.policyEpoch as number,
    revisionId: doc.revisionId as string,
    revisionHash: doc.revisionHash as string,
  };
}

async function publicAuthorsForDocuments(
  docs: Array<{ authorAccountId?: string | null }>,
  fallbackAccountId: string,
) {
  const accountIds = [
    ...new Set(docs.map((doc) => doc.authorAccountId ?? fallbackAccountId)),
  ];
  const rows = accountIds.length
    ? await db
        .select({
          accountId: accounts.id,
          name: authUser.name,
          imageUrl: authUser.image,
        })
        .from(accounts)
        .leftJoin(authUser, eq(accounts.authUserId, authUser.id))
        .where(inArray(accounts.id, accountIds))
    : [];
  return new Map(
    rows.map((row) => [
      row.accountId,
      row.name?.trim() ? { name: row.name.trim(), imageUrl: row.imageUrl } : null,
    ]),
  );
}

/** The visitor-facing thread view (architecture.md §11.2) — never exposes
 * `accessTokenHash` or internal ids, requester identity is already known
 * to the visitor themselves. */
function toPublicTicketThread(
  ticket: Record<string, unknown>,
  messages: Array<Record<string, unknown> & { id?: string }>,
  byMessage?: Map<string, Array<{ attachmentId: string }>>,
) {
  return {
    ...serializeDates(
      omitInternal(
        ticket,
        ...INTERNAL_TICKET_COLUMNS,
        "aiState",
        // Host-app data for agents (docs/embedded-support.md §6.4-6.5).
        "requesterExternalId",
        "requesterAccount",
        "requesterVerified",
        "contactId",
        "context",
      ),
    ),
    humanHandling: ticket.aiState === "escalated" || ticket.aiState === "taken_over",
    messages: messages.map((m) => ({
      ...toPublicMessage(m),
      attachments: m.id
        ? (byMessage?.get(m.id) ?? []).map((row) => toPublicAttachment(row as any))
        : [],
    })),
  } as any;
}

const impl = s.router(contract.public, {
  resolveHost: {
    middleware: [publicReadLimiter],
    handler: async ({ query }) => {
      const resolved = await resolveHost(query.host);
      if (!resolved) return { status: 404, body: { error: "Unknown host" } };
      const team = await findTeamById(resolved.teamId);
      if (!team) return { status: 404, body: { error: "Unknown host" } };
      return {
        status: 200,
        body: {
          teamId: team.teamId,
          canonicalHost: resolved.canonicalHost,
          redirect: resolved.redirect,
          ...(resolved.redirectTo ? { redirectTo: resolved.redirectTo } : {}),
          hideFromSearch: resolved.hideFromSearch,
        },
      };
    },
  },
  getSettings: {
    middleware: [publicReadLimiter],
    handler: async ({ params, query }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const [settings, domains] = await Promise.all([
        getTeamSettings(team.id).then((row) =>
          withInitialCookieConsentRevision(team.id, row),
        ),
        getDomainSettings(team.id),
      ]);
      const { title, subtitle, logo, themeId, defaultLocale, locales } = settings;
      const savedTheme = themeId?.startsWith("thm_")
        ? await getThemeByThemeId(themeId)
        : null;
      // A Git-owned site (site.json) ships its theme in the active release.
      const release =
        query?.release && verifyPreview(query.release, query.token)
          ? await getReleaseByReleaseId(team.id, query.release)
          : await getActiveRelease(team.id);
      const theme =
        release?.site.theme ??
        (savedTheme?.teamId === team.id ? savedTheme.style : null);
      return {
        status: 200,
        body: {
          title,
          subtitle,
          logo: logo as Record<string, unknown> | null,
          themeId,
          theme,
          codeSnippets: codeSnippetsDto(settings.codeSnippets),
          cookieConsent: publicCookieConsent(settings, {
            privacyPagePublished: Boolean(
              release?.pages.some(
                (page) =>
                  page.slug === DEFAULT_COOKIE_POLICY_URL.slice(1) && !page.locale,
              ),
            ),
          }),
          redirects: release?.site.redirects ?? [],
          agentInstructions: release?.site.agentInstructions ?? null,
          canonicalHost: domains?.canonicalHost ?? null,
          hideFromSearch: domains?.hideFromSearch ?? false,
          blockAiTraining: domains?.blockAiTraining ?? true,
          defaultLocale,
          locales,
        },
      };
    },
  },
  getPageBySlug: {
    middleware: [publicReadLimiter],
    handler: async ({ params, query }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      let preview = null;
      if (query.release) {
        preview = verifyPreview(query.release, query.token)
          ? await getReleaseByReleaseId(team.id, query.release)
          : null;
        if (!preview) return { status: 404, body: { error: "Not found" } };
      }
      const page = await getPublishedPageBySlug(
        team.id,
        query.slug ?? "",
        preview,
        query.locale,
      );
      if (!page) return { status: 404, body: { error: "Not found" } };
      const {
        locale,
        fallback,
        translatedLocales,
        pageId,
        name,
        slug,
        layout,
        title,
        description,
        socialImage,
        robotsAllowed,
        publishedAt,
        updatedAt,
      } = page;
      return {
        status: 200,
        body: serializeDates({
          pageId,
          name,
          slug,
          layout,
          title,
          description,
          socialImage,
          robotsAllowed,
          publishedAt,
          updatedAt,
          locale,
          fallback,
          translatedLocales,
        }),
      };
    },
  },
  getSitemap: {
    middleware: [publicReadLimiter],
    handler: async ({ params }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const [pagesList, blogs, docs, changelogs, languages] = await Promise.all([
        listPublishedPages(team.id),
        listPublishedDocuments("blog", {
          teamId: team.id,
          itemsPerPage: 10_000,
        }),
        readLocalizedDocumentation(team.id, undefined, null),
        listPublishedDocuments("changelog", {
          teamId: team.id,
          itemsPerPage: 10_000,
        }),
        getSiteLanguages(team.id),
      ]);
      // Each language version of a page, with hreflang alternates (P6).
      const pagePath = (slug: string, locale: string | null) =>
        locale ? `/${docsLocaleSegment(locale)}${slug ? `/${slug}` : ""}` : `/${slug}`;
      const pageAlternates = (slug: string) => {
        const paths = Object.fromEntries(
          pagesList
            .filter((p) => p.slug === slug && p.robotsAllowed !== false)
            .map((p) => [
              p.locale ?? languages.defaultLocale,
              pagePath(slug, p.locale),
            ]),
        );
        return Object.keys(paths).length > 1
          ? { ...paths, "x-default": pagePath(slug, null) }
          : undefined;
      };

      const items: {
        kind: "page" | "blog" | "doc" | "changelog";
        path: string;
        title: string | null;
        description?: string | null;
        lastmod: string | null;
      }[] = [
        // /changelog is listed below, dated by its newest entry.
        ...pagesList
          .filter((p) => p.robotsAllowed !== false && p.slug !== "changelog")
          .map((p) => ({
            kind: "page" as const,
            path: pagePath(p.slug, p.locale),
            title: p.title,
            description: p.description,
            locale: p.locale,
            alternates: pageAlternates(p.slug),
            lastmod: (p.updatedAt ?? p.publishedAt)?.toISOString() ?? null,
          })),
        ...blogs.map((d) => ({
          kind: "blog" as const,
          path: `/blog/${d.slug}`,
          title: d.title,
          description: d.excerpt,
          lastmod: (d.updatedAt ?? d.publishedAt)?.toISOString() ?? null,
        })),
        // Each language version of a doc, with hreflang alternates (docs i18n D8).
        ...docs!.items.flatMap((d) => {
          const paths = Object.fromEntries(
            Object.entries(d.alternates).map(([code, slug]) => [
              code,
              code === docs!.defaultLocale
                ? `/docs/${slug}`
                : `/${docsLocaleSegment(code)}/docs/${slug}`,
            ]),
          );
          const alternates =
            Object.keys(paths).length > 1
              ? { ...paths, "x-default": paths[docs!.defaultLocale] }
              : undefined;
          return Object.entries(paths).map(([code, path]) => ({
            kind: "doc" as const,
            path,
            title: d.titles[code] ?? d.title,
            locale: code === docs!.defaultLocale ? null : code,
            alternates,
            lastmod: d.updatedAt ? new Date(d.updatedAt).toISOString() : null,
          }));
        }),
      ];
      const apiReference = await readApiReference(team.id);
      if (apiReference)
        items.push(
          {
            kind: "doc",
            path: `/docs/${apiReference.mount}`,
            title: apiReference.info.title,
            lastmod: null,
          },
          ...apiReference.groups.flatMap((group) =>
            group.operations.map((operation) => ({
              kind: "doc" as const,
              path: `/docs/${operation.route}`,
              title: operation.title,
              lastmod: null,
            })),
          ),
        );
      // A feed index page with robots disallowed stays out, like any page.
      const changelogPage = pagesList.find((p) => p.slug === "changelog");
      if (changelogs.length > 0 && changelogPage?.robotsAllowed !== false) {
        const lastmod = changelogs.reduce<Date | null>(
          (latest, d) =>
            d.publishedAt && (!latest || d.publishedAt > latest)
              ? d.publishedAt
              : latest,
          null,
        );
        items.push({
          kind: "changelog" as const,
          path: "/changelog",
          title: "Changelog",
          lastmod: lastmod?.toISOString() ?? null,
        });
      }

      return { status: 200, body: { items } };
    },
  },
  getChatbotSettings: {
    middleware: [publicReadLimiter],
    handler: async ({ params }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const {
        enabled,
        name,
        greeting,
        accentColor,
        variant,
        widgetStyle,
        starterQuestions,
      } = await getChatbotSettings(team.id);
      const web = await getTeamChannel(team.id, "web");
      return {
        status: 200,
        body: {
          enabled,
          name,
          greeting,
          accentColor,
          variant,
          widgetStyle,
          starterQuestions,
          aiAnswers: web.autoReply,
        },
      };
    },
  },
  listArticles: async ({ params, query }) => {
    const team = await findTeamByPublicId(params.teamId);
    if (!team) return { status: 404, body: { error: "Team not found" } };

    const [items, total] = await Promise.all([
      listPublishedDocuments("blog", {
        teamId: team.id,
        offset: query.offset,
        itemsPerPage: query.itemsPerPage,
      }),
      countPublishedDocuments("blog", { teamId: team.id }),
    ]);
    const authors = await publicAuthorsForDocuments(items, team.ownerAccountId);
    return {
      status: 200,
      body: {
        items: items.map((item) =>
          toPublicDocumentProjection(
            item,
            authors.get(item.authorAccountId ?? team.ownerAccountId) ??
              authors.get(team.ownerAccountId) ??
              null,
          ),
        ),
        total,
      },
    };
  },
  getArticleBySlug: async ({ params }) => {
    const team = await findTeamByPublicId(params.teamId);
    if (!team) return { status: 404, body: { error: "Team not found" } };

    const doc = await getPublishedDocumentBySlug("blog", team.id, params.slug);
    if (!doc) return { status: 404, body: { error: "Not found" } };
    const authors = await publicAuthorsForDocuments([doc], team.ownerAccountId);
    return {
      status: 200,
      body: toPublicDocumentProjection(
        doc,
        authors.get(doc.authorAccountId ?? team.ownerAccountId) ??
          authors.get(team.ownerAccountId) ??
          null,
      ),
    };
  },
  listDocumentationSections: async ({ params }) => {
    const team = await findTeamByPublicId(params.teamId);
    if (!team) return { status: 404, body: { error: "Team not found" } };

    const live = await readDocumentation(team.id);
    const sections = live.sections;
    return {
      status: 200,
      body: {
        items: sections.map((s: any) =>
          serializeDates({
            sectionId: s.sectionId as string,
            name: s.name as string,
            slug: s.slug as string,
            order: s.order as number,
            createdAt: s.createdAt as string | null,
            updatedAt: s.updatedAt as string | null,
          }),
        ),
        publicationId: live.publicationId,
        policyEpoch: live.policyEpoch,
      },
    };
  },
  getApiReference: async ({ params }) => {
    const team = await findTeamByPublicId(params.teamId);
    const reference = team ? await readApiReference(team.id) : null;
    if (!reference) return { status: 404, body: { error: "Not found" } };
    return { status: 200, body: reference };
  },
  getApiOperation: async ({ params, query }) => {
    const team = await findTeamByPublicId(params.teamId);
    const operation = team ? await readApiOperation(team.id, query.route) : null;
    if (!operation) return { status: 404, body: { error: "Not found" } };
    return { status: 200, body: operation };
  },
  searchDocumentation: {
    middleware: [docsSearchLimiter as any],
    handler: async ({ params, query }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const chunks = await searchForVisitors(
        team.id,
        query.q,
        query.k,
        canonicalDocsLocale(query.locale) ?? null,
      );
      return { status: 200, body: { items: chunks } };
    },
  },
  listDocumentation: async ({ params, query }) => {
    const team = await findTeamByPublicId(params.teamId);
    if (!team) return { status: 404, body: { error: "Team not found" } };

    const live = await readDocumentation(team.id);
    const start = ((query.offset ?? 1) - 1) * (query.itemsPerPage ?? 20);
    return {
      status: 200,
      body: {
        items: live.items
          .slice(start, start + (query.itemsPerPage ?? 20))
          .map((item) => toPublicDocumentationProjection(item)),
        total: live.items.length,
        publicationId: live.publicationId,
        policyEpoch: live.policyEpoch,
      },
    };
  },
  getDocumentationSnapshot: async ({ params, query }) => {
    const team = await findTeamByPublicId(params.teamId);
    if (!team) return { status: 404, body: { error: "Team not found" } };
    try {
      const live = await readLocalizedDocumentation(
        team.id,
        {
          publicationId: query.expectedPublicationId,
          policyEpoch: query.expectedPolicyEpoch,
        },
        query.locale ? (canonicalDocsLocale(query.locale) ?? query.locale) : null,
      );
      if (!live) return { status: 404, body: { error: "Language not found" } };
      return {
        status: 200,
        body: {
          publicationId: live.publicationId,
          policyEpoch: live.policyEpoch,
          defaultLocale: live.defaultLocale,
          locales: live.locales,
          items: live.items.map((item) => ({
            ...toPublicDocumentationProjection(item),
            locale: item.locale,
            fallback: item.fallback,
            sourceSlug: item.sourceSlug,
            alternates: item.alternates,
          })),
          sections: live.sections.map((s: any) => ({
            sectionId: s.sectionId as string,
            name: s.name as string,
            slug: s.slug as string,
            order: s.order as number,
            createdAt: s.createdAt as string | null,
            updatedAt: s.updatedAt as string | null,
          })),
        },
      };
    } catch (error) {
      if (error instanceof DocsContentError)
        return { status: 409, body: documentationErrorBody(error) };
      throw error;
    }
  },
  getDocumentationByPath: async ({ params, query }) => {
    const team = await findTeamByPublicId(params.teamId);
    if (!team) return { status: 404, body: { error: "Team not found" } };
    try {
      const live = await readDocumentation(team.id, {
        publicationId: query.expectedPublicationId,
        policyEpoch: query.expectedPolicyEpoch,
      });
      const doc = live.items.find((item) => item.slug === query.slug);
      return doc
        ? { status: 200, body: toPublicDocumentationProjection(doc) }
        : { status: 404, body: { error: "Not found" } };
    } catch (error) {
      if (error instanceof DocsContentError)
        return { status: 409, body: documentationErrorBody(error) };
      throw error;
    }
  },
  getDocumentationBySlug: async ({ params }) => {
    const team = await findTeamByPublicId(params.teamId);
    if (!team) return { status: 404, body: { error: "Team not found" } };

    const doc = await getPublishedDocumentBySlug("doc", team.id, params.slug);
    if (!doc) return { status: 404, body: { error: "Not found" } };
    return { status: 200, body: toPublicDocumentationProjection(doc) };
  },
  listProductUpdates: {
    // Same cast as `searchDocumentation`: ts-rest types middleware by the route's query.
    middleware: [publicReadLimiter as any],
    handler: async ({ params, query }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const [items, total] = await Promise.all([
        listPublishedDocuments("changelog", {
          teamId: team.id,
          offset: query.offset,
          itemsPerPage: query.itemsPerPage,
        }),
        countPublishedDocuments("changelog", { teamId: team.id }),
      ]);
      return {
        status: 200,
        body: { items: items.map((item) => toPublicDocumentProjection(item)), total },
      };
    },
  },
  getProductUpdateBySlug: async ({ params }) => {
    const team = await findTeamByPublicId(params.teamId);
    if (!team) return { status: 404, body: { error: "Team not found" } };

    const doc = await getPublishedDocumentBySlug("changelog", team.id, params.slug);
    if (!doc) return { status: 404, body: { error: "Not found" } };
    return { status: 200, body: toPublicDocumentProjection(doc) };
  },
  presignChatAttachment: {
    middleware: [chatLimiter],
    handler: async ({ params, body }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };
      const settings = await getChatbotSettings(team.id);
      if (!settings.enabled)
        return {
          status: 403,
          body: { error: "Chatbot is not enabled for this team" },
        };

      let conversationId = body.conversationId;
      let conversationToken = body.conversationToken;
      const session =
        !conversationId && body.sessionToken
          ? await findSupportSession(team.id, body.sessionToken)
          : null;
      if (!conversationId && body.sessionToken && !session) return SESSION_EXPIRED;
      if (session) {
        // A file sent first starts the session's ticket (or reuses the open one).
        const open = await findOpenSessionTicket(session);
        const started = open
          ? { ticket: open, token: await mintAccessGrant(team.id, open.id) }
          : await createChatConversation(team.id, session);
        conversationId = started.ticket.ticketId;
        conversationToken = started.token;
      } else if (conversationId && conversationToken) {
        const ticket = await getTicketByTicketId(team.id, conversationId);
        if (!ticket || ticket.channel !== "web") {
          return {
            status: 404,
            body: { error: "Conversation not found" },
          };
        }
        if (!(await verifyTicketAccess(ticket, conversationToken))) {
          return {
            status: 401,
            body: { error: "Invalid conversation token" },
          };
        }
      } else {
        const created = await createChatConversation(team.id);
        conversationId = created.ticket.ticketId;
        conversationToken = created.token;
      }

      try {
        const signed = await signatureForTicketAttachments(team.id);
        return {
          status: 200,
          body: {
            ...signed,
            conversationId,
            conversationToken,
          },
        };
      } catch {
        return {
          status: 400,
          body: { error: "Failed to create upload signature" },
        };
      }
    },
  },
  completeChatAttachment: {
    middleware: [chatLimiter],
    handler: async ({ params, body }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };
      const ticket = await getTicketByTicketId(team.id, body.conversationId);
      if (!ticket || ticket.channel !== "web") {
        return {
          status: 404,
          body: { error: "Conversation not found" },
        };
      }
      if (!(await verifyTicketAccess(ticket, body.conversationToken))) {
        return {
          status: 401,
          body: { error: "Invalid conversation token" },
        };
      }
      try {
        const row = await registerTicketAttachment({
          teamId: team.id,
          ticketDbId: ticket.id,
          mediaLitId: body.mediaLitId,
          fileName: body.fileName,
          mimeType: body.mimeType,
          size: body.size,
        });
        return { status: 201, body: toPublicAttachment(row) };
      } catch (error) {
        const code = error instanceof Error ? error.message : "failed";
        return {
          status: 400,
          body: {
            error:
              code === "attachment_too_large"
                ? "File is too large"
                : "Failed to save attachment",
          },
        };
      }
    },
  },
  chat: {
    middleware: [chatLimiter],
    handler: async ({ params, body }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const settings = await getChatbotSettings(team.id);
      if (!settings.enabled)
        return {
          status: 403,
          body: { error: "Chatbot is not enabled for this team" },
        };

      if (Boolean(body.conversationId) !== Boolean(body.conversationToken)) {
        return {
          status: 400,
          body: {
            error: "conversationId and conversationToken must be provided together",
          },
        };
      }

      const message = (body.message ?? "").trim().slice(0, MAX_MESSAGE_CHARS);
      const attachmentIds = body.attachmentIds ?? [];
      if (!message && attachmentIds.length === 0) {
        return {
          status: 400,
          body: { error: "A message or attachment is required" },
        };
      }

      let ticket: Awaited<ReturnType<typeof getTicketByTicketId>>;
      let conversationToken: string;
      let triggerMessageId: string;
      // An existing chat to append to: the visitor's conversation, or the
      // session requester's open ticket.
      let existing: { ticket: NonNullable<typeof ticket>; token: string } | null = null;
      let session: SupportSession | null = null;

      if (body.conversationId && body.conversationToken) {
        const found = await getTicketByTicketId(team.id, body.conversationId);
        if (!found || found.channel !== "web") {
          return {
            status: 404,
            body: { error: "Conversation not found" },
          };
        }
        if (!(await verifyTicketAccess(found, body.conversationToken))) {
          return {
            status: 401,
            body: { error: "Invalid conversation token" },
          };
        }
        existing = { ticket: found, token: body.conversationToken };
      } else if (body.sessionToken) {
        session = await findSupportSession(team.id, body.sessionToken);
        if (!session) return SESSION_EXPIRED;
        // Another tab may have started the chat since the widget opened.
        const open = await findOpenSessionTicket(session);
        if (open) {
          await refreshTicketContext(open.id, session);
          existing = { ticket: open, token: await mintAccessGrant(team.id, open.id) };
        }
      }

      if (existing) {
        ticket = existing.ticket;
        // A chat that began with a file has no message yet.
        const isFirst = (await getTicketMessages(ticket.id)).length === 0;
        const appended = await addTicketMessage({
          teamId: team.id,
          ticketDbId: ticket.id,
          author: "requester",
          content: textTicketMessage(message || "Sent an attachment"),
        });
        triggerMessageId = appended.id;
        if (isFirst) await raiseTicketCreated(ticket, message || "Sent an attachment");
        conversationToken = existing.token;
        if (attachmentIds.length) {
          await attachFilesToMessage({
            teamId: team.id,
            ticketDbId: ticket.id,
            messageDbId: appended.id,
            attachmentIds,
          });
        }
      } else {
        const created = await createTicket({
          teamId: team.id,
          subject: message.slice(0, 120) || "Chat conversation",
          message: message || "Sent an attachment",
          requesterEmail: null,
          source: "chatbot",
          scheduleAi: false,
          // In-app chats carry who is asking and what failed (§6.4-6.5).
          ...(session ? { ...sessionTicketFields(session), sendReceipt: false } : {}),
        });
        ticket = created.ticket;
        conversationToken = created.token;
        triggerMessageId = created.firstMessage.id;
        if (attachmentIds.length) {
          await attachFilesToMessage({
            teamId: team.id,
            ticketDbId: ticket.id,
            messageDbId: created.firstMessage.id,
            attachmentIds,
          });
        }
      }

      const result = await runInboxAi({
        teamId: team.id,
        ticketDbId: ticket.id,
        triggerMessageId,
        mode: "sync",
      });
      if (needsHuman(result)) {
        await notifyUnanswered(team.id, ticket.id, triggerMessageId);
      }

      return {
        status: 200,
        body: {
          outcome: result.outcome,
          answer: result.answer,
          answerContent: result.answer ? markdownTicketMessage(result.answer) : null,
          sources: result.sources,
          conversationId: ticket.ticketId,
          conversationToken,
          escalate: result.outcome === "escalated",
        },
      };
    },
  },
  chatFeedback: {
    middleware: [chatLimiter],
    handler: async ({ params, body }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };
      const ticket = await getTicketByTicketId(team.id, body.conversationId);
      if (!ticket || ticket.channel !== "web")
        return { status: 404, body: { error: "Conversation not found" } };
      if (!(await verifyTicketAccess(ticket, body.conversationToken)))
        return { status: 401, body: { error: "Invalid conversation token" } };
      const rated = await rateBotAnswer({
        teamId: team.id,
        ticket,
        messageId: body.messageId,
        rating: body.rating,
      });
      if (!rated) return { status: 404, body: { error: "Answer not found" } };
      return { status: 200, body: rated };
    },
  },
  openSupportSession: {
    middleware: [chatLimiter],
    handler: async ({ params, body }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };
      const settings = await getChatbotSettings(team.id);
      if (!settings.enabled)
        return {
          status: 403,
          body: { error: "Chatbot is not enabled for this team" },
        };
      const opened = await openSupportSession(team.id, body.token);
      if (!opened) return SESSION_EXPIRED;
      return { status: 200, body: opened };
    },
  },
  recordCookieConsent: {
    middleware: [cookieConsentLimiter],
    handler: async ({ params, body, req }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };
      try {
        await recordCookieConsent({
          teamId: team.id,
          body,
          clientIp: clientIp(req),
          userAgent: req.get("user-agent") ?? null,
        });
      } catch (error) {
        if (error instanceof CookieConsentRecordError)
          return { status: 400, body: { error: error.message, code: error.code } };
        throw error;
      }
      return { status: 204, body: undefined };
    },
  },
  captureLead: {
    middleware: [leadLimiter],
    handler: async ({ params, body, req }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      // Honeypot: real visitors never fill this hidden field in. Pretend
      // success so a bot can't learn it was caught.
      if (body.website) return { status: 200, body: { accepted: true } };
      if (!(await verifyCaptcha(body.turnstileToken, req.ip)))
        return {
          status: 403,
          body: { error: "Captcha verification failed" },
        };

      await enqueueOutboxJob(team.id, "contact_sync", {
        email: body.email,
        sourcePageId: body.sourcePageId,
        sourcePath: body.sourcePath,
      });
      await raiseEvent(team.id, "lead.captured", {
        "requester.email": body.email,
        "lead.page": body.sourcePath,
      });
      return { status: 200, body: { accepted: true } };
    },
  },
  createTicket: {
    middleware: [ticketLimiter],
    handler: async ({ params, body, req }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      // Honeypot: same convention as lead capture (architecture.md
      // §13.3) — pretend success so a bot can't learn it was caught.
      // A fake ticketId/token pair is returned so the caller's shape
      // expectations are met without ever touching the database.
      if (body.website)
        return {
          status: 200,
          body: { ticketId: "tkt_dropped", token: "dropped" },
        };
      if (!(await verifyCaptcha(body.turnstileToken, req.ip)))
        return {
          status: 403,
          body: { error: "Captcha verification failed" },
        };

      const message = body.transcript
        ? `${body.transcript}\n\n---\n${body.message}`
        : body.message;
      const { ticket, token } = await createTicket({
        teamId: team.id,
        subject: body.subject,
        message,
        requesterEmail: body.email,
        requesterName: body.name,
        source: body.source,
      });

      const recipient = await getTicketNotificationRecipient(team.id, null);
      if (recipient) {
        notifyTeamOfRequesterMessage({
          teamId: team.id,
          ticketId: ticket.ticketId,
          recipientEmail: recipient,
          subject: ticket.subject,
        }).catch(() => {});
      }

      return { status: 200, body: { ticketId: ticket.ticketId, token } };
    },
  },
  getTicketThread: {
    middleware: [ticketThreadLimiter],
    handler: async ({ params, query }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const ticket = await getTicketByTicketId(team.id, params.ticketId);
      if (!ticket) return { status: 404, body: { error: "Not found" } };
      if (!(await verifyTicketAccess(ticket, query.token)))
        return {
          status: 401,
          body: { error: "Invalid or expired token" },
        };

      const [messages, byMessage] = await Promise.all([
        getTicketMessages(ticket.id),
        attachmentsByMessage(ticket.id),
      ]);
      return {
        status: 200,
        body: toPublicTicketThread(ticket, messages, byMessage),
      };
    },
  },
  markTicketRead: {
    middleware: [ticketThreadLimiter],
    handler: async ({ params, body }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const ticket = await getTicketByTicketId(team.id, params.ticketId);
      if (!ticket) return { status: 404, body: { error: "Not found" } };
      if (!(await verifyTicketAccess(ticket, body.token)))
        return {
          status: 401,
          body: { error: "Invalid or expired token" },
        };

      await markRequesterRead(team.id, ticket);
      return { status: 204, body: null };
    },
  },
  escalateTicket: {
    middleware: [ticketThreadLimiter],
    handler: async ({ params, body }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const ticket = await getTicketByTicketId(team.id, params.ticketId);
      if (!ticket) return { status: 404, body: { error: "Not found" } };
      if (!(await verifyTicketAccess(ticket, body.token)))
        return {
          status: 401,
          body: { error: "Invalid or expired token" },
        };

      if (body.email) await setAnonymousRequesterEmail(team.id, ticket, body.email);
      await escalateByRequester(team.id, ticket);
      return { status: 204, body: null };
    },
  },
  replyToTicketThread: {
    middleware: [ticketThreadLimiter],
    handler: async ({ params, body, req }) => {
      const team = await findTeamByPublicId(params.teamId);
      if (!team) return { status: 404, body: { error: "Team not found" } };

      const ticket = await getTicketByTicketId(team.id, params.ticketId);
      if (!ticket) return { status: 404, body: { error: "Not found" } };
      if (!(await verifyTicketAccess(ticket, body.token)))
        return {
          status: 401,
          body: { error: "Invalid or expired token" },
        };
      if (!(await verifyCaptcha(body.turnstileToken, req.ip)))
        return {
          status: 403,
          body: { error: "Captcha verification failed" },
        };

      await addTicketMessage({
        teamId: team.id,
        ticketDbId: ticket.id,
        author: "requester",
        content: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: body.message }],
            },
          ],
        },
      });

      const recipient = await getTicketNotificationRecipient(
        team.id,
        ticket.assigneeAccountId,
      );
      if (recipient) {
        notifyTeamOfRequesterMessage({
          teamId: team.id,
          ticketId: ticket.ticketId,
          recipientEmail: recipient,
          subject: ticket.subject,
        }).catch(() => {});
      }

      const [updated, messages, byMessage] = await Promise.all([
        getTicketByTicketId(team.id, ticket.ticketId),
        getTicketMessages(ticket.id),
        attachmentsByMessage(ticket.id),
      ]);
      return {
        status: 200,
        body: toPublicTicketThread(updated ?? ticket, messages, byMessage),
      };
    },
  },
});

createExpressEndpoints(contract.public, impl, router);

/** The live API reference's spec as committed (YAML converted to JSON,
 * hidden operations removed); served by the public site at /openapi.json. */
router.get(
  "/public/:teamId/content/api-reference/openapi.json",
  publicReadLimiter,
  async (req, res) => {
    const team = await findTeamByPublicId(req.params.teamId);
    const spec = team ? await readApiSpec(team.id) : null;
    if (!spec) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.setHeader("ETag", `"${spec.hash}"`);
    if (req.headers["if-none-match"] === `"${spec.hash}"`) {
      res.status(304).end();
      return;
    }
    res.type("application/json").send(spec.spec);
  },
);

/** Caddy on-demand TLS `ask` adapter. Caddy sends `GET ?domain=` and
 * issues a certificate only when this returns 200. Same host authority as
 * `GET /public/resolve-host`, so redirecting hosts (the other half of a
 * verified apex/www pair, a redirected subdomain, a verified redirect
 * domain) get certificates too —
 * an HTTPS 301 needs one. */
router.get("/public/tls-ask", publicReadLimiter, async (req, res) => {
  const domain = String(req.query.domain ?? req.query.host ?? "");
  // The widget host belongs to no team but still needs a certificate.
  if (domain && normalizeHost(domain) === getEmbedHost()) {
    res.status(200).end();
    return;
  }
  const resolved = await resolveHost(domain);
  if (!resolved) {
    res.status(404).end();
    return;
  }
  res.status(200).end();
});

export default router;
