import { initClient } from "@ts-rest/core";
import {
  contract,
  type Channel,
  type ChannelOptions,
  type ChannelStatus,
  type ContentScope,
  type CodeSnippet,
  type CodeSnippetInput,
  type CookieConsentRecord,
  type CookieConsentSettings,
  type ChannelTool,
  type ChannelTools,
  type ChannelToolTest,
  type CreateMcpConnectionBody,
  type McpAutomation,
  type McpAutomationRun,
  type McpAutomations,
  type McpConnection,
  type McpServerSignIn,
  type SaveChannelToolBody,
  type SaveMcpAutomationBody,
  type TestChannelToolBody,
  type TicketToolCall,
  type UpdateMcpConnectionBody,
  type UpdateCookieConsentSettings,
} from "@frontlit/api-contract";
import type { TextEditorContent } from "@frontlit/text-editor";
import type { WidgetInstance } from "@frontlit/page-builder/models";
import { ApiError } from "./api-client";
import { clientLoginPath } from "./login-url";
import {
  clearTeamIdCookie,
  isStaleTeamSelectionError,
  needsTeamSelection,
  teamHeaders,
  TEAM_ID_HEADER,
} from "./tokens";

function describeApiError(code: string): string {
  switch (code) {
    case "GITHUB_REFERENCE_UNAVAILABLE":
      return "The repository or publishing branch is unavailable. Check repository access and choose an existing branch. For an empty repository, use Review setup PR with its default branch; FrontLit handles initialization.";
    case "GITHUB_PROPOSAL_NOT_FOUND":
      return "This documentation proposal is unavailable.";
    case "GITHUB_CHECK_NOT_FOUND":
      return "This documentation check is unavailable.";
    case "insufficient_permission":
      return "You don't have permission for this in this workspace.";
    case "owner_required":
      return "Only the team owner can do that.";
    case "recent_authentication_required":
      return "Confirm your identity with a fresh email code to continue.";
    case "not_a_team_member":
      return "You are not a member of this team.";
    default:
      return code.replace(/_/g, " ");
  }
}

/**
 * Typed client generated from `@frontlit/api-contract` — the same contract
 * that validates requests/responses on the server and generates the OpenAPI
 * doc. Every exported function below is a thin wrapper: unwrap the body on
 * success, redirect on 401/needs-a-team, throw `ApiError` otherwise.
 */
const client = initClient(contract, {
  baseUrl: "/api/proxy",
  baseHeaders: { [TEAM_ID_HEADER]: () => teamHeaders()[TEAM_ID_HEADER] ?? "" },
});

// Broadcast so components with their own team-list fetch (e.g. the
// AppSidebar's team switcher) can refresh without a route change or full
// reload.
export const TEAMS_CHANGED_EVENT = "frontlit:teams-changed";
function notifyTeamsChanged() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(TEAMS_CHANGED_EVENT));
}

async function unwrap<T>(
  promise: Promise<{ status: number; body: unknown }>,
): Promise<T> {
  const result = await promise;

  if (result.status >= 200 && result.status < 300) {
    return result.body as T;
  }

  if (result.status === 401 && typeof window !== "undefined") {
    window.location.href = clientLoginPath(
      `${window.location.pathname}${window.location.search}`,
    );
    // Never resolves — the browser is navigating away.
    return new Promise<T>(() => {});
  }

  const errorBody = result.body as
    | {
        error?: string;
        error_description?: string;
        code?: string;
        diagnostics?: Array<{ message: string }>;
      }
    | undefined;
  if (typeof window !== "undefined") {
    if (
      needsTeamSelection(result.status, errorBody?.error) &&
      !window.location.pathname.startsWith("/teams")
    ) {
      if (isStaleTeamSelectionError(errorBody?.error)) {
        clearTeamIdCookie();
      }
      window.location.href = "/teams";
      return new Promise<T>(() => {});
    }
  }

  const code = errorBody?.code || errorBody?.error || `request_failed`;
  throw new ApiError(
    result.status,
    // The API names the permission it wanted, which means nothing to a person.
    (code === "insufficient_permission" && describeApiError(code)) ||
      errorBody?.error_description ||
      errorBody?.diagnostics?.[0]?.message ||
      // Coded errors carry a human message in `error`; plain errors use it as the code.
      (errorBody?.code && errorBody.error && errorBody.error !== errorBody.code
        ? errorBody.error
        : describeApiError(code)),
    code,
  );
}

export interface Paginated<T> {
  items: T[];
  total: number;
}

// ---- Teams ----------------------------------------------------------------

