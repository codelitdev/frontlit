import { initContract } from "@ts-rest/core";
import { z } from "zod";
import {
  errorSchema,
  itemsList,
  paginated,
  staleDraftErrorSchema,
} from "./schemas/common";
import {
  publicApiOperationSchema,
  publicApiReferenceSchema,
} from "./schemas/api-reference";
import {
  apiKeySchema,
  createApiKeyBodySchema,
  createdApiKeySchema,
  createTeamBodySchema,
  provisionTeamBodySchema,
  provisionTeamResponseSchema,
  renameTeamBodySchema,
  teamMembershipSchema,
  teamSchema,
} from "./schemas/teams";
import {
  deletePushSubscriptionBodySchema,
  pushConfigSchema,
  savePushSubscriptionBodySchema,
} from "./schemas/push";
import {
  acceptedTeamMemberSchema,
  createTeamInvitationBodySchema,
  cursorPage,
  invitationPreviewSchema,
  invitationSecretBodySchema,
  membershipListQuerySchema,
  teamInvitationSchema,
  teamMemberPageSchema,
  teamMemberSchema,
  transferOwnershipBodySchema,
  updateTeamMemberBodySchema,
} from "./schemas/memberships";
import {
  createPageBodySchema,
  listPagesQuerySchema,
  pageSchema,
  updatePageBodySchema,
  siteReleaseSchema,
  pagePullRequestSchema,
} from "./schemas/pages";
import {
  createThemeBodySchema,
  themeSchema,
  updateThemeBodySchema,
} from "./schemas/themes";
import {
  createMediaBodySchema,
  listMediaQuerySchema,
  mediaSchema,
  mediaUploadSignatureSchema,
  searchUnsplashQuerySchema,
  searchUnsplashResponseSchema,
  updateMediaBodySchema,
} from "./schemas/media";
import { listDocumentsQuerySchema } from "./schemas/documents";
import {
  articleMetaSchema,
  articleSchema,
  createArticleBodySchema,
  updateArticleBodySchema,
} from "./schemas/articles";
import {
  documentationHistoryQuerySchema,
  documentationHistorySchema,
  documentationPreviewSchema,
  documentationRevisionSchema,
  documentationRevisionReceiptSchema,
  unpublishDocumentationBodySchema,
  retryDocumentationPublicationBodySchema,
  queueDocumentationPublicationSchema,
  documentationPublicationSchema,
  documentationImprovementQuerySchema,
  documentationImprovementSchema,
  documentationImprovementsSchema,
  reviewDocumentationImprovementSchema,
  createDocumentationImprovementDraftSchema,
  documentationImprovementDraftSchema,
  preflightDocumentationPurgeSchema,
  commitDocumentationPurgeSchema,
  documentationPurgeSchema,
  documentationLiveIdentitySchema,
  documentationExpectedIdentitySchema,
  documentationSnapshotQuerySchema,
  documentationPublishBodySchema,
  documentationVersionBodySchema,
  documentationValidationBodySchema,
  documentationValidationReportSchema,
  documentationSettingsSchema,
  listDocumentationQuerySchema,
  updateDocumentationSettingsBodySchema,
  createDocumentationBodySchema,
  createDocumentationSectionBodySchema,
  documentationMetaSchema,
  documentationSchema,
  documentationSearchResultSchema,
  documentationSectionSchema,
  documentationValidationErrorSchema,
  searchDocumentationQuerySchema,
  updateDocumentationBodySchema,
  updateDocumentationSectionBodySchema,
} from "./schemas/documentation";
import {
  makePublicDocumentSchema,
  publicArticleAuthorSchema,
  publicPageSchema,
  sitemapResponseSchema,
} from "./schemas/public";
import {
  chatAttachmentCompleteBodySchema,
  chatAttachmentPresignBodySchema,
  chatFeedbackBodySchema,
  chatFeedbackResponseSchema,
  chatRequestBodySchema,
  chatResponseSchema,
  chatbotSettingsSchema,
  publicChatbotSettingsSchema,
  updateChatbotSettingsBodySchema,
} from "./schemas/chatbot";
import {
  createSupportSessionBodySchema,
  openSupportSessionBodySchema,
  openSupportSessionResponseSchema,
  supportSessionSchema,
} from "./schemas/support";
import {
  channelConnectionSchema,
  channelOptionsSchema,
  channelsSchema,
  connectDiscordBodySchema,
  updateChannelBodySchema,
} from "./schemas/channels";
import {
  productUpdateMetaSchema,
  productUpdateSchema,
  createProductUpdateBodySchema,
  updateProductUpdateBodySchema,
} from "./schemas/product-updates";
import {
  broadcastSchema,
  captureLeadBodySchema,
  captureLeadResponseSchema,
  contactSchema,
  createBroadcastBodySchema,
  createContactBodySchema,
  updateContactBodySchema,
  createEmailTemplateBodySchema,
  createSegmentBodySchema,
  listContactsQuerySchema,
  emailSettingsSchema,
  retryEmailProvisionResponseSchema,
  emailTemplateSchema,
  systemEmailTemplateSchema,
  segmentSchema,
  updateBroadcastBodySchema,
  updateEmailTemplateBodySchema,
  updateEmailSettingsBodySchema,
  updateSegmentBodySchema,
} from "./schemas/email";
import {
  createTicketBodySchema,
  listTicketsQuerySchema,
  publicCreateTicketBodySchema,
  publicCreateTicketResponseSchema,
  publicMarkTicketReadBodySchema,
  publicEscalateTicketBodySchema,
  publicReplyToTicketBodySchema,
  publicTicketThreadQuerySchema,
  completeTicketAttachmentBodySchema,
  replyToTicketBodySchema,
  ticketAttachmentSchema,
  ticketSchema,
  ticketWithMessagesSchema,
  updateTicketBodySchema,
} from "./schemas/help-desk";
import {
  addRedirectDomainBodySchema,
  attachCustomDomainBodySchema,
  domainSettingsSchema,
  updateRedirectDomainBodySchema,
  resolveHostQuerySchema,
  resolveHostResponseSchema,
  setRedirectSubdomainBodySchema,
  setSearchVisibilityBodySchema,
  setPrimaryCustomDomainBodySchema,
  setTeamSubdomainBodySchema,
} from "./schemas/domains";
import {
  cookieConsentRecordSchema,
  listCookieConsentsQuerySchema,
  publicTeamSettingsSchema,
  recordCookieConsentBodySchema,
  teamSettingsSchema,
  updateTeamSettingsBodySchema,
} from "./schemas/settings";
import {
  espConfigSchema,
  testEspConfigBodySchema,
  testEspConfigResponseSchema,
  upsertEspConfigBodySchema,
} from "./schemas/esp";
import { aiConfigSchema, updateAiConfigBodySchema } from "./schemas/ai";
import {
  channelToolSchema,
  channelToolTestSchema,
  channelToolsSchema,
  createMcpConnectionBodySchema,
  finishMcpSignInBodySchema,
  inspectMcpServerBodySchema,
  mcpAutomationRunSchema,
  mcpAutomationSchema,
  mcpConnectionSchema,
  mcpServerSignInSchema,
  runToolCallBodySchema,
  saveChannelToolBodySchema,
  saveMcpAutomationBodySchema,
  testChannelToolBodySchema,
  updateMcpConnectionBodySchema,
} from "./schemas/mcp-connections";

const c = initContract();

/**
 * Team scope is not encoded in most resource URLs (e.g. `/pages`, `/themes`)
 * — it's derived from the auth context (API key, or session + selected-team
 * header). Only team-management endpoints themselves use `/teams/:teamId`
 * since they operate on the team resource directly.
 */