export interface Team {
  teamId: string;
  name: string;
  ownerAccountId?: string;
  externalId?: string | null;
  subdomain?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface TeamMembership extends Team {
  isOwner: boolean;
  effectivePermissions: TeamPermission[];
}

export interface ApiKey {
  id: string;
  keyPrefix: string;
  name?: string | null;
  /** `support:sessions` keys can only start in-app support chats. */
  scope?: "full" | "support:sessions";
  createdAt?: string | null;
}

export interface CreatedApiKey extends ApiKey {
  key: string;
}

export function listTeams() {
  return client.teams.list().then((result) => {
    if (result.status >= 200 && result.status < 300) {
      return result.body as { items: TeamMembership[] };
    }

    const errorBody = result.body as
      | {
          error?: string;
          teams?: Pick<Team, "teamId" | "name">[];
        }
      | undefined;
    if (result.status === 409 && errorBody?.teams) {
      return {
        items: errorBody.teams.map((team) => ({
          ...team,
          isOwner: false,
          effectivePermissions: [],
        })),
      };
    }

    return unwrap<{ items: TeamMembership[] }>(Promise.resolve(result));
  });
}

export async function createTeam(name: string) {
  const team = await unwrap<Team>(client.teams.create({ body: { name } }));
  notifyTeamsChanged();
  return team;
}

export async function renameTeam(teamId: string, name: string) {
  const team = await unwrap<Team>(
    client.teams.rename({ params: { teamId }, body: { name } }),
  );
  notifyTeamsChanged();
  return team;
}

export async function deleteTeam(teamId: string) {
  await unwrap<void>(client.teams.remove({ params: { teamId } }));
  notifyTeamsChanged();
}

export function listTeamKeys(teamId: string) {
  return unwrap<{ items: ApiKey[] }>(client.teams.listKeys({ params: { teamId } }));
}

export function createTeamKey(
  teamId: string,
  name: string,
  scope: "full" | "support:sessions" = "full",
) {
  return unwrap<CreatedApiKey>(
    client.teams.createKey({ params: { teamId }, body: { name, scope } }),
  );
}

export function deleteTeamKey(teamId: string, keyId: string) {
  return unwrap<void>(client.teams.removeKey({ params: { teamId, keyId } }));
}

export type TeamPermission = import("@frontlit/api-contract").TeamPermission;

export interface TeamMember {
  memberId: string;
  email: string;
  name: string | null;
  isOwner: boolean;
  permissions: TeamPermission[];
  effectivePermissions: TeamPermission[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AcceptedTeamMember extends TeamMember {
  teamId: string;
}

export interface TeamInvitation {
  invitationId: string;
  email: string;
  permissions: TeamPermission[];
  effectivePermissions: TeamPermission[];
  status: string;
  invitedByName: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvitationPreview {
  invitationId: string;
  teamName: string;
  inviterName: string | null;
  expiresAt: string;
  permissions: TeamPermission[];
  email: string;
}

export function listTeamMembers(
  teamId: string,
  query: { cursor?: string; limit?: number } = {},
) {
  return unwrap<{
    items: TeamMember[];
    nextCursor: string | null;
    viewer: TeamMember;
  }>(client.teams.listMembers({ params: { teamId }, query }));
}

export function updateTeamMember(
  teamId: string,
  memberId: string,
  body: { permissions: TeamPermission[]; version: number },
) {
  return unwrap<TeamMember>(
    client.teams.updateMember({ params: { teamId, memberId }, body }),
  );
}

export function removeTeamMember(teamId: string, memberId: string) {
  return unwrap<void>(client.teams.removeMember({ params: { teamId, memberId } }));
}

export function leaveTeam(teamId: string) {
  return unwrap<void>(client.teams.leave({ params: { teamId } } as any));
}

export function transferTeamOwnership(
  teamId: string,
  body: { memberId: string; revokeApiKeys?: boolean },
) {
  return unwrap<Team>(client.teams.transferOwnership({ params: { teamId }, body }));
}

export function listTeamInvitations(
  teamId: string,
  query: { cursor?: string; limit?: number } = {},
) {
  return unwrap<{ items: TeamInvitation[]; nextCursor: string | null }>(
    client.teams.listInvitations({ params: { teamId }, query }),
  );
}

export function createTeamInvitation(
  teamId: string,
  body: { email: string; permissions: TeamPermission[] },
) {
  return unwrap<TeamInvitation>(
    client.teams.createInvitation({ params: { teamId }, body }),
  );
}

export function resendTeamInvitation(teamId: string, invitationId: string) {
  return unwrap<TeamInvitation>(
    client.teams.resendInvitation({
      params: { teamId, invitationId },
    } as any),
  );
}

export function revokeTeamInvitation(teamId: string, invitationId: string) {
  return unwrap<void>(
    client.teams.revokeInvitation({ params: { teamId, invitationId } }),
  );
}

export function previewTeamInvitation(body: { invitationId: string; token: string }) {
  return unwrap<InvitationPreview>(client.teamInvitations.preview({ body }));
}

export function acceptTeamInvitation(body: { invitationId: string; token: string }) {
  return unwrap<AcceptedTeamMember>(client.teamInvitations.accept({ body }));
}

export function rejectTeamInvitation(body: { invitationId: string; token: string }) {
  return unwrap<void>(client.teamInvitations.reject({ body }));
}

// ---- Pages ------------------------------------------------------------

export type PageStatus = "draft" | "published" | "published_with_changes";

export interface Page {
  pageId: string;
  /** Increments on every draft write; send back as `expectedDraftVersion`. */
  draftVersion: number;
  name: string;
  slug: string;
  deletable: boolean;
  /** The page's own content vs what's live. */
  status: PageStatus;
  /** The site's shared header/footer have unpublished edits; publishing any
   * page takes them live. */
  sharedWidgetsHaveChanges: boolean;
  publishedAt?: string | null;
  // Published fields — what the public site renders.
  layout: WidgetInstance[];
  title?: string | null;
  description?: string | null;
  socialImage?: Record<string, unknown> | null;
  robotsAllowed?: boolean | null;
  // Draft fields — what the builder/editor reads and writes.
  draftLayout: WidgetInstance[];
  draftTitle?: string | null;
  draftDescription?: string | null;
  draftSocialImage?: Record<string, unknown> | null;
  draftRobotsAllowed?: boolean | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** A translation's language; null on default-language pages (pages i18n
   * PRD P2). A translation shares its source's name and URL. */
  locale?: string | null;
  /** A translation's source page. */
  translationOf?: string | null;
  /** The source's live content changed since this was last published. */
  outdated?: boolean;
  /** This translation's language has its own header or footer draft. */
  hasLocalizedSharedWidgets?: boolean;
  /** The source page's translations in the site's languages. */
  translations?: PageTranslationState[];
  /** Set while pages sync from GitHub: where this page's file lives. */
  git?: {
    path: string;
    editUrl: string;
    repositoryUrl: string;
    branch: string;
    liveSha: string | null;
    pullRequest: {
      number: number;
      url: string;
      status: "open" | "merged" | "closed";
    } | null;
  } | null;
}

export interface PageTranslationState {
  locale: string;
  pageId: string;
  status: PageStatus;
  outdated: boolean;
}

export function listPages(
  params: { q?: string; offset?: number; itemsPerPage?: number } = {},
) {
  return unwrap<Paginated<Page>>(client.pages.list({ query: params }));
}

export function createPage(
  input: { name: string } | { translationOf: string; locale: string },
) {
  return unwrap<Page>(client.pages.create({ body: input }));
}

export function getPage(pageId: string) {
  return unwrap<Page>(client.pages.get({ params: { pageId } }));
}

export function updatePage(
  pageId: string,
  patch: Partial<{
    name: string;
    slug: string;
    layout: WidgetInstance[];
    title: string;
    description: string;
    socialImage: Record<string, unknown>;
    robotsAllowed: boolean;
    markCurrent: true;
    resetSharedWidgets: true;
  }>,
  expectedDraftVersion: number,
) {
  return unwrap<Page>(
    client.pages.update({
      params: { pageId },
      body: { ...patch, expectedDraftVersion },
    }),
  );
}

export function deletePage(pageId: string) {
  return unwrap<void>(client.pages.remove({ params: { pageId } }));
}

export function publishPage(pageId: string) {
  return unwrap<Page>(client.pages.publish({ params: { pageId } }));
}

export function createPagePullRequest(pageId: string) {
  return unwrap<{ number: number; url: string }>(
    client.pages.createPullRequest({ params: { pageId } }),
  );
}

export function discardPageDraft(pageId: string) {
  return unwrap<Page>(client.pages.discardDraft({ params: { pageId } }));
}

export type SiteRelease = import("@ts-rest/core").ClientInferResponseBody<
  typeof contract.pages.activateRelease,
  200
>;

export function listSiteReleases() {
  return unwrap<{ items: SiteRelease[] }>(client.pages.listReleases());
}

export function activateSiteRelease(releaseId: string) {
  return unwrap<SiteRelease>(client.pages.activateRelease({ params: { releaseId } }));
}

// ---- Themes -----------------------------------------------------------

export interface Theme {
  themeId: string;
  name: string;
  style: Record<string, unknown>;
  createdAt: string | null;
  updatedAt: string | null;
}

export function listThemes() {
  return unwrap<{ items: Theme[] }>(client.themes.list());
}

export function createTheme(input: { name: string; style: Record<string, unknown> }) {
  return unwrap<Theme>(client.themes.create({ body: input }));
}

export function getTheme(themeId: string) {
  return unwrap<Theme>(client.themes.get({ params: { themeId } }));
}

export function updateTheme(
  themeId: string,
  patch: Partial<{ name: string; style: Record<string, unknown> }>,
) {
  return unwrap<Theme>(client.themes.update({ params: { themeId }, body: patch }));
}

export function deleteTheme(themeId: string) {
  return unwrap<void>(client.themes.remove({ params: { themeId } }));
}

// ---- Media -----------------------------------------------------------

export interface Media {
  mediaId: string;
  mediaLitId: string;
  url: string;
  thumbnailUrl?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  size?: number | null;
  alt?: string | null;
  caption?: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  referenceCount?: number;
}

export function listMedia(params: { offset?: number; itemsPerPage?: number } = {}) {
  return unwrap<Paginated<Media>>(client.media.list({ query: params }));
}

export interface UnsplashPhoto {
  id: string;
  alt?: string;
  thumbUrl: string;
  url: string;
  photographer?: string;
}

export function searchUnsplash(q?: string) {
  return unwrap<{ configured: boolean; items: UnsplashPhoto[] }>(
    client.media.searchUnsplash({ query: { q } }),
  );
}

export function registerMedia(input: {
  mediaLitId: string;
  alt?: string;
  caption?: string;
}) {
  return unwrap<Media>(client.media.create({ body: input }));
}

export function updateMedia(
  mediaId: string,
  patch: Partial<{ alt: string; caption: string }>,
) {
  return unwrap<Media>(client.media.update({ params: { mediaId }, body: patch }));
}

export function deleteMedia(mediaId: string) {
  return unwrap<void>(client.media.remove({ params: { mediaId } }));
}

// ---- Content: articles --------------------------------------------------

export type DocumentStatus = "draft" | "published" | "published_with_changes";

export interface ArticleMeta {
  tags: string[];
  indexable?: boolean;
}

export interface Article {
  documentId: string;
  /** Increments on every draft write; send back as `expectedDraftVersion`. */
  draftVersion: number;
  slug: string;
  status: DocumentStatus;
  index?: DocumentationIndex | null;
  publishedAt?: string | null;
  title?: string | null;
  content?: TextEditorContent | null;
  excerpt?: string | null;
  featuredImage?: Record<string, unknown> | null;
  meta: ArticleMeta;
  draftTitle: string;
  draftContent: TextEditorContent;
  draftExcerpt?: string | null;
  draftFeaturedImage?: Record<string, unknown> | null;
  draftMeta: ArticleMeta;
  createdAt: string | null;
  updatedAt: string | null;
  /** False when publishing would be refused; `diagnostics` says why. */
  publishable?: boolean;
  diagnostics?: { code: string; message: string }[];
}

export function listArticles(
  params: { q?: string; offset?: number; itemsPerPage?: number } = {},
) {
  return unwrap<Paginated<Article>>(client.content.articles.list({ query: params }));
}

export function createArticle(input: { title: string; meta?: Partial<ArticleMeta> }) {
  return unwrap<Article>(client.content.articles.create({ body: input }));
}

export function getArticle(documentId: string) {
  return unwrap<Article>(client.content.articles.get({ params: { documentId } }));
}

export function updateArticle(
  documentId: string,
  patch: Partial<{
    slug: string;
    title: string;
    content: TextEditorContent;
    excerpt: string;
    featuredImage: Record<string, unknown> | null;
    meta: Partial<ArticleMeta>;
  }>,
  expectedDraftVersion: number,
) {
  return unwrap<Article>(
    client.content.articles.update({
      params: { documentId },
      body: { ...patch, expectedDraftVersion },
    }),
  );
}

export function publishArticle(documentId: string) {
  return unwrap<Article>(client.content.articles.publish({ params: { documentId } }));
}

export function discardArticleDraft(documentId: string) {
  return unwrap<Article>(
    client.content.articles.discardDraft({ params: { documentId } }),
  );
}

export function deleteArticle(documentId: string) {
  return unwrap<void>(client.content.articles.remove({ params: { documentId } }));
}

// ---- Content: documentation --------------------------------------------

export interface DocumentationMeta {
  sectionId?: string | null;
  order: number;
  indexable?: boolean;
  frontmatter?: Record<string, unknown>;
  /** Translations only: true when the translation has its own slug. */
  ownSlug?: boolean;
}

/** One language of a source page, as listed on the source (docs i18n). */
export interface DocumentationTranslationState {
  documentId: string;
  status: DocumentStatus;
  outdated: boolean;
}

export type DocumentationIndexState = "pending" | "indexed" | "failed" | "excluded";

export interface DocumentationIndex {
  state: DocumentationIndexState;
  lastError?: string | null;
}

export interface DocumentationPage {
  draftVersion: number;
  draftGitSource?: import("@ts-rest/core").ClientInferResponseBody<
    typeof contract.content.documentation.get,
    200
  >["draftGitSource"];
  source?: "editor" | "git";
  draftSlug: string | null;
  publishable?: boolean;
  diagnostics?: Array<{ code: string; message: string; blocksPublish: boolean }>;
  documentId: string;
  slug: string;
  status: DocumentStatus;
  index?: DocumentationIndex | null;
  publishedAt?: string | null;
  title?: string | null;
  content?: TextEditorContent | null;
  excerpt?: string | null;
  featuredImage?: Record<string, unknown> | null;
  meta: DocumentationMeta;
  draftTitle: string;
  draftContent: TextEditorContent;
  draftExcerpt?: string | null;
  draftFeaturedImage?: Record<string, unknown> | null;
  draftMeta: DocumentationMeta;
  /** Set on translations; null on default-language pages. */
  locale?: string | null;
  translationOf?: string | null;
  translatedFromRevisionId?: string | null;
  /** Translations: the source has been republished since. */
  outdated?: boolean;
  /** Source pages: their translations by locale. */
  translations?: Record<string, DocumentationTranslationState>;
  createdAt: string | null;
  updatedAt: string | null;
}

export function listDocumentationPages(
  params: { q?: string; offset?: number; itemsPerPage?: number; locale?: string } = {},
) {
  return unwrap<Paginated<DocumentationPage>>(
    client.content.documentation.list({ query: params }),
  );
}

/**
 * Load complete administrative selections rather than silently stopping at 500.
 * Includes translations; callers split them by `translationOf`.
 */
export async function listAllDocumentationPages() {
  const items: DocumentationPage[] = [];
  let total = 0;
  let pageNumber = 1;
  do {
    const page = await listDocumentationPages({
      offset: pageNumber,
      itemsPerPage: 500,
      locale: "all",
    });
    total = page.total;
    if (!page.items.length && items.length < total)
      throw new Error("Documentation changed while loading. Refresh and try again.");
    items.push(...page.items);
    pageNumber += 1;
  } while (items.length < total);
  if (new Set(items.map((item) => item.documentId)).size !== items.length)
    throw new Error("Documentation changed while loading. Refresh and try again.");
  return items;
}

export function createDocumentationPage(input: {
  title: string;
  gitSourcePath?: string;
  meta?: Partial<DocumentationMeta>;
  translationOf?: string;
  locale?: string;
  markdown?: string;
}) {
  return unwrap<DocumentationPage>(
    client.content.documentation.create({ body: input }),
  );
}

export function getDocumentationPage(documentId: string) {
  return unwrap<DocumentationPage>(
    client.content.documentation.get({ params: { documentId } }),
  );
}

export function updateDocumentationPage(
  documentId: string,
  patch: Partial<{
    slug: string;
    gitSourcePath: string;
    title: string;
    content: TextEditorContent;
    excerpt: string | null;
    featuredImage: Record<string, unknown> | null;
    meta: Partial<DocumentationMeta>;
    markCurrent: boolean;
  }>,
  expectedDraftVersion: number,
) {
  return unwrap<DocumentationPage>(
    client.content.documentation.update({
      params: { documentId },
      body: { ...patch, expectedDraftVersion },
    }),
  );
}

export async function publishDocumentationPage(
  documentId: string,
  expectedDraftVersion: number,
) {
  const settings = await getDocumentationSettings();
  return unwrap<DocumentationPage>(
    client.content.documentation.publish({
      params: { documentId },
      body: {
        expectedDraftVersion,
        expectedDocsDraftVersion: settings.draftVersion,
        expectedPublicationId: settings.activePublicationId,
      },
    }),
  );
}

export function discardDocumentationPageDraft(
  documentId: string,
  expectedDraftVersion: number,
) {
  return unwrap<DocumentationPage>(
    client.content.documentation.discardDraft({
      params: { documentId },
      body: { expectedDraftVersion },
    }),
  );
}

export function deleteDocumentationPage(
  documentId: string,
  expectedDraftVersion: number,
) {
  return unwrap<void>(
    client.content.documentation.remove({
      params: { documentId },
      query: { expectedDraftVersion },
    }),
  );
}

export interface DocumentationSection {
  sectionId: string;
  name: string;
  slug: string;
  order: number;
  /** Section name per extra language; blank falls back to `name`. */
  labels?: Record<string, string>;
  createdAt: string | null;
  updatedAt: string | null;
}

export function listDocumentationSections() {
  return unwrap<{ items: DocumentationSection[] }>(
    client.content.documentationSections.list(),
  );
}

export function getDocumentationSettings() {
  return unwrap<{
    draftVersion: number;
    activePublicationId: string | null;
    navigationPending?: boolean;
    publishedNavigation?: {
      sectionId: string;
      name: string;
      slug: string;
      order: number;
    }[];
    requestedGeneration: number;
    policyEpoch: number;
    purgeGeneration: number;
    source: "editor" | "git";
    indexing: { enabled: boolean };
    defaultLocale: string;
    locales: string[];
  }>(client.content.documentationSections.getSettings());
}

export function createDocumentationSection(
  input: { name: string; order?: number; labels?: Record<string, string> },
  expectedDocsDraftVersion: number,
) {
  return unwrap<DocumentationSection>(
    client.content.documentationSections.create({
      body: { ...input, expectedDocsDraftVersion },
    }),
  );
}

export function updateDocumentationSection(
  sectionId: string,
  patch: Partial<{ name: string; order: number; labels: Record<string, string> }>,
  expectedDocsDraftVersion: number,
) {
  return unwrap<DocumentationSection>(
    client.content.documentationSections.update({
      params: { sectionId },
      body: { ...patch, expectedDocsDraftVersion },
    }),
  );
}

export function deleteDocumentationSection(
  sectionId: string,
  expectedDocsDraftVersion: number,
) {
  return unwrap<void>(
    client.content.documentationSections.remove({
      params: { sectionId },
      query: { expectedDocsDraftVersion },
    }),
  );
}

export interface DocumentationSearchResult {
  documentId: string;
  slug: string;
  title: string | null;
  heading: string | null;
  anchor: string | null;
  content: string;
  similarity: number;
  kind?: "blog" | "doc" | "changelog" | "page" | "api-operation";
}

export function searchDocumentation(q: string, k?: number) {
  return unwrap<{ items: DocumentationSearchResult[] }>(
    client.content.documentationSections.search({ query: { q, k } }),
  );
}

// ---- Content: product updates -------------------------------------------

export interface ProductUpdateMeta {
  /** `YYYY-MM-DD`; the changelog falls back to the publish date. */
  releaseDate?: string;
  indexable?: boolean;
}

export interface ProductUpdate {
  documentId: string;
  /** Increments on every draft write; send back as `expectedDraftVersion`. */
  draftVersion: number;
  slug: string;
  status: DocumentStatus;
  index?: DocumentationIndex | null;
  publishedAt?: string | null;
  title?: string | null;
  content?: TextEditorContent | null;
  excerpt?: string | null;
  featuredImage?: Record<string, unknown> | null;
  meta: ProductUpdateMeta;
  draftTitle: string;
  draftContent: TextEditorContent;
  draftExcerpt?: string | null;
  draftFeaturedImage?: Record<string, unknown> | null;
  draftMeta: ProductUpdateMeta;
  createdAt: string | null;
  updatedAt: string | null;
  /** False when publishing would be refused; `diagnostics` says why. */
  publishable?: boolean;
  diagnostics?: { code: string; message: string }[];
}

export function listProductUpdates(params: { q?: string } = {}) {
  return unwrap<Paginated<ProductUpdate>>(
    client.content.productUpdates.list({ query: params }),
  );
}

export function createProductUpdate(input: {
  title: string;
  meta?: Partial<ProductUpdateMeta>;
}) {
  return unwrap<ProductUpdate>(client.content.productUpdates.create({ body: input }));
}

export function getProductUpdate(documentId: string) {
  return unwrap<ProductUpdate>(
    client.content.productUpdates.get({ params: { documentId } }),
  );
}

export function updateProductUpdate(
  documentId: string,
  patch: Partial<{
    slug: string;
    title: string;
    content: TextEditorContent;
    excerpt: string;
    featuredImage: Record<string, unknown> | null;
    meta: Partial<ProductUpdateMeta>;
  }>,
  expectedDraftVersion: number,
) {
  return unwrap<ProductUpdate>(
    client.content.productUpdates.update({
      params: { documentId },
      body: { ...patch, expectedDraftVersion },
    }),
  );
}

export function publishProductUpdate(documentId: string) {
  return unwrap<ProductUpdate>(
    client.content.productUpdates.publish({ params: { documentId } }),
  );
}

export function discardProductUpdateDraft(documentId: string) {
  return unwrap<ProductUpdate>(
    client.content.productUpdates.discardDraft({ params: { documentId } }),
  );
}

export function deleteProductUpdate(documentId: string) {
  return unwrap<void>(client.content.productUpdates.remove({ params: { documentId } }));
}

// ---- Email (SendLit, read-through) ------------------------------------

export interface Contact {
  contactId: string;
  email: string;
  name?: string | null;
  tags: string[];
  subscribed: boolean;
  createdAt?: string;
}

export function createContact(input: {
  email: string;
  name?: string;
  tags?: string[];
}) {
  return unwrap<Contact>(client.contacts.create({ body: input }));
}

export function listContacts(
  params: {
    email?: string;
    tag?: string;
    subscribed?: boolean;
    q?: string;
    segmentId?: string;
    filter?: string;
    offset?: number;
    itemsPerPage?: number;
  } = {},
) {
  return unwrap<Paginated<Contact>>(client.contacts.list({ query: params }));
}

export function getContact(contactId: string) {
  return unwrap<Contact>(client.contacts.get({ params: { contactId } }));
}

export function updateContact(
  contactId: string,
  patch: { name?: string; subscribed?: boolean },
) {
  return unwrap<Contact>(
    client.contacts.update({ params: { contactId }, body: patch }),
  );
}

export function deleteContact(contactId: string) {
  return unwrap<void>(client.contacts.remove({ params: { contactId } }));
}

export function addContactTag(contactId: string, tag: string) {
  return unwrap<Contact>(client.contacts.addTag({ params: { contactId, tag } }));
}

export function removeContactTag(contactId: string, tag: string) {
  return unwrap<Contact>(client.contacts.removeTag({ params: { contactId, tag } }));
}

export interface ContactFilterCondition {
  name: string;
  condition: string;
  value?: string;
  key?: string;
  valueLabel?: string;
}

export interface ContactFilter {
  aggregator: "and" | "or";
  filters: ContactFilterCondition[];
}

export interface Segment {
  segmentId: string;
  name: string;
  filter: ContactFilter;
}

export function listSegments() {
  return unwrap<{ items: Segment[] }>(client.segments.list());
}

export function createSegment(input: { name: string; filter: ContactFilter }) {
  return unwrap<Segment>(client.segments.create({ body: input }));
}

export function deleteSegment(segmentId: string) {
  return unwrap<void>(client.segments.remove({ params: { segmentId } }));
}

export interface EmailSettings {
  connected: boolean;
  mailingAddress?: string | null;
  updatedAt?: string | null;
}

export function getEmailSettings() {
  return unwrap<EmailSettings>(client.email.getSettings());
}

export function updateEmailSettings(patch: { mailingAddress?: string }) {
  return unwrap<EmailSettings>(client.email.updateSettings({ body: patch }));
}

export function retryEmailProvision() {
  return unwrap<EmailSettings & { error?: string }>(client.email.retryProvision());
}

export type EspProvider =
  | "smtp"
  | "sendgrid"
  | "mailgun"
  | "postmark"
  | "ses"
  | "resend"
  | "custom";

export interface EspConfig {
  espId: string;
  name: string;
  isDefault: boolean;
  provider: EspProvider;
  host: string;
  port: number;
  secure: boolean;
  username?: string | null;
  hasPassword: boolean;
  fromName?: string | null;
  fromEmail?: string | null;
  lastTestedAt?: string | null;
  lastTestStatus?: "success" | "failed" | null;
  lastTestError?: string | null;
  updatedAt?: string | null;
}

export interface EspConnectionInput {
  provider: EspProvider;
  host: string;
  port: number;
  secure: boolean;
  username?: string;
  /** Omit to retain the secret already stored by SendLit. */
  password?: string;
  fromName?: string;
  fromEmail?: string;
}

export function getEspConfig() {
  return unwrap<EspConfig | null>(client.settings.esp.get());
}

export function updateEspConfig(input: EspConnectionInput) {
  return unwrap<EspConfig>(client.settings.esp.upsert({ body: input }));
}

export function deleteEspConfig() {
  return unwrap<void>(client.settings.esp.remove());
}

export function testEspConfig(to: string) {
  return unwrap<{ success: boolean; error?: string }>(
    client.settings.esp.test({ body: { to } }),
  );
}

export interface Broadcast {
  broadcastId: string;
  name: string;
  status: string;
  subject?: string | null;
  /** SendLit's structured email document, edited with @sendlit/email-blocks. */
  body?: Record<string, unknown> | null;
  filter?: ContactFilter | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface EmailTemplate {
  templateId: string;
  title: string;
  body: Record<string, unknown>;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface SystemEmailTemplate {
  templateId: string;
  title: string;
  description?: string;
  body: Record<string, unknown>;
}

export function listEmailTemplates() {
  return unwrap<{ items: EmailTemplate[] }>(client.email.listTemplates());
}

export function listSystemEmailTemplates() {
  return unwrap<{ items: SystemEmailTemplate[] }>(client.email.listSystemTemplates());
}

export function createEmailTemplate(input: {
  title: string;
  body: Record<string, unknown>;
}) {
  return unwrap<EmailTemplate>(client.email.createTemplate({ body: input }));
}

export function updateEmailTemplate(
  templateId: string,
  patch: Partial<{ title: string; body: Record<string, unknown> }>,
) {
  return unwrap<EmailTemplate>(
    client.email.updateTemplate({
      params: { templateId },
      body: patch,
    }),
  );
}

export function listBroadcasts() {
  return unwrap<{ items: Broadcast[] }>(client.email.listBroadcasts());
}

export function createBroadcast(input: {
  name: string;
  subject?: string;
  body?: Record<string, unknown>;
  templateId?: string;
  filter?: ContactFilter;
}) {
  return unwrap<Broadcast>(client.email.createBroadcast({ body: input }));
}

export function updateBroadcast(
  broadcastId: string,
  patch: Partial<{
    name: string;
    subject: string;
    body: Record<string, unknown>;
    filter: ContactFilter | null;
  }>,
) {
  return unwrap<Broadcast>(
    client.email.updateBroadcast({
      params: { broadcastId },
      body: patch,
    }),
  );
}

export function sendBroadcast(broadcastId: string) {
  return unwrap<{ status: string }>(
    client.email.sendBroadcast({ params: { broadcastId } }),
  );
}

export function deleteBroadcast(broadcastId: string) {
  return unwrap<void>(client.email.removeBroadcast({ params: { broadcastId } }));
}

// ---- AI -------------------------------------------------------------------

export type AiProvider =
  | "openai"
  | "azure"
  | "anthropic"
  | "openrouter"
  | "bedrock"
  | "opencode";
export type EmbeddingProvider = "openai" | "azure";
export interface AiModelSettings {
  chatbot: string | null;
  grammar: string | null;
  builder: string | null;
}

export interface EmbeddingConfig {
  provider: EmbeddingProvider;
  deployment: string | null;
  endpoint: string | null;
  hasApiKey: boolean;
}

export interface AiIndexContent {
  articles: boolean;
  changelog: boolean;
}

export interface AiConfig {
  provider: AiProvider;
  models: AiModelSettings;
  region: string | null;
  endpoint: string | null;
  hasApiKey: boolean;
  embedding: EmbeddingConfig | null;
  indexContent: AiIndexContent;
  createdAt: string | null;
  updatedAt: string | null;
}

export function getAiConfig() {
  return unwrap<AiConfig | null>(client.ai.get());
}

export function updateAiConfig(input: {
  provider: AiProvider;
  models?: Partial<AiModelSettings>;
  region?: string;
  endpoint?: string;
  /** Omit to retain the team's currently stored credential. */
  apiKey?: string;
  embedding?: {
    provider: EmbeddingProvider;
    apiKey?: string;
    deployment?: string;
    endpoint?: string;
  };
  indexContent?: Partial<AiIndexContent>;
}) {
  return unwrap<AiConfig>(client.ai.update({ body: input }));
}

export function deleteAiConfig() {
  return unwrap<void>(client.ai.remove());
}

// ---- Support channels -------------------------------------------------------

export interface ChannelConnection {
  connectionId: string;
  channel: Channel;
  status: ChannelStatus;
  /** The connected server's name. Null for Web and Email. */
  name: string | null;
  /** The chat app channels the bot listens in. */
  listensIn: { id: string; name: string }[];
  /** The chat app roles whose members are teammates. */
  staffRoleIds: string[];
  autoReply: boolean;
  escalateOnVisitorRequest: boolean;
  escalateWhenUnsure: boolean;
  escalateTopics: string[];
  escalateAfterBotTurns: number | null;
  /** The published content AI answers from; null means everything. */
  contentScope: ContentScope | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface Channels {
  aiConfigured: boolean;
  items: ChannelConnection[];
  /** Chat apps that can be connected on this server. */
  connectable: Channel[];
  docSections: { sectionId: string; name: string }[];
}

export type ChannelPatch = Partial<
  Pick<
    ChannelConnection,
    | "autoReply"
    | "escalateOnVisitorRequest"
    | "escalateWhenUnsure"
    | "escalateTopics"
    | "escalateAfterBotTurns"
    | "contentScope"
    | "staffRoleIds"
  > & { status: "active" | "paused"; listensInIds: string[] }
>;

export function listChannels() {
  return unwrap<Channels>(client.channels.list());
}

export function updateChannel(connectionId: string, patch: ChannelPatch) {
  return unwrap<ChannelConnection>(
    client.channels.update({ params: { connectionId }, body: patch }),
  );
}

export function disconnectChannel(connectionId: string) {
  return unwrap<void>(client.channels.disconnect({ params: { connectionId } }));
}

export function getChannelOptions(connectionId: string) {
  return unwrap<ChannelOptions>(client.channels.options({ params: { connectionId } }));
}

/** The Discord page that adds the bot to a server. */
export function installDiscord() {
  return unwrap<{ url: string }>(client.channels.installDiscord());
}

export function connectDiscord(body: { code: string; state: string }) {
  return unwrap<ChannelConnection>(client.channels.connectDiscord({ body }));
}

// ---- MCP servers ------------------------------------------------------------

export function listChannelTools(connectionId: string) {
  return unwrap<ChannelTools>(client.channels.tools({ params: { connectionId } }));
}

export function saveChannelTool(connectionId: string, body: SaveChannelToolBody) {
  return unwrap<ChannelTool>(
    client.channels.saveTool({ params: { connectionId }, body }),
  );
}

export function removeChannelTool(connectionId: string, toolId: string) {
  return unwrap<void>(client.channels.removeTool({ params: { connectionId, toolId } }));
}

export function testChannelTool(connectionId: string, body: TestChannelToolBody) {
  return unwrap<ChannelToolTest>(
    client.channels.testTool({ params: { connectionId }, body }),
  );
}

export function listMcpConnections() {
  return unwrap<{ items: McpConnection[] }>(client.mcpConnections.list());
}

/** How a server wants to be signed in to. */
export function inspectMcpServer(url: string) {
  return unwrap<McpServerSignIn>(client.mcpConnections.inspect({ body: { url } }));
}

export function createMcpConnection(body: CreateMcpConnectionBody) {
  return unwrap<McpConnection>(client.mcpConnections.create({ body }));
}

export function updateMcpConnection(
  connectionId: string,
  body: UpdateMcpConnectionBody,
) {
  return unwrap<McpConnection>(
    client.mcpConnections.update({ params: { connectionId }, body }),
  );
}

export function removeMcpConnection(connectionId: string) {
  return unwrap<void>(client.mcpConnections.remove({ params: { connectionId } }));
}

/** The server's page where a person signs in. */
export function authorizeMcpConnection(connectionId: string) {
  return unwrap<{ url: string }>(
    client.mcpConnections.authorize({ params: { connectionId } }),
  );
}

export function finishMcpSignIn(body: { code: string; state: string; iss?: string }) {
  return unwrap<McpConnection>(client.mcpConnections.finishSignIn({ body }));
}

export function refreshMcpTools(connectionId: string) {
  return unwrap<McpConnection>(
    client.mcpConnections.refreshTools({ params: { connectionId } }),
  );
}

export function listMcpAutomations(connectionId: string) {
  return unwrap<McpAutomations>(
    client.mcpConnections.automations({ params: { connectionId } }),
  );
}

export function saveMcpAutomation(connectionId: string, body: SaveMcpAutomationBody) {
  return unwrap<McpAutomation>(
    client.mcpConnections.saveAutomation({ params: { connectionId }, body }),
  );
}

export function removeMcpAutomation(connectionId: string, automationId: string) {
  return unwrap<void>(
    client.mcpConnections.removeAutomation({ params: { connectionId, automationId } }),
  );
}

export function listMcpAutomationRuns(connectionId: string) {
  return unwrap<{ items: McpAutomationRun[] }>(
    client.mcpConnections.automationRuns({ params: { connectionId } }),
  );
}

export function retryMcpAutomationRun(connectionId: string, runId: string) {
  return unwrap<void>(
    client.mcpConnections.retryRun({ params: { connectionId, runId } }),
  );
}

// ---- Chatbot --------------------------------------------------------------

export type ChatbotWidgetVariant = "bubble" | "text_input";
export type ChatbotWidgetStyle = {
  bubbleShape: "circle" | "rounded" | "square";
  bubbleIcon: "chat" | "message" | "sparkles" | "bot" | "help";
  bubbleSize: "sm" | "md" | "lg";
  inputRadius: "none" | "sm" | "md" | "lg" | "full";
  inputPlaceholder: string | null;
  inputWidth: "sm" | "md" | "lg";
};

export interface ChatbotSettings {
  enabled: boolean;
  name: string;
  greeting?: string | null;
  accentColor?: string | null;
  escalationEnabled: boolean;
  variant: ChatbotWidgetVariant;
  widgetStyle: ChatbotWidgetStyle;
  /** Up to three questions shown on a new conversation. */
  starterQuestions: string[];
  /** For the embed snippet: public team ID and the widget host. */
  embed?: { teamId: string; origin: string };
  createdAt: string | null;
  updatedAt: string | null;
}

export function getChatbotSettings() {
  return unwrap<ChatbotSettings>(client.chatbot.get());
}

export function updateChatbotSettings(
  patch: Partial<{
    enabled: boolean;
    name: string;
    greeting: string;
    /** `null` clears the override so the public widget uses the site theme primary. */
    accentColor: string | null;
    escalationEnabled: boolean;
    variant: ChatbotWidgetVariant;
    widgetStyle: Partial<ChatbotWidgetStyle>;
    starterQuestions: string[];
  }>,
) {
  return unwrap<ChatbotSettings>(client.chatbot.update({ body: patch }));
}

// ---- Help desk (support tickets) -------------------------------------------

export type TicketStatus = "open" | "pending" | "resolved" | "closed";
export type TicketSource = "form" | "chatbot" | "api" | "email" | "discord";

export interface TicketAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  size: number;
  url: string;
  thumbnailUrl?: string | null;
  createdAt: string | null;
}

export interface TicketMessageSource {
  documentId: string;
  slug: string;
  title: string | null;
  anchor: string | null;
  kind?: "blog" | "doc" | "changelog" | "page" | "api-operation";
}

export interface TicketMessage {
  messageId: string;
  author: "requester" | "agent" | "bot" | "system";
  authorAccountId?: string | null;
  content: TextEditorContent;
  attachments?: TicketAttachment[];
  sources?: TicketMessageSource[];
  /** Visitor's thumbs up/down on a bot answer. */
  feedback?: "up" | "down" | null;
  /** Who wrote it in the chat app. */
  externalAuthorName?: string | null;
  /** Whether a reply has reached the chat app. */
  delivery?: { status: "pending" | "sent" | "failed"; error: string | null } | null;
  createdAt: string | null;
}

export interface Ticket {
  ticketId: string;
  subject: string;
  status: TicketStatus;
  requesterEmail: string | null;
  requesterName?: string | null;
  source: TicketSource;
  channel: Channel;
  /** The chat app thread it mirrors. */
  thread?: {
    connectionId: string;
    status: ChannelStatus;
    /** The connected server's name. */
    server: string | null;
    /** The chat app channel the thread is in. */
    channel: string | null;
    url: string | null;
    /** `public` when other people can read it. */
    audience: "public" | "private";
  } | null;
  /** From an in-app support session (docs/embedded-support.md §6.4). */
  requesterExternalId?: string | null;
  requesterAccount?: { id: string; name?: string; url?: string } | null;
  /** The customer's app said who this is, not the visitor. */
  requesterVerified?: boolean;
  contactId?: string | null;
  /** Incident context from the customer's app. Untrusted: text only. */
  context?: Record<string, unknown> | null;
  /** When the requester last had the thread on screen ("Seen"). */
  requesterLastReadAt?: string | null;
  assigneeAccountId?: string | null;
  aiState?: "idle" | "generating" | "waiting" | "escalated" | "taken_over";
  /** AI was off or failed for the newest question, so the team has to answer. */
  aiUnanswered?: boolean;
  lastMessageAt: string | null;
  /** Plain text of the newest message, on list reads. */
  lastMessagePreview?: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TicketAiRetrieval {
  documentId: string;
  slug: string;
  title: string | null;
  heading?: string | null;
  anchor: string | null;
  similarity?: number;
  kind?: "blog" | "doc" | "changelog" | "page" | "api-operation";
}

export interface TicketAiRun {
  triggerMessageId: string;
  status: string;
  stopReason?: string | null;
  lastError?: string | null;
  retrieval: TicketAiRetrieval[];
  createdAt: string | null;
}

export interface TicketAiOptics {
  state: string;
  stopReason: string | null;
  runs: TicketAiRun[];
}

export interface TicketWithMessages extends Ticket {
  messages: TicketMessage[];
  ai?: TicketAiOptics;
  /** What the AI looked up or prepared in connected systems. */
  toolCalls?: TicketToolCall[];
}

export function listTickets(
  params: {
    status?: TicketStatus;
    assigneeAccountId?: string;
    q?: string;
    offset?: number;
    itemsPerPage?: number;
  } = {},
) {
  return unwrap<Paginated<Ticket>>(client.tickets.list({ query: params }));
}

export function getTicket(ticketId: string) {
  return unwrap<TicketWithMessages>(client.tickets.get({ params: { ticketId } }));
}

export function replyToTicket(
  ticketId: string,
  content: TextEditorContent,
  attachmentIds: string[] = [],
) {
  return unwrap<TicketWithMessages>(
    client.tickets.reply({
      params: { ticketId },
      body: {
        content: content as any,
        ...(attachmentIds.length ? { attachmentIds } : {}),
      },
    }),
  );
}

/** Sends a reply that didn't reach the chat app again. */
export function retryTicketMessage(ticketId: string, messageId: string) {
  return unwrap<TicketWithMessages>(
    client.tickets.retryMessage({ params: { ticketId, messageId } }),
  );
}

/** Runs a lookup or action the AI suggested. `args` replaces what it wrote. */
export function runToolCall(
  ticketId: string,
  callId: string,
  args?: Record<string, unknown>,
) {
  return unwrap<TicketWithMessages>(
    client.tickets.runToolCall({ params: { ticketId, callId }, body: { args } }),
  );
}

export function dismissToolCall(ticketId: string, callId: string) {
  return unwrap<TicketWithMessages>(
    client.tickets.dismissToolCall({ params: { ticketId, callId } }),
  );
}

export function takeOverTicket(ticketId: string) {
  return unwrap<TicketWithMessages>(client.tickets.takeOver({ params: { ticketId } }));
}

export function presignTicketAttachment(ticketId: string) {
  return unwrap<{ signature: string; endpoint: string }>(
    client.tickets.presignAttachment({ params: { ticketId } }),
  );
}

export function completeTicketAttachment(
  ticketId: string,
  mediaLitId: string,
  meta: { fileName?: string; mimeType?: string; size?: number } = {},
) {
  return unwrap<TicketAttachment>(
    client.tickets.completeAttachment({
      params: { ticketId },
      body: { mediaLitId, ...meta },
    }),
  );
}

export function updateTicket(
  ticketId: string,
  patch: Partial<{ status: TicketStatus; assigneeAccountId: string | null }>,
) {
  return unwrap<Ticket>(client.tickets.update({ params: { ticketId }, body: patch }));
}

// ---- Domains ----------------------------------------------------------------

export interface Subdomain {
  name: string;
  hostname: string;
}

export interface CustomDomain {
  hostname: string;
  primary: boolean;
  status: "pending" | "verified" | "failed";
  verifiedAt: string | null;
  record: { type: "A" | "CNAME"; values: string[] };
  routingSatisfied: boolean | null;
}

export interface DomainSettings {
  subdomain: Subdomain | null;
  customDomains: CustomDomain[];
  verification: {
    txtName: string;
    txtValue: string;
    txtSatisfied: boolean | null;
  } | null;
  canonicalHost: string | null;
  redirectSubdomain: boolean;
  hideFromSearch: boolean;
  blockAiTraining: boolean;
  platformDomain: string;
  redirectDomains: RedirectDomain[];
}

export interface RedirectRule {
  from: string;
  to: string;
}

export interface RedirectDomain {
  hostname: string;
  pathPrefix: string;
  rules: RedirectRule[];
  status: "pending" | "verified" | "failed";
  verifiedAt: string | null;
  record: { type: "A" | "CNAME"; values: string[] };
  routingSatisfied: boolean | null;
  verification: { txtName: string; txtValue: string; txtSatisfied: boolean | null };
}

export function addRedirectDomain(hostname: string, pathPrefix: string) {
  return unwrap<DomainSettings>(
    client.domains.addRedirectDomain({ body: { hostname, pathPrefix } }),
  );
}

export function updateRedirectDomain(
  hostname: string,
  changes: { pathPrefix?: string; rules?: RedirectRule[] },
) {
  return unwrap<DomainSettings>(
    client.domains.updateRedirectDomain({ params: { hostname }, body: changes }),
  );
}

export function verifyRedirectDomain(hostname: string) {
  return unwrap<DomainSettings>(
    client.domains.verifyRedirectDomain({ params: { hostname } }),
  );
}

export function removeRedirectDomain(hostname: string) {
  return unwrap<DomainSettings>(
    client.domains.removeRedirectDomain({ params: { hostname } }),
  );
}

export function getDomainSettings() {
  return unwrap<DomainSettings>(client.domains.get());
}

export function setTeamSubdomain(slug: string) {
  return unwrap<DomainSettings>(client.domains.setSubdomain({ body: { slug } }));
}

export function attachCustomDomain(hostname: string) {
  return unwrap<DomainSettings>(
    client.domains.attachCustomDomain({ body: { hostname } }),
  );
}

export function verifyCustomDomain() {
  return unwrap<DomainSettings>(client.domains.verifyCustomDomain());
}

export function removeCustomDomain() {
  return unwrap<DomainSettings>(client.domains.removeCustomDomain());
}

export function setPrimaryCustomDomain(hostname: string) {
  return unwrap<DomainSettings>(
    client.domains.setPrimaryCustomDomain({ body: { hostname } }),
  );
}

export function setSearchVisibility(body: {
  hideFromSearch?: boolean;
  blockAiTraining?: boolean;
}) {
  return unwrap<DomainSettings>(client.domains.setSearchVisibility({ body }));
}

export function setRedirectSubdomain(redirectSubdomain: boolean) {
  return unwrap<DomainSettings>(
    client.domains.setRedirectSubdomain({ body: { redirectSubdomain } }),
  );
}

// ---- Team settings (branding + code snippets) --------------------------------

export interface TeamSettings {
  title: string | null;
  subtitle: string | null;
  logo: Record<string, unknown> | null;
  themeId: string | null;
  /** Custom code on the public site, in injection order. */
  codeSnippets: CodeSnippet[];
  /** The site's cookie banner. */
  cookieConsent: CookieConsentSettings;
  /** The site's languages (pages i18n PRD P1); docs share them. */
  defaultLocale: string;
  locales: string[];
  createdAt: string | null;
  updatedAt: string | null;
  /** The repository file that declares the languages; null while they're
   * managed in the admin. */
  languagesFile?: string | null;
}

export function getTeamSettings() {
  return unwrap<TeamSettings>(client.settings.get());
}

export function updateTeamSettings(
  patch: Partial<{
    title: string;
    subtitle: string;
    logo: Record<string, unknown> | null;
    themeId: string | null;
    /** Replaces the whole list; snippets without an id are new. */
    codeSnippets: CodeSnippetInput[];
    cookieConsent: UpdateCookieConsentSettings;
    defaultLocale: string;
    locales: string[];
  }>,
) {
  return unwrap<TeamSettings>(client.settings.update({ body: patch }));
}

/** The site's consent log: one visitor's decisions by the id in their
 * consent cookie, newest first. Owner only. */
export function listCookieConsents(query: { consentId?: string; offset?: number }) {
  return unwrap<{ items: CookieConsentRecord[]; total: number }>(
    client.settings.listCookieConsents({ query }),
  );
}

export type DocsPublication = import("@ts-rest/core").ClientInferResponseBody<
  typeof contract.content.documentationSections.getPublication,
  200
>;
export type DocsPreview = import("@ts-rest/core").ClientInferResponseBody<
  typeof contract.content.documentationSections.preview,
  200
>;
export type DocsRevision = import("@ts-rest/core").ClientInferResponseBody<
  typeof contract.content.documentationSections.getRevision,
  200
>;
export function previewDocumentationPage(
  documentId: string,
  expectedDraftVersion: number,
) {
  return unwrap<DocsPreview>(
    client.content.documentationSections.preview({
      params: { documentId },
      body: { expectedDraftVersion },
    }),
  );
}
export function listDocumentationPublications(cursor?: string) {
  return unwrap<{ items: DocsPublication[]; nextCursor: string | null }>(
    client.content.documentationSections.listPublications({
      query: { limit: 20, cursor },
    }),
  );
}
export function getDocumentationPublication(publicationId: string) {
  return unwrap<DocsPublication>(
    client.content.documentationSections.getPublication({ params: { publicationId } }),
  );
}
export function queueDocumentationPublication(
  input: import("@ts-rest/core").ClientInferRequest<
    typeof contract.content.documentationSections.queuePublication
  >["body"],
) {
  return unwrap<DocsPublication>(
    client.content.documentationSections.queuePublication({ body: input }),
  );
}
export function retryDocumentationPublication(
  publicationId: string,
  idempotencyKey: string,
) {
  return unwrap<DocsPublication>(
    client.content.documentationSections.retryPublication({
      params: { publicationId },
      body: { idempotencyKey },
    }),
  );
}
export function unpublishDocumentationPage(
  documentId: string,
  expectedPublicationId: string | null,
  expectedDocsDraftVersion: number,
  idempotencyKey: string,
) {
  return unwrap<DocsPublication>(
    client.content.documentationSections.unpublish({
      params: { documentId },
      body: { expectedPublicationId, expectedDocsDraftVersion, idempotencyKey },
    }),
  );
}
export function listDocumentationRevisions(documentId: string) {
  return unwrap<{ items: Omit<DocsRevision, "content" | "markdown">[] }>(
    client.content.documentationSections.listRevisions({ params: { documentId } }),
  );
}
export function getDocumentationRevision(documentId: string, revisionId: string) {
  return unwrap<DocsRevision>(
    client.content.documentationSections.getRevision({
      params: { documentId, revisionId },
    }),
  );
}
export function validateDocumentationPublication(
  selected: { documentId: string; expectedDraftVersion: number }[],
  removals: string[],
  includeSectionChanges = true,
) {
  return unwrap<
    import("@ts-rest/core").ClientInferResponseBody<
      typeof contract.content.documentationSections.validate,
      200
    >
  >(
    client.content.documentationSections.validate({
      body: { mode: "publication", selected, removals, includeSectionChanges },
    }),
  );
}

export type DocumentationImprovement = import("@ts-rest/core").ClientInferResponseBody<
  typeof contract.content.documentationSections.getImprovement,
  200
>;
export function listDocumentationImprovements(
  query: import("@ts-rest/core").ClientInferRequest<
    typeof contract.content.documentationSections.listImprovements
  >["query"] = {},
) {
  return unwrap<
    import("@ts-rest/core").ClientInferResponseBody<
      typeof contract.content.documentationSections.listImprovements,
      200
    >
  >(client.content.documentationSections.listImprovements({ query }));
}
export function getDocumentationImprovement(itemId: string) {
  return unwrap<DocumentationImprovement>(
    client.content.documentationSections.getImprovement({ params: { itemId } }),
  );
}
export function reviewDocumentationImprovement(
  itemId: string,
  body: import("@ts-rest/core").ClientInferRequest<
    typeof contract.content.documentationSections.reviewImprovement
  >["body"],
) {
  return unwrap<DocumentationImprovement>(
    client.content.documentationSections.reviewImprovement({
      params: { itemId },
      body,
    }),
  );
}
export function createDocumentationImprovementDraft(
  itemId: string,
  body: import("@ts-rest/core").ClientInferRequest<
    typeof contract.content.documentationSections.createImprovementDraft
  >["body"],
) {
  return unwrap<
    import("@ts-rest/core").ClientInferResponseBody<
      typeof contract.content.documentationSections.createImprovementDraft,
      201
    >
  >(
    client.content.documentationSections.createImprovementDraft({
      params: { itemId },
      body,
    }),
  );
}
export function recordTicketDocumentationFeedback(ticketId: string, messageId: string) {
  return unwrap<{ itemId: string; evidenceId: string }>(
    client.tickets.documentationFeedback({
      params: { ticketId },
      body: { messageId, eventId: crypto.randomUUID(), trigger: "negative_feedback" },
    }),
  );
}

export function updateDocumentationSettings(
  body: import("@ts-rest/core").ClientInferRequest<
    typeof contract.content.documentationSections.updateSettings
  >["body"],
) {
  return unwrap<
    import("@ts-rest/core").ClientInferResponseBody<
      typeof contract.content.documentationSections.updateSettings,
      200
    >
  >(client.content.documentationSections.updateSettings({ body }));
}

type GitContract = typeof contract.content.documentationGithub;
type GitRequest<K extends keyof GitContract> =
  import("@ts-rest/core").ClientInferRequest<GitContract[K]>;
type GitResponse<
  K extends keyof GitContract,
  S extends number = 200,
> = import("@ts-rest/core").ClientInferResponseBody<
  GitContract[K],
  S & keyof GitContract[K]["responses"]
>;
export type DocumentationGitSource = GitResponse<"get">;
export type DocumentationGitRepositories = GitResponse<"repositories">;
export type DocumentationGitPreflight = GitResponse<"preflight">;
export type DocumentationGitMigration = GitResponse<"getMigration">;
export function grantDocumentationGitCapabilities(
  body: GitRequest<"capabilities">["body"],
) {
  return unwrap<GitResponse<"capabilities">>(
    client.content.documentationGithub.capabilities({ body }),
  );
}
export type GitPagesPreview = GitResponse<"previewPages">;
export function previewGitPages() {
  return unwrap<GitPagesPreview>(
    client.content.documentationGithub.previewPages({ body: {} }),
  );
}
export function enableGitPages(body: GitRequest<"enablePages">["body"]) {
  return unwrap<{ pagesDirectory: string | null }>(
    client.content.documentationGithub.enablePages({ body }),
  );
}
export function disableGitPages() {
  return unwrap<{ pagesDirectory: string | null }>(
    client.content.documentationGithub.disablePages({}),
  );
}
export function exportGitPages() {
  return unwrap<{ number: number; url: string }>(
    client.content.documentationGithub.exportPages({ body: {} }),
  );
}
export type ApiReferenceStatus = GitResponse<"getApiReference">;
export type ApiReferencePreview = GitResponse<"previewApiReference">;
export function getApiReferenceStatus() {
  return unwrap<ApiReferenceStatus>(
    client.content.documentationGithub.getApiReference({}),
  );
}
export function previewApiReference(body: GitRequest<"previewApiReference">["body"]) {
  return unwrap<ApiReferencePreview>(
    client.content.documentationGithub.previewApiReference({ body }),
  );
}
export function updateApiReference(body: GitRequest<"updateApiReference">["body"]) {
  return unwrap<ApiReferenceStatus>(
    client.content.documentationGithub.updateApiReference({ body }),
  );
}
export function getDocumentationGitSource() {
  return unwrap<DocumentationGitSource>(client.content.documentationGithub.get({}));
}
export type DocumentationGitProposal = GitResponse<"getProposal">;
export function submitDocumentationGitProposal(
  body: GitRequest<"submitProposal">["body"],
) {
  return unwrap<GitResponse<"submitProposal", 202>>(
    client.content.documentationGithub.submitProposal({ body }),
  );
}
export function listDocumentationGitProposals(
  query: GitRequest<"listProposals">["query"] = {},
) {
  return unwrap<GitResponse<"listProposals">>(
    client.content.documentationGithub.listProposals({ query }),
  );
}
export function getDocumentationGitProposal(proposalId: string) {
  return unwrap<DocumentationGitProposal>(
    client.content.documentationGithub.getProposal({ params: { proposalId } }),
  );
}
export function startDocumentationGitSetup(body: GitRequest<"setup">["body"]) {
  return unwrap<GitResponse<"setup", 201>>(
    client.content.documentationGithub.setup({ body }),
  );
}
export function completeDocumentationGitSetup(
  body: GitRequest<"completeSetup">["body"],
) {
  return unwrap<GitResponse<"completeSetup">>(
    client.content.documentationGithub.completeSetup({ body }),
  );
}
export function listDocumentationGitRepositories(
  setupId: string,
  query: GitRequest<"repositories">["query"] = {},
) {
  return unwrap<DocumentationGitRepositories>(
    client.content.documentationGithub.repositories({ params: { setupId }, query }),
  );
}
export function preflightDocumentationGit(body: GitRequest<"preflight">["body"]) {
  return unwrap<DocumentationGitPreflight>(
    client.content.documentationGithub.preflight({ body }),
  );
}
export function connectDocumentationGit(body: GitRequest<"connect">["body"]) {
  return unwrap<DocumentationGitSource>(
    client.content.documentationGithub.connect({ body }),
  );
}
export async function changeDocumentationGitState(
  action: "sync" | "pause" | "resume" | "disconnect",
) {
  if (action === "disconnect")
    return unwrap<DocumentationGitSource>(
      client.content.documentationGithub.disconnect({}),
    );
  if (action === "sync")
    return unwrap<GitResponse<"sync", 202>>(
      client.content.documentationGithub.sync({ body: {} }),
    );
  if (action === "resume")
    return unwrap<DocumentationGitSource>(
      client.content.documentationGithub.resume({ body: {} }),
    );
  return unwrap<DocumentationGitSource>(
    client.content.documentationGithub.pause({ body: {} }),
  );
}
export function planDocumentationGitMigration(
  body: GitRequest<"planMigration">["body"],
) {
  return unwrap<GitResponse<"planMigration", 201>>(
    client.content.documentationGithub.planMigration({ body }),
  );
}
export function getDocumentationGitMigration(planId: string, offset = 0) {
  return unwrap<DocumentationGitMigration>(
    client.content.documentationGithub.getMigration({
      params: { planId },
      query: { offset, limit: 25 },
    }),
  );
}
export function createDocumentationGitMigrationPr(
  planId: string,
  body: GitRequest<"createMigrationPr">["body"],
) {
  return unwrap<GitResponse<"createMigrationPr", 202>>(
    client.content.documentationGithub.createMigrationPr({ params: { planId }, body }),
  );
}
export function verifyDocumentationGitMigration(planId: string, setupId: string) {
  return unwrap<GitResponse<"verifyMigration">>(
    client.content.documentationGithub.verifyMigration({
      params: { planId },
      body: { setupId },
    }),
  );
}
export function activateDocumentationGitMigration(
  planId: string,
  body: GitRequest<"activateMigration">["body"],
) {
  return unwrap<DocumentationGitSource>(
    client.content.documentationGithub.activateMigration({ params: { planId }, body }),
  );
}
export function cancelDocumentationGitMigration(planId: string) {
  return unwrap<GitResponse<"cancelMigration">>(
    client.content.documentationGithub.cancelMigration({ params: { planId } }),
  );
}

export type DocumentationGitCheck = GitResponse<"getCheck">;
export function getDocumentationGitCheck(checkId: string) {
  return unwrap<DocumentationGitCheck>(
    client.content.documentationGithub.getCheck({ params: { checkId } }),
  );
}
export function listDocumentationGitChecks(
  query: GitRequest<"listChecks">["query"] = {},
) {
  return unwrap<GitResponse<"listChecks">>(
    client.content.documentationGithub.listChecks({ query }),
  );
}

// ---- Push notifications ---------------------------------------------------

/** The VAPID public key, or null when the server has Web Push turned off. */
export function getPushConfig() {
  return unwrap<{ publicKey: string | null }>(client.pushSubscriptions.config());
}

export function savePushSubscription(body: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}) {
  return unwrap<void>(client.pushSubscriptions.save({ body }));
}

export function deletePushSubscription(endpoint: string) {
  return unwrap<void>(client.pushSubscriptions.remove({ body: { endpoint } }));
}