const teamsContract = c.router(
  {
    list: {
      method: "GET",
      path: "/teams",
      responses: { 200: itemsList(teamMembershipSchema) },
      summary: "List the teams the current account belongs to",
    },
    create: {
      method: "POST",
      path: "/teams",
      body: createTeamBodySchema,
      responses: { 201: teamSchema },
      summary: "Create a new team",
    },
    rename: {
      method: "PATCH",
      path: "/teams/:teamId",
      body: renameTeamBodySchema,
      responses: { 200: teamSchema, 404: errorSchema },
      summary: "Rename a team",
    },
    remove: {
      method: "DELETE",
      path: "/teams/:teamId",
      responses: { 204: c.noBody(), 403: errorSchema, 404: errorSchema },
      summary: "Delete a team and everything scoped to it (pages, themes, ...)",
    },
    listKeys: {
      method: "GET",
      path: "/teams/:teamId/keys",
      responses: { 200: itemsList(apiKeySchema), 404: errorSchema },
      summary: "List a team's API keys",
    },
    createKey: {
      method: "POST",
      path: "/teams/:teamId/keys",
      body: createApiKeyBodySchema,
      responses: { 201: createdApiKeySchema, 404: errorSchema },
      summary: "Create a new API key for a team",
      description:
        "The response's `key` field is the full secret and is only ever returned once — store it securely. Subsequent listings only expose the key's prefix.",
    },
    removeKey: {
      method: "DELETE",
      path: "/teams/:teamId/keys/:keyId",
      responses: { 204: c.noBody(), 404: errorSchema },
      summary: "Revoke an API key by its id",
    },
    listMembers: {
      method: "GET",
      path: "/teams/:teamId/members",
      query: membershipListQuerySchema,
      responses: {
        200: teamMemberPageSchema,
        403: errorSchema,
        404: errorSchema,
      },
      summary: "List accepted members of a team",
    },
    updateMember: {
      method: "PATCH",
      path: "/teams/:teamId/members/:memberId",
      body: updateTeamMemberBodySchema,
      responses: {
        200: teamMemberSchema,
        403: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Replace a member's permission set",
    },
    removeMember: {
      method: "DELETE",
      path: "/teams/:teamId/members/:memberId",
      responses: {
        204: c.noBody(),
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Remove a non-owner member from a team",
    },
    leave: {
      method: "POST",
      path: "/teams/:teamId/members/leave",
      body: c.noBody(),
      responses: {
        204: c.noBody(),
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Leave a team (non-owners only)",
    },
    transferOwnership: {
      method: "POST",
      path: "/teams/:teamId/transfer-ownership",
      body: transferOwnershipBodySchema,
      responses: {
        200: teamSchema,
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Transfer team ownership to an accepted member",
    },
    listInvitations: {
      method: "GET",
      path: "/teams/:teamId/invitations",
      query: membershipListQuerySchema,
      responses: {
        200: cursorPage(teamInvitationSchema),
        403: errorSchema,
        404: errorSchema,
      },
      summary: "List pending invitations for a team",
    },
    createInvitation: {
      method: "POST",
      path: "/teams/:teamId/invitations",
      body: createTeamInvitationBodySchema,
      responses: {
        201: teamInvitationSchema,
        403: errorSchema,
        404: errorSchema,
        409: errorSchema,
        502: errorSchema,
      },
      summary: "Create or rotate a pending invitation",
    },
    resendInvitation: {
      method: "POST",
      path: "/teams/:teamId/invitations/:invitationId/resend",
      body: c.noBody(),
      responses: {
        200: teamInvitationSchema,
        403: errorSchema,
        404: errorSchema,
        502: errorSchema,
      },
      summary: "Rotate the token and resend a pending invitation",
    },
    revokeInvitation: {
      method: "DELETE",
      path: "/teams/:teamId/invitations/:invitationId",
      responses: {
        204: c.noBody(),
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Revoke a pending invitation",
    },
  },
  { metadata: { tag: "Teams" } },
);

const teamInvitationsContract = c.router(
  {
    preview: {
      method: "POST",
      path: "/team-invitations/preview",
      body: invitationSecretBodySchema,
      responses: {
        200: invitationPreviewSchema,
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Preview a team invitation for the signed-in account",
    },
    accept: {
      method: "POST",
      path: "/team-invitations/accept",
      body: invitationSecretBodySchema,
      responses: {
        200: acceptedTeamMemberSchema,
        403: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Accept a team invitation",
    },
    reject: {
      method: "POST",
      path: "/team-invitations/reject",
      body: invitationSecretBodySchema,
      responses: {
        204: c.noBody(),
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Reject a team invitation",
    },
  },
  { metadata: { tag: "Teams" } },
);

/** Web Push for the signed-in admin account's browsers (web app session
 * only: no API keys, no MCP). */
const pushSubscriptionsContract = c.router(
  {
    config: {
      method: "GET",
      path: "/push-subscriptions/config",
      responses: { 200: pushConfigSchema },
      summary: "Get the Web Push public key",
    },
    save: {
      method: "PUT",
      path: "/push-subscriptions",
      body: savePushSubscriptionBodySchema,
      responses: { 204: c.noBody() },
      summary: "Save this browser's push subscription",
    },
    remove: {
      // POST: the web app's API proxy does not forward DELETE bodies.
      method: "POST",
      path: "/push-subscriptions/remove",
      body: deletePushSubscriptionBodySchema,
      responses: { 204: c.noBody() },
      summary: "Delete this browser's push subscription",
    },
  },
  { metadata: { tag: "Notifications" } },
);

/**
 * Server-to-server endpoint for multi-tenant consumers to provision one
 * FrontLit team per one of their own tenants. Auth is a static shared
 * secret (`X-Frontlit-Provisioning-Secret` header), not a normal API
 * key/session — at provisioning time no team/key exists yet for the caller.
 */
const provisioningContract = c.router(
  {
    provisionTeam: {
      method: "POST",
      path: "/provisioning/teams",
      body: provisionTeamBodySchema,
      responses: {
        200: provisionTeamResponseSchema,
        400: errorSchema,
        401: errorSchema,
        500: errorSchema,
      },
      summary: "Find-or-create a team for a consumer-supplied tenant id",
      description:
        "Idempotent by `externalId`. Requires the X-Frontlit-Provisioning-Secret header.",
    },
  },
  { metadata: { tag: "Teams" } },
);

const pagesContract = c.router(
  {
    create: {
      method: "POST",
      path: "/pages",
      body: createPageBodySchema,
      responses: {
        201: pageSchema,
        400: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Create a page or a translation of one",
    },
    list: {
      method: "GET",
      path: "/pages",
      query: listPagesQuerySchema,
      responses: { 200: paginated(pageSchema), 400: errorSchema },
      summary: "List pages",
      description: "Returns a paginated list of pages belonging to the current team.",
    },
    get: {
      method: "GET",
      path: "/pages/:pageId",
      responses: { 200: pageSchema, 404: errorSchema },
      summary: "Get a page",
    },
    update: {
      method: "PATCH",
      path: "/pages/:pageId",
      body: updatePageBodySchema,
      responses: {
        200: pageSchema,
        400: errorSchema,
        404: errorSchema,
        409: z.union([staleDraftErrorSchema, errorSchema]),
      },
      summary: "Update a page",
      description:
        "Used for metadata edits and for persisting the builder's draft layout. Custom-page slug changes apply immediately; standard-page URLs are fixed. Layouts must retain exactly one locked, team-shared header and footer, plus FrontLit's required host-resolved data slot on dynamic standard pages.",
    },
    remove: {
      method: "DELETE",
      path: "/pages/:pageId",
      responses: { 204: c.noBody(), 404: errorSchema, 409: errorSchema },
      summary: "Delete a page",
      description: "Standard (non-deletable) pages return 409.",
    },
    publish: {
      method: "POST",
      path: "/pages/:pageId/publish",
      body: c.noBody(),
      responses: {
        200: pageSchema,
        400: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Publish a page",
      description:
        "Copies the page's draft layout and SEO fields into the published fields the public site renders.",
    },
    discardDraft: {
      method: "POST",
      path: "/pages/:pageId/discard-draft",
      body: c.noBody(),
      responses: { 200: pageSchema, 404: errorSchema },
      summary: "Discard a page's draft changes",
      description:
        "Resets the draft layout and SEO fields back to whatever is currently published.",
    },
    createPullRequest: {
      method: "POST",
      path: "/pages/:pageId/pull-request",
      body: c.noBody(),
      responses: {
        201: pagePullRequestSchema,
        404: errorSchema,
        409: z.object({ error: z.string(), code: z.string().optional() }).passthrough(),
      },
      summary: "Open a pull request with a page's draft",
      description:
        "For Git-owned pages: commits the draft page file (and site.json when the header or footer changed) to a new branch and opens a pull request. Returns 409 UPSTREAM_CHANGED when the file changed in GitHub since the live release.",
    },
    listReleases: {
      method: "GET",
      path: "/site/releases",
      responses: { 200: z.object({ items: z.array(siteReleaseSchema) }) },
      summary: "List site releases",
      description:
        "Newest first. A release is an immutable snapshot of every published page plus the site header and footer; exactly one is live.",
    },
    activateRelease: {
      method: "POST",
      path: "/site/releases/:releaseId/activate",
      body: c.noBody(),
      responses: { 200: siteReleaseSchema, 404: errorSchema },
      summary: "Activate a site release",
      description:
        "Rolls the public site back (or forward) to this release. Drafts are untouched.",
    },
  },
  { metadata: { tag: "Pages" } },
);

const themesContract = c.router(
  {
    create: {
      method: "POST",
      path: "/themes",
      body: createThemeBodySchema,
      responses: { 201: themeSchema },
      summary: "Create a saved theme",
    },
    list: {
      method: "GET",
      path: "/themes",
      responses: { 200: itemsList(themeSchema) },
      summary: "List saved themes for the current team",
    },
    get: {
      method: "GET",
      path: "/themes/:themeId",
      responses: { 200: themeSchema, 404: errorSchema },
      summary: "Get a saved theme",
    },
    update: {
      method: "PATCH",
      path: "/themes/:themeId",
      body: updateThemeBodySchema,
      responses: { 200: themeSchema, 404: errorSchema },
      summary: "Update a saved theme",
    },
    remove: {
      method: "DELETE",
      path: "/themes/:themeId",
      responses: { 204: c.noBody(), 404: errorSchema },
      summary: "Delete a saved theme",
    },
  },
  { metadata: { tag: "Themes" } },
);

const mediaContract = c.router(
  {
    presigned: {
      method: "POST",
      path: "/media/presigned",
      body: c.noBody(),
      responses: {
        200: mediaUploadSignatureSchema,
        503: errorSchema,
        500: errorSchema,
      },
      summary: "Generate a MediaLit upload signature",
      description:
        "Returns a short-lived MediaLit signature and endpoint. Upload files directly to `${endpoint}/media/create/resumable` with the signature in the `x-medialit-signature` header (TUS resumable upload).",
    },
    create: {
      method: "POST",
      path: "/media",
      body: createMediaBodySchema,
      responses: {
        201: mediaSchema,
        422: errorSchema,
        503: errorSchema,
        500: errorSchema,
      },
      summary: "Register an uploaded file in the team's media library",
      description:
        "Seals the MediaLit upload (temp → permanent) and adds it to the team's library. Idempotent by `mediaLitId`.",
    },
    list: {
      method: "GET",
      path: "/media",
      query: listMediaQuerySchema,
      responses: { 200: paginated(mediaSchema) },
      summary: "List the team's media library",
    },
    searchUnsplash: {
      method: "GET",
      path: "/media/unsplash",
      query: searchUnsplashQuerySchema,
      responses: {
        200: searchUnsplashResponseSchema,
        502: errorSchema,
      },
      summary: "Search Unsplash through the FrontLit API",
      description:
        "Uses the server-side UNSPLASH_ACCESS_KEY. When the key is unset, `configured` is false and the client should fall back to a pasted Unsplash URL.",
    },
    get: {
      method: "GET",
      path: "/media/:mediaId",
      responses: { 200: mediaSchema, 404: errorSchema },
      summary: "Get a media item",
    },
    update: {
      method: "PATCH",
      path: "/media/:mediaId",
      body: updateMediaBodySchema,
      responses: { 200: mediaSchema, 404: errorSchema },
      summary: "Update a media item's alt text or caption",
    },
    remove: {
      method: "DELETE",
      path: "/media/:mediaId",
      responses: { 204: c.noBody(), 404: errorSchema, 409: errorSchema },
      summary: "Delete a media item",
      description:
        "Deletes the file from MediaLit and removes it from the team's library.",
    },
  },
  { metadata: { tag: "Media" } },
);

/**
 * Shared factory behind the three typed Content resources. One
 * implementation, type-named endpoints, so the OpenAPI spec and MCP tool
 * list stay self-describing for API consumers instead of exposing the
 * internal document-kind discriminator.
 */
function makeDocumentContract(
  resource: string,
  tag: string,
  label: string,
  pluralLabel: string,
  schema: z.ZodTypeAny,
  createBody: z.ZodTypeAny,
  updateBody: z.ZodTypeAny,
) {
  return c.router(
    {
      create: {
        method: "POST",
        path: `/${resource}`,
        body: createBody,
        responses: {
          201: schema,
          400: documentationValidationErrorSchema,
          422: documentationValidationErrorSchema,
        },
        summary: `Create a ${label}`,
      },
      list: {
        method: "GET",
        path: `/${resource}`,
        query: listDocumentsQuerySchema,
        responses: { 200: paginated(schema) },
        summary: `List ${pluralLabel}`,
      },
      get: {
        method: "GET",
        path: `/${resource}/:documentId`,
        responses: { 200: schema, 404: errorSchema },
        summary: `Get a ${label}`,
      },
      update: {
        method: "PATCH",
        path: `/${resource}/:documentId`,
        body: updateBody,
        responses: {
          200: schema,
          400: z.union([errorSchema, documentationValidationErrorSchema]),
          404: errorSchema,
          409: z.union([staleDraftErrorSchema, errorSchema]),
          422: documentationValidationErrorSchema,
        },
        summary: `Update a ${label}`,
        description:
          "Writes content to draft fields (architecture.md §3). Slug changes apply to the public URL immediately; publish content changes separately.",
      },
      publish: {
        method: "POST",
        path: `/${resource}/:documentId/publish`,
        body: c.noBody(),
        responses: {
          200: schema,
          404: errorSchema,
          422: documentationValidationErrorSchema,
        },
        summary: `Publish a ${label}`,
      },
      discardDraft: {
        method: "POST",
        path: `/${resource}/:documentId/discard-draft`,
        body: c.noBody(),
        responses: { 200: schema, 404: errorSchema },
        summary: `Discard a ${label}'s draft changes`,
      },
      remove: {
        method: "DELETE",
        path: `/${resource}/:documentId`,
        responses: { 204: c.noBody(), 404: errorSchema },
        summary: `Delete a ${label}`,
      },
    },
    { metadata: { tag } },
  );
}

const articlesContract = makeDocumentContract(
  "content/articles",
  "Content: Articles",
  "article",
  "articles",
  articleSchema,
  createArticleBodySchema,
  updateArticleBodySchema,
);
const baseDocumentationContract = makeDocumentContract(
  "content/documentation",
  "Content: Documentation",
  "documentation page",
  "documentation pages",
  documentationSchema,
  createDocumentationBodySchema,
  updateDocumentationBodySchema,
);
const documentationContract = c.router({
  ...baseDocumentationContract,
  list: {
    ...baseDocumentationContract.list,
    query: listDocumentationQuerySchema,
  },
  discardDraft: {
    ...baseDocumentationContract.discardDraft,
    body: documentationVersionBodySchema,
    responses: {
      200: documentationSchema,
      404: errorSchema,
      409: documentationValidationErrorSchema,
    },
  },
  remove: {
    ...baseDocumentationContract.remove,
    query: documentationVersionBodySchema.extend({
      expectedDraftVersion: z.coerce.number().int().positive(),
    }),
    responses: {
      ...baseDocumentationContract.remove.responses,
      409: documentationValidationErrorSchema,
    },
  },
  create: {
    ...baseDocumentationContract.create,
    responses: {
      ...baseDocumentationContract.create.responses,
      422: documentationValidationErrorSchema,
    },
  },
  update: {
    ...baseDocumentationContract.update,
    responses: {
      ...baseDocumentationContract.update.responses,
      400: z.union([errorSchema, documentationValidationErrorSchema]),
      409: documentationValidationErrorSchema,
      422: documentationValidationErrorSchema,
    },
  },
  publish: {
    ...baseDocumentationContract.publish,
    body: documentationPublishBodySchema,
    responses: {
      ...baseDocumentationContract.publish.responses,
      409: documentationValidationErrorSchema,
      422: documentationValidationErrorSchema,
      429: documentationValidationErrorSchema,
    },
  },
});
/** Product updates are documents internally (`kind: "changelog"`). */
const productUpdatesContract = makeDocumentContract(
  "content/product-updates",
  "Content: Product updates",
  "product update",
  "product updates",
  productUpdateSchema,
  createProductUpdateBodySchema,
  updateProductUpdateBodySchema,
);

/** The help-center nav tree a "doc" document's `meta.sectionId` points
 * into (architecture.md §5.1), plus search over published content
 * (§6.4), backed by the pgvector chunks generated on publish. */
const documentationSectionsContract = c.router(
  {
    listImprovements: {
      method: "GET",
      path: "/content/documentation/improvements",
      query: documentationImprovementQuerySchema,
      responses: { 200: documentationImprovementsSchema, 404: errorSchema },
    },
    getImprovement: {
      method: "GET",
      path: "/content/documentation/improvements/:itemId",
      responses: { 200: documentationImprovementSchema, 404: errorSchema },
    },
    reviewImprovement: {
      method: "PATCH",
      path: "/content/documentation/improvements/:itemId",
      body: reviewDocumentationImprovementSchema,
      responses: {
        200: documentationImprovementSchema,
        404: errorSchema,
        403: documentationValidationErrorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    createImprovementDraft: {
      method: "POST",
      path: "/content/documentation/improvements/:itemId/draft",
      body: createDocumentationImprovementDraftSchema,
      responses: {
        201: documentationImprovementDraftSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    listPublications: {
      method: "GET",
      path: "/content/documentation/publications",
      query: documentationHistoryQuerySchema,
      responses: { 200: documentationHistorySchema, 404: errorSchema },
    },
    preview: {
      method: "POST",
      path: "/content/documentation/:documentId/preview",
      body: documentationVersionBodySchema,
      responses: {
        200: documentationPreviewSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    listRevisions: {
      method: "GET",
      path: "/content/documentation/:documentId/revisions",
      responses: {
        200: itemsList(documentationRevisionReceiptSchema),
        404: errorSchema,
      },
    },
    getRevision: {
      method: "GET",
      path: "/content/documentation/:documentId/revisions/:revisionId",
      responses: { 200: documentationRevisionSchema, 404: errorSchema },
    },
    unpublish: {
      method: "POST",
      path: "/content/documentation/:documentId/unpublish",
      body: unpublishDocumentationBodySchema,
      responses: {
        202: documentationPublicationSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    retryPublication: {
      method: "POST",
      path: "/content/documentation/publications/:publicationId/retry",
      body: retryDocumentationPublicationBodySchema,
      responses: {
        202: documentationPublicationSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    queuePublication: {
      method: "POST",
      path: "/content/documentation/publications",
      body: queueDocumentationPublicationSchema,
      responses: {
        202: documentationPublicationSchema,
        400: documentationValidationErrorSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
        429: documentationValidationErrorSchema,
      },
    },
    getPublication: {
      method: "GET",
      path: "/content/documentation/publications/:publicationId",
      responses: {
        200: documentationPublicationSchema,
        400: documentationValidationErrorSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    preflightPurge: {
      method: "POST",
      path: "/content/documentation/purges/preflight",
      body: preflightDocumentationPurgeSchema,
      responses: {
        201: documentationPurgeSchema,
        400: documentationValidationErrorSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    commitPurge: {
      method: "POST",
      path: "/content/documentation/purges",
      body: commitDocumentationPurgeSchema,
      responses: {
        200: documentationPurgeSchema,
        400: documentationValidationErrorSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    getPurge: {
      method: "GET",
      path: "/content/documentation/purges/:purgeId",
      responses: {
        200: documentationPurgeSchema,
        400: documentationValidationErrorSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
      },
    },
    validate: {
      method: "POST",
      path: "/content/documentation/validate",
      body: documentationValidationBodySchema,
      responses: {
        200: documentationValidationReportSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
        422: documentationValidationErrorSchema,
        400: documentationValidationErrorSchema,
        429: documentationValidationErrorSchema,
      },
    },
    getSettings: {
      method: "GET",
      path: "/content/documentation/settings",
      responses: { 200: documentationSettingsSchema },
    },
    updateSettings: {
      method: "PATCH",
      path: "/content/documentation/settings",
      body: updateDocumentationSettingsBodySchema,
      responses: {
        200: documentationSettingsSchema,
        409: documentationValidationErrorSchema,
      },
    },

    create: {
      method: "POST",
      path: "/content/documentation/sections",
      body: createDocumentationSectionBodySchema,
      responses: {
        201: documentationSectionSchema,
        409: documentationValidationErrorSchema,
      },
      summary: "Create a help-center section",
    },
    list: {
      method: "GET",
      path: "/content/documentation/sections",
      responses: { 200: itemsList(documentationSectionSchema) },
      summary: "List help-center sections, ordered",
    },
    update: {
      method: "PATCH",
      path: "/content/documentation/sections/:sectionId",
      body: updateDocumentationSectionBodySchema,
      responses: {
        200: documentationSectionSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
      },
      summary: "Update a help-center section",
    },
    remove: {
      method: "DELETE",
      path: "/content/documentation/sections/:sectionId",
      query: z.object({ expectedDocsDraftVersion: z.coerce.number().int().positive() }),
      responses: {
        409: documentationValidationErrorSchema,
        204: c.noBody(),
        404: errorSchema,
      },
      summary: "Delete a help-center section",
    },
    search: {
      method: "GET",
      path: "/content/documentation/search",
      query: searchDocumentationQuerySchema,
      responses: { 200: itemsList(documentationSearchResultSchema) },
      summary:
        "Search the team's published docs, pages, blog, changelog and API reference",
      description:
        "Embeds `q` and ranks the team's pgvector doc chunks by cosine similarity (architecture.md §6.4).",
    },
  },
  { metadata: { tag: "Content: Documentation" } },
);

const publicArticleSchema = makePublicDocumentSchema(articleMetaSchema).extend({
  author: publicArticleAuthorSchema.nullable(),
});
const publicDocumentationSchema = makePublicDocumentSchema(
  documentationMetaSchema,
).extend({
  publicationId: z.string().nullable(),
  policyEpoch: z.number(),
  revisionId: z.string(),
  revisionHash: z.string(),
  /** Snapshot only (docs i18n): the language this item is shown in. */
  locale: z.string().nullable().optional(),
  /** Shown in the default language because no translation is published. */
  fallback: z.boolean().optional(),
  /** The default-language page's route; differs when a translation has its own slug. */
  sourceSlug: z.string().optional(),
  /** Route of this page in every language it is published in, by locale. */
  alternates: z.record(z.string()).optional(),
});
const publicProductUpdateSchema = makePublicDocumentSchema(productUpdateMetaSchema);

/**
 * Unauthenticated, published-only reads for public site rendering
 * (architecture.md §5.4). Resolved by the team's *public* id — no
 * session/API key. Draft fields never appear in these responses.
 */
const publicContract = c.router(
  {
    resolveHost: {
      method: "GET",
      path: "/public/resolve-host",
      query: resolveHostQuerySchema,
      responses: { 200: resolveHostResponseSchema, 404: errorSchema },
      summary:
        'Resolve a request Host to a team (apps/sites tenant middleware + TLS "ask")',
      description:
        "Answers 200 only for a claimed `<slug>.<PLATFORM_SITE_DOMAIN>` subdomain or a host of a verified custom domain (architecture.md §12.1/§12.2). `redirect` is true for every host other than `canonicalHost` — the other half of an apex/www pair, and the subdomain unless the team keeps it serving.",
    },
    getSettings: {
      method: "GET",
      path: "/public/:teamId/settings",
      /** `release` + `token`: theme and redirects of a signed preview. */
      query: z.object({ release: z.string().optional(), token: z.string().optional() }),
      responses: { 200: publicTeamSettingsSchema, 404: errorSchema },
      summary:
        "Get a team's public branding, code-injection and cookie banner settings",
      description:
        "Feeds the apps/sites site shell (architecture.md §12.5) — never leaks anything beyond what already ships in the page HTML.",
    },
    getPageBySlug: {
      method: "GET",
      path: "/public/:teamId/pages",
      // A `:slug` path param can't carry an empty string (the
      // homepage's slug, architecture.md §4.2), so it's a query param
      // instead of a `/pages/:slug` path segment.
      query: z.object({
        slug: z.string().optional(),
        /** A site language; the default language when omitted. */
        locale: z.string().optional(),
        /** A pull request preview release, with its signed `token`. */
        release: z.string().optional(),
        token: z.string().optional(),
      }),
      responses: { 200: publicPageSchema, 404: errorSchema },
      summary: "Get a team's published page layout by slug",
      description:
        "Omit `slug` (or pass an empty string) to resolve the homepage. `release` + `token` render a signed pull request preview instead of the live site.",
    },
    getSitemap: {
      method: "GET",
      path: "/public/:teamId/sitemap",
      responses: { 200: sitemapResponseSchema, 404: errorSchema },
      summary: "List every published, robots-allowed URL for a team",
      description:
        "Fully derived from what's published — feeds sitemap.xml and RSS generation (architecture.md §12.3). No authored/curated state.",
    },
    getChatbotSettings: {
      method: "GET",
      path: "/public/:teamId/chatbot",
      responses: { 200: publicChatbotSettingsSchema, 404: errorSchema },
      summary: "Get a team's public chatbot widget settings",
      description:
        "Lets apps/sites decide whether to mount the floating widget and how to skin it (architecture.md §7.3).",
    },
    listArticles: {
      method: "GET",
      path: "/public/:teamId/content/articles",
      query: z.object({
        offset: z.coerce.number().int().min(1).optional(),
        itemsPerPage: z.coerce.number().int().min(1).optional(),
      }),
      responses: {
        200: paginated(publicArticleSchema),
        404: errorSchema,
      },
      summary: "List a team's published articles",
    },
    getArticleBySlug: {
      method: "GET",
      path: "/public/:teamId/content/articles/:slug",
      responses: { 200: publicArticleSchema, 404: errorSchema },
      summary: "Get a team's published article by slug",
    },
    listDocumentationSections: {
      method: "GET",
      path: "/public/:teamId/content/documentation/sections",
      responses: {
        200: itemsList(documentationSectionSchema).merge(
          documentationLiveIdentitySchema,
        ),
        404: errorSchema,
      },
      summary: "List a team's help-center nav sections",
    },
    searchDocumentation: {
      method: "GET",
      path: "/public/:teamId/content/documentation/search",
      query: searchDocumentationQuerySchema,
      responses: {
        200: itemsList(documentationSearchResultSchema),
        404: errorSchema,
        429: errorSchema,
      },
      summary:
        "Search a team's published docs, pages, blog, changelog and API reference (deflection before ticket submission, §11.2)",
    },
    listDocumentation: {
      method: "GET",
      path: "/public/:teamId/content/documentation",
      query: z.object({
        offset: z.coerce.number().int().min(1).optional(),
        itemsPerPage: z.coerce.number().int().min(1).optional(),
      }),
      responses: {
        200: paginated(publicDocumentationSchema).merge(
          documentationLiveIdentitySchema,
        ),
        404: errorSchema,
      },
      summary: "List a team's published documentation",
    },
    getDocumentationSnapshot: {
      method: "GET",
      path: "/public/:teamId/content/documentation/snapshot",
      query: documentationSnapshotQuerySchema,
      responses: {
        200: documentationLiveIdentitySchema.extend({
          items: z.array(publicDocumentationSchema),
          sections: z.array(documentationSectionSchema),
          defaultLocale: z.string(),
          /** Extra languages readers can browse at /<locale>/docs. */
          locales: z.array(z.string()),
        }),
        404: errorSchema,
        409: documentationValidationErrorSchema,
      },
    },
    getApiReference: {
      method: "GET",
      path: "/public/:teamId/content/api-reference",
      responses: { 200: publicApiReferenceSchema, 404: errorSchema },
      summary: "Get a team's live API reference: navigation and landing data",
    },
    getApiOperation: {
      method: "GET",
      path: "/public/:teamId/content/api-reference/operation",
      query: z.object({ route: z.string().min(1).max(300) }),
      responses: { 200: publicApiOperationSchema, 404: errorSchema },
      summary: "Get one operation page of a team's API reference",
    },
    getDocumentationByPath: {
      method: "GET",
      path: "/public/:teamId/content/documentation/by-slug",
      query: documentationExpectedIdentitySchema.extend({ slug: z.string() }),
      responses: {
        200: publicDocumentationSchema,
        404: errorSchema,
        409: documentationValidationErrorSchema,
      },
    },
    getDocumentationBySlug: {
      method: "GET",
      path: "/public/:teamId/content/documentation/:slug",
      responses: { 200: publicDocumentationSchema, 404: errorSchema },
      summary: "Get a team's published documentation page by slug",
    },
    listProductUpdates: {
      method: "GET",
      path: "/public/:teamId/content/product-updates",
      query: z.object({
        offset: z.coerce.number().int().min(1).optional(),
        itemsPerPage: z.coerce.number().int().min(1).max(1000).optional(),
      }),
      responses: {
        200: paginated(publicProductUpdateSchema),
        404: errorSchema,
      },
      summary: "List a team's published product updates",
    },
    getProductUpdateBySlug: {
      method: "GET",
      path: "/public/:teamId/content/product-updates/:slug",
      responses: { 200: publicProductUpdateSchema, 404: errorSchema },
      summary: "Get a team's published product update by slug",
    },
    presignChatAttachment: {
      method: "POST",
      path: "/public/:teamId/chat/attachments/presign",
      body: chatAttachmentPresignBodySchema,
      responses: {
        200: mediaUploadSignatureSchema.extend({
          conversationId: z.string(),
          conversationToken: z.string(),
        }),
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary:
        "Mint a MediaLit signature for a chatbot file. Does not add the file to the media library.",
    },
    completeChatAttachment: {
      method: "POST",
      path: "/public/:teamId/chat/attachments",
      body: chatAttachmentCompleteBodySchema,
      responses: {
        201: ticketAttachmentSchema,
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary:
        "Seal a MediaLit upload and attach it to the chatbot ticket, not the media library.",
    },
    chat: {
      method: "POST",
      path: "/public/:teamId/chat",
      body: chatRequestBodySchema,
      responses: {
        200: chatResponseSchema,
        400: errorSchema,
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Ask the team's RAG chatbot a question",
      description:
        "Persists the conversation, retrieves the best matching chunks from the team's published docs, pages, blog, changelog and API reference, and returns an answer grounded in them plus cited sources. The returned conversation credentials let the widget receive later agent replies. 403 if the chatbot is disabled for the team.",
    },
    chatFeedback: {
      method: "POST",
      path: "/public/:teamId/chat/feedback",
      body: chatFeedbackBodySchema,
      responses: {
        200: chatFeedbackResponseSchema,
        401: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Rate a chatbot answer (thumbs up or down)",
      description:
        "Records the visitor's rating on a bot answer in their conversation. A thumbs down also files the question under documentation improvements so the team can see which questions the docs and pages don't answer well.",
    },
    openSupportSession: {
      method: "POST",
      path: "/public/:teamId/support-sessions/open",
      body: openSupportSessionBodySchema,
      responses: {
        200: openSupportSessionResponseSchema,
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Open the chat widget for an in-app support session",
      description:
        "Called by the chat widget with the session token from `POST /support-sessions`. Returns the requester's open chat with a fresh access token, or no ticket and the prefilled message. Creates nothing; the first chat message (with `sessionToken`) creates the ticket. 401 for a missing, expired or other-team token.",
    },
    recordCookieConsent: {
      method: "POST",
      path: "/public/:teamId/cookie-consent",
      body: recordCookieConsentBodySchema,
      responses: {
        204: c.noBody(),
        400: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Record a visitor's cookie banner decision",
      description:
        "Called by the site's cookie banner on a visitor's first decision and every change, so the team can show that the visitor consented (docs/cookie-consent.md §10). The server adds the visitor's anonymized IP address and browser. 400 when the revision isn't one the site's banner had, or the categories don't match the action. Rate-limited per address and site.",
    },
    captureLead: {
      method: "POST",
      path: "/public/:teamId/leads",
      body: captureLeadBodySchema,
      responses: {
        200: captureLeadResponseSchema,
        403: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Capture a lead from a page's email-form block",
      description:
        "Enqueues a contact-sync job to SendLit and returns immediately — capture never depends on SendLit being reachable (architecture.md §10.2).",
    },
    createTicket: {
      method: "POST",
      path: "/public/:teamId/tickets",
      body: publicCreateTicketBodySchema,
      responses: {
        200: publicCreateTicketResponseSchema,
        403: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary:
        "Raise a support ticket (support-form block, chatbot escalation, or headless)",
      description:
        "One of the three submission doors in architecture.md §11.2. Returns the magic-link token once.",
    },
    getTicketThread: {
      method: "GET",
      path: "/public/:teamId/tickets/:ticketId/messages",
      query: publicTicketThreadQuerySchema,
      responses: {
        200: ticketWithMessagesSchema,
        401: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Read a ticket thread via its magic-link token",
    },
    markTicketRead: {
      method: "POST",
      path: "/public/:teamId/tickets/:ticketId/read",
      body: publicMarkTicketReadBodySchema,
      responses: {
        204: z.null(),
        401: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Mark a ticket thread read by the requester",
      description:
        "The chat calls this while the conversation is on screen. Replies after this time count as unread.",
    },
    escalateTicket: {
      method: "POST",
      path: "/public/:teamId/tickets/:ticketId/escalate",
      body: publicEscalateTicketBodySchema,
      responses: {
        204: z.null(),
        401: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Hand a chat to the team (Talk to a human)",
      description:
        "Stops the assistant and alerts the team, the same outcome as the assistant handing off. Does nothing if a person already has the conversation.",
    },
    replyToTicketThread: {
      method: "POST",
      path: "/public/:teamId/tickets/:ticketId/messages",
      body: publicReplyToTicketBodySchema,
      responses: {
        200: ticketWithMessagesSchema,
        401: errorSchema,
        403: errorSchema,
        404: errorSchema,
        429: errorSchema,
      },
      summary: "Reply on a ticket thread via its magic-link token",
    },
  },
  { metadata: { tag: "Public" } },
);

/** Team-scoped support ticket inbox (architecture.md §11.3). Public
 * submission and the magic-link thread endpoints live on `publicContract`
 * instead — visitors never authenticate. */
const ticketsContract = c.router(
  {
    documentationFeedback: {
      method: "POST",
      path: "/tickets/:ticketId/documentation-feedback",
      body: z.object({
        messageId: z.string(),
        eventId: z.string().min(1).max(128),
        trigger: z.enum(["retrieval_miss", "negative_feedback", "escalation"]),
        targetDocumentId: z.string().optional(),
      }),
      responses: {
        201: z.object({ itemId: z.string(), evidenceId: z.string() }),
        404: errorSchema,
      },
    },
    list: {
      method: "GET",
      path: "/tickets",
      query: listTicketsQuerySchema,
      responses: { 200: paginated(ticketSchema) },
      summary: "List the team's support tickets",
    },
    create: {
      method: "POST",
      path: "/tickets",
      body: createTicketBodySchema,
      responses: { 201: ticketWithMessagesSchema },
      summary: "Create a ticket via the authed API/MCP surface (source: api)",
    },
    get: {
      method: "GET",
      path: "/tickets/:ticketId",
      responses: { 200: ticketWithMessagesSchema, 404: errorSchema },
      summary: "Get a ticket with its full message thread",
    },
    reply: {
      method: "POST",
      path: "/tickets/:ticketId/messages",
      body: replyToTicketBodySchema,
      responses: {
        201: ticketWithMessagesSchema,
        400: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Reply to a ticket as an agent",
    },
    retryMessage: {
      method: "POST",
      path: "/tickets/:ticketId/messages/:messageId/retry",
      body: c.noBody(),
      responses: {
        200: ticketWithMessagesSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Send a reply that didn't reach the chat app again",
    },
    takeOver: {
      method: "POST",
      path: "/tickets/:ticketId/take-over",
      body: c.noBody(),
      responses: { 200: ticketWithMessagesSchema, 404: errorSchema },
      summary:
        "Take the conversation from the AI: it stops answering and the thread records who joined",
    },
    runToolCall: {
      method: "POST",
      path: "/tickets/:ticketId/tool-calls/:callId/run",
      body: runToolCallBodySchema,
      responses: {
        200: ticketWithMessagesSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary:
        "Run a lookup or approve an action the AI suggested. Only the team sees the result",
    },
    dismissToolCall: {
      method: "POST",
      path: "/tickets/:ticketId/tool-calls/:callId/dismiss",
      body: c.noBody(),
      responses: { 200: ticketWithMessagesSchema, 404: errorSchema },
      summary: "Decide against a lookup or action the AI suggested",
    },
    presignAttachment: {
      method: "POST",
      path: "/tickets/:ticketId/attachments/presign",
      body: c.noBody(),
      responses: {
        200: mediaUploadSignatureSchema,
        404: errorSchema,
      },
      summary:
        "Mint a MediaLit signature for an inbox attachment (not the media library)",
    },
    completeAttachment: {
      method: "POST",
      path: "/tickets/:ticketId/attachments",
      body: completeTicketAttachmentBodySchema,
      responses: {
        201: ticketAttachmentSchema,
        400: errorSchema,
        404: errorSchema,
      },
      summary:
        "Seal a MediaLit upload onto the ticket without registering it in the media library",
    },
    update: {
      method: "PATCH",
      path: "/tickets/:ticketId",
      body: updateTicketBodySchema,
      responses: { 200: ticketSchema, 404: errorSchema, 409: errorSchema },
      summary: "Update a ticket's status and/or assignee",
    },
  },
  { metadata: { tag: "Help Desk" } },
);

/** In-app support sessions (docs/embedded-support.md §6.2): minted by the
 * host app's server, never the browser. */
const supportSessionsContract = c.router(
  {
    create: {
      method: "POST",
      path: "/support-sessions",
      body: createSupportSessionBodySchema,
      responses: {
        201: supportSessionSchema,
        400: errorSchema,
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Start an in-app support session for a signed-in user",
      description:
        "Call from your server when a signed-in user asks for help, then pass `token` to `FrontLit.open({ token })` in the browser. Identity, account and context come from your server, so the browser can't fake them. Creates no ticket: the user's first message does, or continues their open chat. Accepts any team API key; a key with the `support:sessions` scope can call nothing else.",
    },
  },
  { metadata: { tag: "Support sessions" } },
);

/** Per-team RAG chatbot settings. Its LLM provider is configured separately
 * through the team's `/settings/ai` connection. */
const chatbotContract = c.router(
  {
    get: {
      method: "GET",
      path: "/chatbot",
      responses: { 200: chatbotSettingsSchema },
      summary: "Get the team's chatbot settings",
    },
    update: {
      method: "PATCH",
      path: "/chatbot",
      body: updateChatbotSettingsBodySchema,
      responses: { 200: chatbotSettingsSchema },
      summary: "Update the team's chatbot settings",
    },
  },
  { metadata: { tag: "Chatbot" } },
);

const channelsContract = c.router(
  {
    list: {
      method: "GET",
      path: "/channels",
      responses: { 200: channelsSchema, 403: errorSchema },
      summary: "List the support channels you can read, with their AI settings",
    },
    update: {
      method: "PATCH",
      path: "/channels/:connectionId",
      pathParams: z.object({ connectionId: z.string() }),
      body: updateChannelBodySchema,
      responses: {
        200: channelConnectionSchema,
        400: errorSchema,
        403: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary:
        "Update a channel's AI replies, the content it answers from and where it listens",
    },
    disconnect: {
      method: "DELETE",
      path: "/channels/:connectionId",
      pathParams: z.object({ connectionId: z.string() }),
      body: c.noBody(),
      responses: {
        204: c.noBody(),
        400: errorSchema,
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Disconnect a chat app. Its conversations stay in the inbox",
    },
    options: {
      method: "GET",
      path: "/channels/:connectionId/options",
      pathParams: z.object({ connectionId: z.string() }),
      responses: {
        200: channelOptionsSchema,
        400: errorSchema,
        403: errorSchema,
        404: errorSchema,
        502: errorSchema,
      },
      summary: "List the channels and roles of a connected chat app server",
    },
    tools: {
      method: "GET",
      path: "/channels/:connectionId/tools",
      pathParams: z.object({ connectionId: z.string() }),
      responses: { 200: channelToolsSchema, 403: errorSchema, 404: errorSchema },
      summary: "List the connected tools a channel's AI can use",
    },
    saveTool: {
      method: "PUT",
      path: "/channels/:connectionId/tools",
      pathParams: z.object({ connectionId: z.string() }),
      body: saveChannelToolBodySchema,
      responses: {
        200: channelToolSchema,
        400: errorSchema,
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Let a channel's AI use a tool, or change how it does",
    },
    removeTool: {
      method: "DELETE",
      path: "/channels/:connectionId/tools/:toolId",
      pathParams: z.object({ connectionId: z.string(), toolId: z.string() }),
      body: c.noBody(),
      responses: { 204: c.noBody(), 403: errorSchema, 404: errorSchema },
      summary: "Stop a channel's AI from using a tool",
    },
    testTool: {
      method: "POST",
      path: "/channels/:connectionId/tools/test",
      pathParams: z.object({ connectionId: z.string() }),
      body: testChannelToolBodySchema,
      responses: {
        200: channelToolTestSchema,
        400: errorSchema,
        403: errorSchema,
        404: errorSchema,
      },
      summary: "Run a tool once with sample details",
    },
    installDiscord: {
      method: "POST",
      path: "/channels/discord/install",
      body: c.noBody(),
      responses: { 200: z.object({ url: z.string() }), 404: errorSchema },
      summary: "Get the link that adds the bot to a Discord server",
    },
    connectDiscord: {
      method: "POST",
      path: "/channels/discord/connect",
      body: connectDiscordBodySchema,
      responses: {
        200: channelConnectionSchema,
        400: errorSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Finish connecting a Discord server after its owner approved the bot",
    },
  },
  { metadata: { tag: "Channels" } },
);

const mcpConnectionParams = z.object({ connectionId: z.string() });

const mcpConnectionsContract = c.router(
  {
    list: {
      method: "GET",
      path: "/mcp-connections",
      responses: { 200: z.object({ items: z.array(mcpConnectionSchema) }) },
      summary: "List the MCP servers the team connected, with their tools",
    },
    inspect: {
      method: "POST",
      path: "/mcp-connections/inspect",
      body: inspectMcpServerBodySchema,
      responses: { 200: mcpServerSignInSchema, 400: errorSchema },
      summary: "Find out how an MCP server wants to be signed in to",
    },
    create: {
      method: "POST",
      path: "/mcp-connections",
      body: createMcpConnectionBodySchema,
      responses: { 201: mcpConnectionSchema, 400: errorSchema },
      summary: "Connect an MCP server. With OAuth, `authorize` comes next",
    },
    update: {
      method: "PATCH",
      path: "/mcp-connections/:connectionId",
      pathParams: mcpConnectionParams,
      body: updateMcpConnectionBodySchema,
      responses: { 200: mcpConnectionSchema, 400: errorSchema, 404: errorSchema },
      summary: "Rename a connection, replace its API key or review changed tools",
    },
    remove: {
      method: "DELETE",
      path: "/mcp-connections/:connectionId",
      pathParams: mcpConnectionParams,
      body: c.noBody(),
      responses: { 204: c.noBody(), 404: errorSchema },
      summary: "Disconnect an MCP server and delete its credentials",
    },
    authorize: {
      method: "POST",
      path: "/mcp-connections/:connectionId/authorize",
      pathParams: mcpConnectionParams,
      body: c.noBody(),
      responses: {
        200: z.object({ url: z.string() }),
        400: errorSchema,
        404: errorSchema,
      },
      summary: "Get the page where a person signs in to the MCP server",
    },
    finishSignIn: {
      method: "POST",
      path: "/mcp-connections/oauth/finish",
      body: finishMcpSignInBodySchema,
      responses: { 200: mcpConnectionSchema, 400: errorSchema },
      summary: "Finish signing in to an MCP server",
    },
    refreshTools: {
      method: "POST",
      path: "/mcp-connections/:connectionId/refresh-tools",
      pathParams: mcpConnectionParams,
      body: c.noBody(),
      responses: { 200: mcpConnectionSchema, 400: errorSchema, 404: errorSchema },
      summary: "Fetch the server's tools again and pause those that changed",
    },
    automations: {
      method: "GET",
      path: "/mcp-connections/:connectionId/automations",
      pathParams: mcpConnectionParams,
      responses: {
        200: z.object({ items: z.array(mcpAutomationSchema) }),
        404: errorSchema,
      },
      summary: "List what runs a server's tools automatically",
    },
    saveAutomation: {
      method: "PUT",
      path: "/mcp-connections/:connectionId/automations",
      pathParams: mcpConnectionParams,
      body: saveMcpAutomationBodySchema,
      responses: { 200: mcpAutomationSchema, 400: errorSchema, 404: errorSchema },
      summary: "Run a tool every time an event happens, or change its inputs",
    },
    removeAutomation: {
      method: "DELETE",
      path: "/mcp-connections/:connectionId/automations/:automationId",
      pathParams: mcpConnectionParams.extend({ automationId: z.string() }),
      body: c.noBody(),
      responses: { 204: c.noBody(), 404: errorSchema },
      summary: "Stop running a tool for an event",
    },
    automationRuns: {
      method: "GET",
      path: "/mcp-connections/:connectionId/runs",
      pathParams: mcpConnectionParams,
      responses: {
        200: z.object({ items: z.array(mcpAutomationRunSchema) }),
        404: errorSchema,
      },
      summary: "List the latest automation runs, with what was sent and returned",
    },
    retryRun: {
      method: "POST",
      path: "/mcp-connections/:connectionId/runs/:runId/retry",
      pathParams: mcpConnectionParams.extend({ runId: z.string() }),
      body: c.noBody(),
      responses: { 204: c.noBody(), 404: errorSchema },
      summary: "Try an automation run again that didn't work",
    },
  },
  { metadata: { tag: "MCP connections" } },
);

const aiContract = c.router(
  {
    get: {
      method: "GET",
      path: "/settings/ai",
      responses: { 200: aiConfigSchema.nullable() },
      summary: "Get the team's AI provider configuration",
    },
    update: {
      method: "PUT",
      path: "/settings/ai",
      body: updateAiConfigBodySchema,
      responses: { 200: aiConfigSchema },
      summary: "Create or update the team's AI provider configuration",
    },
    remove: {
      method: "DELETE",
      path: "/settings/ai",
      body: c.noBody(),
      responses: { 204: c.noBody() },
      summary: "Remove the team's AI provider configuration",
    },
  },
  { metadata: { tag: "AI" } },
);

/** A team's default `<slug>.<PLATFORM_SITE_DOMAIN>` host plus an optional attached custom
 * domain (architecture.md §12.1). Team-scoped like `/chatbot` — not a
 * `/teams/:teamId` sub-resource, since it always operates on the caller's
 * current team. */
const domainsContract = c.router(
  {
    get: {
      method: "GET",
      path: "/domain",
      responses: { 200: domainSettingsSchema },
      summary: "Get the team's domain settings",
    },
    setSubdomain: {
      method: "PATCH",
      path: "/domain",
      body: setTeamSubdomainBodySchema,
      responses: { 200: domainSettingsSchema, 409: errorSchema },
      summary: "Change the team's default subdomain slug",
    },
    setRedirectSubdomain: {
      method: "PATCH",
      path: "/domain/subdomain-redirect",
      body: setRedirectSubdomainBodySchema,
      responses: { 200: domainSettingsSchema },
      summary: "Choose whether the FrontLit subdomain redirects to the custom domain",
      description:
        "Only applies while a custom host is verified. On (default) the subdomain 301-redirects to the canonical host; off keeps it serving the site with canonical tags pointing at the custom host.",
    },
    setSearchVisibility: {
      method: "PATCH",
      path: "/domain/search-visibility",
      body: setSearchVisibilityBodySchema,
      responses: { 200: domainSettingsSchema },
      summary:
        "Hide the website from search engines, and block or allow AI training crawlers",
      description:
        "`hideFromSearch`: while hidden every page serves `noindex`, robots.txt disallows all crawling and the sitemap is empty. New sites start hidden; verifying the first custom domain turns it off. `blockAiTraining` (on by default): robots.txt disallows AI training crawlers such as GPTBot, ClaudeBot and Google-Extended, while AI search crawlers such as OAI-SearchBot, Claude-SearchBot and PerplexityBot stay allowed. Omitted fields keep their value.",
    },
    attachCustomDomain: {
      method: "POST",
      path: "/domain/custom",
      body: attachCustomDomainBodySchema,
      responses: { 200: domainSettingsSchema, 409: errorSchema },
      summary: "Attach a custom domain (starts DNS verification)",
      description:
        "Attaching an apex (`example.com`) or `www.` host also attaches the other half of the pair. The typed host starts as primary.",
    },
    setPrimaryCustomDomain: {
      method: "PATCH",
      path: "/domain/custom/primary",
      body: setPrimaryCustomDomainBodySchema,
      responses: { 200: domainSettingsSchema, 404: errorSchema },
      summary: "Choose which custom host is canonical",
      description: "Every other host 301-redirects to the primary once it is verified.",
    },
    verifyCustomDomain: {
      method: "POST",
      path: "/domain/custom/verify",
      body: c.noBody(),
      responses: { 200: domainSettingsSchema, 404: errorSchema },
      summary: "Re-check DNS for the attached custom domain",
      description:
        "Looks up the shared ownership TXT record and each host's routing record. A host becomes verified when the TXT and its own routing record pass, so one half of a pair can verify before the other. Re-runnable.",
    },
    removeCustomDomain: {
      method: "DELETE",
      path: "/domain/custom",
      responses: { 200: domainSettingsSchema, 404: errorSchema },
      summary: "Remove the team's custom domain",
    },
    addRedirectDomain: {
      method: "POST",
      path: "/domain/redirect-domains",
      body: addRedirectDomainBodySchema,
      responses: { 200: domainSettingsSchema, 409: errorSchema },
      summary: "Add a redirect domain (starts DNS verification)",
      description:
        "A redirect domain serves nothing itself: once verified, every request 301-redirects to the website's canonical host. Use it to keep an old host's links working, e.g. `docs.example.com` with path prefix `/docs` sends `/cli` to `example.com/docs/cli`.",
    },
    updateRedirectDomain: {
      method: "PATCH",
      path: "/domain/redirect-domains/:hostname",
      pathParams: z.object({ hostname: z.string() }),
      body: updateRedirectDomainBodySchema,
      responses: { 200: domainSettingsSchema, 404: errorSchema },
      summary: "Change a redirect domain's path prefix or per-path rules",
      description:
        "Rules match the exact request path (ignoring a trailing slash) and win over the prefix, e.g. `/api/uploadMedia` -> `/docs/api/upload-media`. Sending `rules` replaces the whole list.",
    },
    verifyRedirectDomain: {
      method: "POST",
      path: "/domain/redirect-domains/:hostname/verify",
      pathParams: z.object({ hostname: z.string() }),
      body: c.noBody(),
      responses: { 200: domainSettingsSchema, 404: errorSchema },
      summary: "Re-check DNS for a redirect domain",
      description:
        "Looks up the host's own ownership TXT record and its routing record. The host starts redirecting once both pass. Re-runnable.",
    },
    removeRedirectDomain: {
      method: "DELETE",
      path: "/domain/redirect-domains/:hostname",
      pathParams: z.object({ hostname: z.string() }),
      responses: { 200: domainSettingsSchema, 404: errorSchema },
      summary: "Remove a redirect domain",
    },
  },
  { metadata: { tag: "Domains" } },
);

/** SendLit-backed default email delivery provider for this FrontLit team. */
const espSettingsContract = c.router(
  {
    get: {
      method: "GET",
      path: "/settings/esp",
      responses: {
        200: espConfigSchema.nullable(),
        409: errorSchema,
      },
      summary: "Get the team's default SendLit ESP configuration",
      description:
        "Returns null when no ESP is configured. Passwords and API keys are never returned.",
    },
    upsert: {
      method: "PUT",
      path: "/settings/esp",
      body: upsertEspConfigBodySchema,
      responses: {
        200: espConfigSchema,
        409: errorSchema,
      },
      summary: "Create or update the team's default SendLit ESP",
      description:
        "Credentials are forwarded directly to the team's SendLit workspace. Omit password to retain the existing secret.",
    },
    remove: {
      method: "DELETE",
      path: "/settings/esp",
      responses: {
        204: c.noBody(),
        409: errorSchema,
      },
      summary: "Remove the team's default SendLit ESP",
    },
    test: {
      method: "POST",
      path: "/settings/esp/test",
      body: testEspConfigBodySchema,
      responses: {
        200: testEspConfigResponseSchema,
        400: errorSchema,
        409: errorSchema,
        422: errorSchema,
        502: errorSchema,
      },
      summary: "Send a test email through the configured SendLit ESP",
    },
  },
  { metadata: { tag: "Settings" } },
);

/** Per-team site-wide branding + code injection (architecture.md §12.5). */
const settingsContract = c.router(
  {
    get: {
      method: "GET",
      path: "/settings",
      responses: { 200: teamSettingsSchema },
      summary: "Get the team's branding and code-injection settings",
    },
    update: {
      method: "PATCH",
      path: "/settings",
      body: updateTeamSettingsBodySchema,
      responses: {
        200: teamSettingsSchema,
        400: errorSchema,
        403: errorSchema,
      },
      summary: "Update the team's branding and code-injection settings",
      description:
        "Changing code injection (either field or its cookie categories) or the cookie banner (`cookieConsent`) requires the caller to hold the team owner role.",
    },
    listCookieConsents: {
      method: "GET",
      path: "/settings/cookie-consents",
      query: listCookieConsentsQuerySchema,
      responses: {
        200: paginated(cookieConsentRecordSchema),
        403: errorSchema,
      },
      summary: "Look up visitors' cookie banner decisions",
      description:
        "The site's consent log, newest first: each decision with the visitor's consent ID, accepted categories, banner language, anonymized IP address, browser and what the banner showed. Pass `consentId` (from the visitor's consent cookie) to find one visitor's decisions. Entries are kept 12 months. Owner only.",
    },
    esp: espSettingsContract,
  },
  { metadata: { tag: "Settings" } },
);

/** Read-through proxies over the team's provisioned SendLit team —
 * FrontLit stores no contact/segment/broadcast data of its own
 * (architecture.md §10). All fan out to `SENDLIT_API_URL` server-side. */
const contactsContract = c.router(
  {
    create: {
      method: "POST",
      path: "/contacts",
      body: createContactBodySchema,
      responses: { 201: contactSchema, 409: errorSchema },
      summary: "Create a SendLit contact",
    },
    list: {
      method: "GET",
      path: "/contacts",
      query: listContactsQuerySchema,
      responses: { 200: paginated(contactSchema), 409: errorSchema },
      summary: "List the team's SendLit contacts",
    },
    get: {
      method: "GET",
      path: "/contacts/:contactId",
      responses: {
        200: contactSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Get a SendLit contact",
    },
    update: {
      method: "PATCH",
      path: "/contacts/:contactId",
      body: updateContactBodySchema,
      responses: {
        200: contactSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Update a SendLit contact",
    },
    remove: {
      method: "DELETE",
      path: "/contacts/:contactId",
      responses: { 204: c.noBody(), 404: errorSchema, 409: errorSchema },
      summary: "Delete a SendLit contact (GDPR erasure)",
    },
    addTag: {
      method: "POST",
      path: "/contacts/:contactId/tags/:tag",
      body: c.noBody(),
      responses: {
        200: contactSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Tag a contact",
    },
    removeTag: {
      method: "DELETE",
      path: "/contacts/:contactId/tags/:tag",
      responses: {
        200: contactSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Untag a contact",
    },
  },
  { metadata: { tag: "Email" } },
);

const segmentsContract = c.router(
  {
    create: {
      method: "POST",
      path: "/email/segments",
      body: createSegmentBodySchema,
      responses: { 201: segmentSchema, 409: errorSchema },
      summary: "Create a saved segment",
    },
    list: {
      method: "GET",
      path: "/email/segments",
      responses: { 200: itemsList(segmentSchema), 409: errorSchema },
      summary: "List saved segments",
    },
    update: {
      method: "PATCH",
      path: "/email/segments/:segmentId",
      body: updateSegmentBodySchema,
      responses: {
        200: segmentSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Update a saved segment",
    },
    remove: {
      method: "DELETE",
      path: "/email/segments/:segmentId",
      responses: { 204: c.noBody(), 404: errorSchema, 409: errorSchema },
      summary: "Delete a saved segment",
    },
  },
  { metadata: { tag: "Email" } },
);

const emailContract = c.router(
  {
    getSettings: {
      method: "GET",
      path: "/email",
      responses: { 200: emailSettingsSchema },
      summary: "Get the team's SendLit compliance settings",
    },
    updateSettings: {
      method: "PATCH",
      path: "/email",
      body: updateEmailSettingsBodySchema,
      responses: { 200: emailSettingsSchema, 409: errorSchema },
      summary: "Update the team's SendLit compliance settings",
    },
    retryProvision: {
      method: "POST",
      path: "/email/provision",
      body: c.noBody(),
      responses: {
        200: retryEmailProvisionResponseSchema,
        409: errorSchema,
      },
      summary: "Retry SendLit team provisioning for this FrontLit team",
    },
    listTemplates: {
      method: "GET",
      path: "/email/templates",
      responses: {
        200: itemsList(emailTemplateSchema),
        409: errorSchema,
      },
      summary: "List the team's reusable email templates",
    },
    listSystemTemplates: {
      method: "GET",
      path: "/email/system-templates",
      responses: {
        200: itemsList(systemEmailTemplateSchema),
        409: errorSchema,
      },
      summary: "List SendLit's built-in marketing starter templates",
    },
    createTemplate: {
      method: "POST",
      path: "/email/templates",
      body: createEmailTemplateBodySchema,
      responses: {
        201: emailTemplateSchema,
        409: errorSchema,
      },
      summary: "Create a reusable email template",
    },
    updateTemplate: {
      method: "PATCH",
      path: "/email/templates/:templateId",
      body: updateEmailTemplateBodySchema,
      responses: {
        200: emailTemplateSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Update a reusable email template",
    },
    listBroadcasts: {
      method: "GET",
      path: "/email/broadcasts",
      responses: { 200: itemsList(broadcastSchema), 409: errorSchema },
      summary: "List broadcasts",
    },
    createBroadcast: {
      method: "POST",
      path: "/email/broadcasts",
      body: createBroadcastBodySchema,
      responses: { 201: broadcastSchema, 409: errorSchema },
      summary: "Create a broadcast (draft)",
    },
    updateBroadcast: {
      method: "PATCH",
      path: "/email/broadcasts/:broadcastId",
      body: updateBroadcastBodySchema,
      responses: {
        200: broadcastSchema,
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Update a broadcast (draft)",
    },
    sendBroadcast: {
      method: "POST",
      path: "/email/broadcasts/:broadcastId/send",
      body: c.noBody(),
      responses: {
        200: z.object({ status: z.string() }),
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Send a broadcast to its audience",
    },
    removeBroadcast: {
      method: "DELETE",
      path: "/email/broadcasts/:broadcastId",
      responses: {
        204: c.noBody(),
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Delete a broadcast on SendLit",
    },
    getBroadcastStats: {
      method: "GET",
      path: "/email/broadcasts/:broadcastId/stats",
      responses: {
        200: z.record(z.any()),
        404: errorSchema,
        409: errorSchema,
      },
      summary: "Get delivery/open/click stats for a broadcast",
    },
  },
  { metadata: { tag: "Email" } },
);

import { documentationGithubContract } from "./documentation-github-contract";
const contentContract = c.router({
  articles: articlesContract,
  documentation: documentationContract,
  productUpdates: productUpdatesContract,
  documentationSections: documentationSectionsContract,
  documentationGithub: documentationGithubContract,
});

// Spelled out so the declaration emit references each router instead of
// inlining the whole tree, which exceeds the compiler's limit (TS7056).
type ContractShape = {
  teams: typeof teamsContract;
  teamInvitations: typeof teamInvitationsContract;
  pushSubscriptions: typeof pushSubscriptionsContract;
  provisioning: typeof provisioningContract;
  pages: typeof pagesContract;
  themes: typeof themesContract;
  media: typeof mediaContract;
  content: typeof contentContract;
  contacts: typeof contactsContract;
  segments: typeof segmentsContract;
  email: typeof emailContract;
  chatbot: typeof chatbotContract;
  ai: typeof aiContract;
  channels: typeof channelsContract;
  mcpConnections: typeof mcpConnectionsContract;
  tickets: typeof ticketsContract;
  supportSessions: typeof supportSessionsContract;
  domains: typeof domainsContract;
  settings: typeof settingsContract;
  public: typeof publicContract;
};

export const contract: ContractShape = c.router({
  teams: teamsContract,
  teamInvitations: teamInvitationsContract,
  pushSubscriptions: pushSubscriptionsContract,
  provisioning: provisioningContract,
  pages: pagesContract,
  themes: themesContract,
  media: mediaContract,
  content: contentContract,
  contacts: contactsContract,
  segments: segmentsContract,
  email: emailContract,
  chatbot: chatbotContract,
  ai: aiContract,
  channels: channelsContract,
  mcpConnections: mcpConnectionsContract,
  tickets: ticketsContract,
  supportSessions: supportSessionsContract,
  domains: domainsContract,
  settings: settingsContract,
  public: publicContract,
});

export type Contract = typeof contract;
