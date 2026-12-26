# FrontLit Architecture: Website, Content, Support & Email

Status: **Living architecture** · Last verified: 2026-07-29

This document designs the core content features of FrontLit — the "front
office of your SaaS": draft/publish pages, blog (`/blog`), documentation
(`/docs`) with pgvector-backed search, a help desk (`/help`), an
embeddable RAG chatbot, a changelog (`/changelog`), and email (lead capture on pages + sending via
the hosted SendLit REST API).

> **Route naming**: `/docs` hosts the documentation (help-center articles,
> vectorized for search/RAG); `/help` hosts the help desk (support
> tickets).

It follows the conventions already established in the repo:

- **API-first, MCP-ready**: every capability lands in `packages/api-contract`
  (ts-rest + zod) first, then `apps/api/src/<module>/{queries,routes}.ts`,
  then MCP tools in `apps/api/src/mcp/tools/`, then the authenticated
  workspace in `apps/web`. **Nothing ships workspace-only** — see §2 for the parity rule
  and the full endpoint ↔ tool matrix.
- **Multi-tenancy**: team scope is derived from auth context (`requireAuth` +
  `requireTeam`), never encoded in resource URLs. On the public side, the
  tenant is derived from the request **host**: every team can claim
  `<subdomain>.<PLATFORM_SITE_DOMAIN>` and attach a custom domain (§12.1).
- **App split**: `apps/web` is the authenticated team workspace; every
  product page, including `/`, is behind auth. `/login` and the
  authentication/BFF route handlers are infrastructure entry points, not
  product pages (§12.4). Public sites are served by the separate
  `apps/sites` Next.js app (§12.2).
- **IDs**: internal UUIDv7 `id` (never exposed) + public prefixed id
  (`pg_…`, `blog_…`) enforced with `publicIdCheck`.
- **Editing/rendering**: all _site_ content rich text uses
  `@frontlit/text-editor` (TipTap JSON documents, rendered with its static
  `TextRenderer`). No markdown, no HTML storage. The one exception is
  broadcast emails, which use SendLit's email content model via
  `@sendlit/email-blocks` (§10.3).
- **Secure by default**: every public endpoint ships with its rate limits,
  CAPTCHA (public writes) and spend budgets (LLM paths) in the same
  milestone — the cross-cutting rules live in §13.

---

## 1. High-level shape

```mermaid
graph TD
    subgraph Authoring["Workspace (apps/web) - product pages behind auth"]
        PB[Page builder]
        TE[Content workspace and editor]
        CB[Chatbot settings]
        DS[Domain settings]
    end

    subgraph API["apps/api (ts-rest + Drizzle)"]
        Pages[pages module - draft and publish]
        Docs[content module - article, documentation, update presets]
        Media[media module - MediaLit signatures and library]
        Domains[team website domain settings]
        News[email module - lead capture, contact proxy, broadcasts]
        Embed[embedding worker]
        Chat[chat module - RAG]
        GH[github integration]
    end

    SL[Hosted SendLit - REST API]

    subgraph PG["PostgreSQL"]
        PagesT[(pages)]
        DocsT[(documents)]
        TeamsT[(teams + domain columns)]
        TicketsT[(tickets + messages)]
        Chunks[(search_chunks: full-text + pgvector)]
        Settings[(team_settings + chatbot_settings)]
        Integr[(integrations)]
        Outbox[(outbox_jobs)]
    end

    subgraph Public["Public sites (apps/sites) - host resolves the team"]
        Host{{subdomain.PLATFORM_SITE_DOMAIN or customdomain.tld}}
        Home[/ standard pages/]
        Blog[/blog/]
        DocsR[/docs - documentation/]
        Desk[/help - help desk/]
        Change[/changelog/]
        Widget[chat widget embed]
    end

    PB --> Pages --> PagesT
    TE --> Docs --> DocsT
    DS --> Domains --> TeamsT
    Docs -->|on publish| Embed --> Chunks
    Chat --> Chunks
    CB --> Settings
    GH --> Docs
    Host --> Home
    PagesT --> Home
    PB -->|shared header/footer draft| Settings
    Settings -->|published page shell + branding| Home
    DocsT --> Blog
    DocsT --> DocsR
    DocsT --> Change
    Desk -->|tickets| API
    Widget --> Chat
    Home -->|email block submit| News
    News -->|enqueue contact_sync| Outbox
    News -->|contacts live here + broadcasts| SL
    Outbox -->|worker drain| SL
```

**Key decision — one content product, three presets.** Articles,
documentation and product updates are all rich-text documents with a slug,
draft state and publish state. They share:

- a single Drizzle table (`documents`) with a `kind` discriminator
  (`blog | doc | changelog`),
- a single queries module implementing draft/publish/versioning,
- one **Content** workspace (`/content`) and one editor route
  (`/editor/content/:type/:documentId`) built on `@frontlit/text-editor`,
- a FrontLit-owned content-feed loader mounted through the page builder's
  generic `data-slot` block. The seeded `/blog`, `/docs`, and `/changelog`
  pages persist the `content-feed` slot plus `articles`,
  `documentation`, or `product-updates` loader settings. `SiteChrome` invokes
  that loader server-side; the index routes no longer own collection queries
  or markup. The shared page-builder package has no FrontLit content model or
  network dependency.

The internal discriminator remains `blog | doc | changelog` because it
selects real behavior and metadata; it is an implementation-level content
type, not three top-level products. Thin kind-scoped REST and MCP facades
remain self-explanatory for API consumers.

---

## 2. REST API & MCP parity (applies to every feature below)

Every feature in this document is a first-class API citizen. The invariant,
already established by the pages/teams/themes modules, is:

> **One capability = one queries function = one ts-rest endpoint = one MCP
> tool.** The workspace UI is just another API consumer.

Mechanics (matching the existing code):

- All business logic lives in framework-agnostic
  `apps/api/src/<module>/queries.ts` functions, always `teamId`-scoped. REST
  handlers (`routes.ts`) and MCP tools (`mcp/tools/<module>.ts`) are both
  thin adapters over the _same_ functions — no behavior drift possible.
- Zod schemas in `packages/api-contract` are shared verbatim across ts-rest
  validation, OpenAPI generation (`openapi.ts` → `/openapi.json`, Swagger
  UI at `/docs/`, and `apps/docs`), and MCP
  `inputSchema`/`outputSchema` (as `mcp/tools/pages.ts` already does with
  `pageSchema`).
- MCP tools follow the established conventions: `getTeamId(extra)` for team
  resolution, `jsonResult`/`AUTH_ERROR`/`NOT_FOUND`/`INTERNAL_ERROR` from
  `tools/responses.ts`, public-shape serialization, and honest `annotations`
  (`readOnlyHint`, `destructiveHint`, `idempotentHint`). `jsonResult`
  recursively converts `Date` values to ISO strings before producing both
  text and `structuredContent`.
- REST remains on Zod 3. `mcp/schema.ts` is the single Standard Schema boundary
  (`zod-to-json-schema` then SDK 2 `fromJsonSchema`), and immutable compiled
  adapters are cached by tool name. The cache contains no client or tenant
  state.
- New tool modules are registered through `mcp/tool-registry.ts` from
  `mcp/server.ts`'s deterministic `registerAllTools`. Registration fails if a
  tool is missing from the exhaustive, default-deny `mcp/policy.ts` registry.

### Auth and middleware boundary

FrontLit uses the organization-standard auth arrangement shared with
SendLit and progressively extracted into `@codelitdev/oauth-server-kit`:

- `resolveAuth()` is the single resolver for REST and MCP. It recognizes a
  Better Auth browser session, an OAuth bearer token, or an
  `x-frontlit-apikey`. REST accepts the appropriate product credentials;
  remote MCP deliberately rejects browser-session cookies and accepts only
  OAuth or a team API key.
- `oauth-server-kit` supplies the central resolver/middleware primitives,
  bearer verification, OAuth authorization/consent pages, MCP protected
  resource discovery, and consistent `401`/`WWW-Authenticate` responses.
  FrontLit supplies its persistence adapters (accounts, API keys,
  memberships) and Better Auth configuration.
- `requireAuth` and `mcpAuth` are thin mode-specific wrappers around that
  resolver. OAuth tokens belong to the account, not a team: one connection
  works in every team the user belongs to. Every request picks its team
  through `resolveTeamContext` (`auth/team-context.ts`), which runs the live
  membership check: REST uses `X-Frontlit-Team-Id` (or the `/teams/:teamId`
  path), MCP uses a `teamId` argument the tool registry adds to every
  team-scoped tool. A sole membership is used when no team is named;
  ambiguous multi-team requests fail with `team_required`. API keys stay
  bound to one team and reject any other (`team_mismatch`).
- Leaving or deleting a team revokes no tokens. The per-request membership
  check is the only revocation path, so every way into a team must call
  `resolveTeamContext`. Tokens follow membership: a team joined later is
  reachable without reconnecting, and re-adding a member restores access.
- One token can act in all of a user's teams, so text written by outsiders
  (tickets, contacts, GitHub proposals) could try to steer an agent into
  another team. MCP marks those tools as untrusted, its instructions say to
  act only in teams the user named, mutating results name the team, and
  authorization audit events record the OAuth `clientId`.
- A future SDK and CLI use the same contract: the `X-Frontlit-Team-Id`
  header and the error codes exported from `@frontlit/api-contract`. The
  CLI keeps a local default team (`frontlit teams use`) as a preference only;
  `--team` and `FRONTLIT_TEAM_ID` override it. CLI login should use the
  authorization code flow with PKCE and a `127.0.0.1` loopback redirect, and
  store tokens in the OS keychain. See `apps/api/docs/account-wide-oauth.md`.
- Middleware is scoped on each router prefix (`/pages`, `/tickets`, and so
  on), rather than installed globally. Public, provisioning, OAuth, MCP,
  health, OpenAPI and Swagger routes therefore keep their intentional auth
  policies without depending on mount order.
- MCP is one authenticated `POST /mcp` Streamable HTTP endpoint. SDK 2 serves
  modern stateless `2026-07-28` envelopes and older Streamable HTTP clients
  through `legacy: "stateless"`; both create a request-local server and use
  the same catalog and policy. FrontLit has no MCP session map,
  `Mcp-Session-Id`, SDK 1 server, or standalone SSE `GET` route.
- The MCP router is mounted before Express body parsing and owns its narrow
  CORS contract. The official Node adapter parses protocol bodies and returns
  MCP-compliant content-type and parse errors.
- OAuth discovery/resource metadata is mounted by `oauth-server-kit`. Better
  Auth uses CIMD for modern clients and retains public DCR for clients such as
  Inspector. OAuth client defaults are identity-only; every MCP tool requires
  its explicit policy scope. API-key auth remains fixed-team and the submitted
  secret is never copied into SDK context.

The API exposes the generated OpenAPI document at `/openapi.json` and the
interactive Swagger UI at `/docs/` (`/docs` redirects there, with
authorization persistence and request timing), matching SendLit. Private
content authoring uses typed resources below `/content`, so the API reference
does not collide with the customer-facing `/docs` route in `apps/sites`.

### Endpoint ↔ tool matrix

| Feature                                        | REST (team-scoped)                                                                                                                                                                  | MCP tools                                                                                                                                   |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages (existing)                               | `POST/GET/PATCH/DELETE /pages…`                                                                                                                                                     | `list/create/get/update/delete_page`                                                                                                        |
| Pages draft/publish (§4)                       | `POST /pages/:id/publish`, `POST /pages/:id/discard-draft`                                                                                                                          | `publish_page`, `discard_page_draft`                                                                                                        |
| Content: articles (§5)                         | `POST/GET/PATCH/DELETE /content/articles…`, `…/publish`, `…/discard-draft`                                                                                                          | `list/create/get/update/delete_article`, `publish_article`, `discard_article_draft`                                                         |
| Content: documentation (§5)                    | `POST/GET/PATCH/DELETE /content/documentation…`, `…/publish`, `…/discard-draft`                                                                                                     | `list_documentation_pages`, `create/get/update/delete_documentation_page`, `publish_documentation_page`, `discard_documentation_page_draft` |
| Documentation sections (§5)                    | `POST/GET/PATCH/DELETE /content/documentation/sections…`                                                                                                                            | `list/create/update/delete_documentation_section`                                                                                           |
| Documentation search (§6)                      | `GET /content/documentation/search?q=` (authed; public variant below `/public/…`)                                                                                                   | `search_documentation` (semantic search over published documentation)                                                                       |
| Content: product updates (§8)                  | `POST/GET/PATCH/DELETE /content/product-updates…`, `…/publish`, `…/discard-draft`                                                                                                   | `list/create/get/update/delete_product_update`, `publish_product_update`, `discard_product_update_draft`                                    |
| Chatbot settings (§7)                          | `GET/PATCH /chatbot`                                                                                                                                                                | `get_chatbot_settings`, `update_chatbot_settings`                                                                                           |
| Channels (§11.4)                               | `GET /channels`, `PATCH`/`DELETE /channels/:connectionId`                                                                                                                                    | `list_channels`, `update_channel`, `disconnect_channel`                                                                                                           |
| Team settings (§12.5)                          | `GET/PATCH /settings` (branding + code snippets; the shared shell moves through page publish)                                                                                       | `get_team_settings`, `update_team_settings`                                                                                                 |
| Ask the docs (§7)                              | `POST /public/:teamId/chat` (public, persisted thread)                                                                                                                              | — (visitor widget only for now; no MCP twin yet)                                                                                            |
| Help desk (§11)                                | `GET/POST /tickets`, `GET/PATCH /tickets/:ticketId`, `POST /tickets/:ticketId/messages` (submission is also public at `POST /public/:teamId/tickets`)                               | `create_ticket`, `list_tickets`, `get_ticket`, `reply_to_ticket`, `update_ticket_status`, `assign_ticket`                                   |
| Domains (§12.1)                                | `GET/PATCH /domain`, `PATCH /domain/subdomain-redirect`, `POST /domain/custom`, `PATCH /domain/custom/primary`, `POST /domain/custom/verify`, `DELETE /domain/custom`, `POST /domain/redirect-domains`, `PATCH/DELETE /domain/redirect-domains/:hostname`, `POST /domain/redirect-domains/:hostname/verify` | `get_domain_settings`, `set_team_subdomain`, `set_subdomain_redirect`, `attach_custom_domain`, `set_primary_custom_domain`, `verify_custom_domain`, `remove_custom_domain`, `add_redirect_domain`, `update_redirect_domain`, `verify_redirect_domain`, `remove_redirect_domain` |
| Media (§9)                                     | `POST /media/presigned`, `POST /media`, `GET/PATCH/DELETE /media…`                                                                                                                  | `get_media_upload_signature`, `register_media`, `list_media`, `get_media`, `update_media`, `delete_media`                                   |
| Contacts (§10.2, read-through to SendLit)      | `POST/GET /contacts` (with filter params), `GET/DELETE /contacts/:contactId`, `POST/DELETE /contacts/:contactId/tags/:tag` (capture itself is public: `POST /public/:teamId/leads`) | `list_contacts`, `create_contact`, `get_contact`, `delete_contact`, `add_contact_tag`, `remove_contact_tag`                                 |
| Segments (§10.2, read-through to SendLit)      | `GET/POST/PATCH/DELETE /email/segments…`                                                                                                                                            | `list_segments`, `create_segment`, `update_segment`, `delete_segment`                                                                       |
| ESP settings (§10.3, write-through to SendLit) | `GET/PUT/DELETE /settings/esp`, `POST /settings/esp/test`                                                                                                                           | `get_esp_config`, `update_esp_config`, `remove_esp_config`, `test_esp_config`                                                               |
| Email (§10.3)                                  | `GET/PATCH /email`, `GET/POST/PATCH /email/broadcasts…`, `POST …/send`, `GET …/stats`                                                                                               | `get/update_email_settings`, `list/create/update/send_broadcast`, `get_broadcast_stats`                                                     |

Notes:

- Articles, documentation, and product updates share one engine (§5). Their
  REST routers and MCP tool registrations come from the same type-aware
  factory. Type-named tools (`create_article`, not a generic
  `create_document` with a `kind` argument) keep the public surface
  self-describing while the storage discriminator remains internal.
- Rich-text arguments: create/update endpoints and tools accept `content`
  as TipTap JSON (`TextEditorContent`). Tool descriptions document the
  shape so agents can author content directly; input is normalized
  server-side (`normalizeTextEditorContent`) in the shared queries layer,
  identically for REST and MCP.
- `search_documentation` makes the documentation itself agent-consumable for
  retrieval. A full MCP "ask" twin of the public chat endpoint is deferred;
  visitors use the widget / `POST /public/:teamId/chat` for now.

**Definition of done for every milestone in §15:** contract + routes +
regenerated OpenAPI/Swagger + MCP tools + `apps/docs` REST reference updated +
vitest coverage per §14. An endpoint without its MCP twin is an incomplete
feature.

---

## 3. Draft/publish model

We adopt CourseLit's proven page model (`courselit/apps/web/models/Page.ts`):
each publishable entity carries **both** its published fields and parallel
`draft*` fields in the same row.

- Every edit (builder autosave, editor save, SEO change) writes **only** the
  `draft*` fields.
- `POST …/:id/publish` copies draft → published in one transaction and stamps
  `publishedAt`.
- `POST …/:id/discard-draft` copies published → draft (revert).
- Public rendering reads published fields only; the workspace reads drafts.

Why not a separate revisions table? A two-state model covers the actual
product need (edit safely, then promote), keeps queries trivially cheap, and
matches how CourseLit has run this in production. A `document_revisions`
audit table can be layered on later without changing the API surface.

Derived status (not stored, computed in serializers):

| status              | condition                                             |
| ------------------- | ----------------------------------------------------- |
| `draft`             | never published (`publishedAt IS NULL`)               |
| `published`         | published and draft == published                      |
| `published+changes` | published and draft differs (`hasUnpublishedChanges`) |

---

## 4. Pages

### 4.1 Schema changes (`apps/api/src/db/schema.ts`)

Extend the existing `pages` table:

```ts
export const pages = pgTable(
    "pages",
    {
        // …existing columns (published side): layout, title, description,
        // socialImage, robotsAllowed …
        slug: text("slug").notNull(), // route on the public site
        deletable: boolean("deletable").notNull().default(true),
        draftLayout: jsonb("draft_layout")
            .$type<WidgetInstanceRow[]>()
            .notNull()
            .default([]),
        draftTitle: text("draft_title"),
        draftDescription: text("draft_description"),
        draftSocialImage:
            jsonb("draft_social_image").$type<Record<string, unknown>>(),
        draftRobotsAllowed: boolean("draft_robots_allowed"),
        publishedAt: timestamp("published_at"),
    },
    (table) => [
        uniqueIndex("pages_team_slug_idx").on(table.teamId, table.slug),
        // …existing indexes
    ],
);
```

### 4.2 Standard pages

Seeded per team at provisioning time (`provisioning/routes.ts` +
`teams/queries.ts` `createTeam`). By default (when no explicit `pages` list
is supplied), all 7 standard pages are seeded with `deletable: false`:

| name             | slug        | notes                                     |
| ---------------- | ----------- | ----------------------------------------- |
| Homepage         | `` (empty)  | root of the public site                   |
| Blog             | `blog`      | index shell; post list is a builder block |
| Changelog        | `changelog` | entry list is a builder block             |
| Docs             | `docs`      | doc nav/search is a builder block         |
| Help desk        | `help`      | `support-form` block pre-placed (§11.2)   |
| Terms of Service | `terms`     |                                           |
| Privacy policy   | `privacy`   |                                           |

When provisioning via the API (`provisionTeamBodySchema.pages`), consumers can
optionally supply an explicit list of pages:
- **Selective standard pages**: only the requested standard pages are seeded.
- **Empty list (`[]`)**: seeds no pages at all if the caller manages its own layout entirely.
- **Custom pages**: define custom slugs, names, titles, and descriptions.
- **Deletable overrides**: both standard and custom pages can explicitly declare `deletable: true` or `deletable: false`.
- **Custom layout**: callers can optionally provide initial widget layouts, canonicalized to include required header/footer placeholders.

Standard pages are ordinary pages — same builder, same draft/publish flow. Non-deletable
pages cannot be deleted and their slugs remain fixed. `blog`, `docs`,
`changelog` and `help` pages ship with the corresponding list/nav/form
blocks pre-placed in their layout so the sections work out of the box.

Every page layout also contains exactly two mandatory shell placeholders:
a non-deletable `header` first and `footer` last, both marked `shared`.
Their settings are stored once per team (§12.5) in
`team_settings.shared_widgets` / `draft_shared_widgets`, not copied into
each page. Page reads hydrate the placeholders from those settings. Editing
either block updates the team draft; publishing any page promotes the
shared draft so navigation changes appear consistently on every published
page. The API rejects layouts that omit or duplicate either block, while
the builder repairs legacy empty layouts and never offers move/delete
controls for them.

### 4.3 Contract & routes

`packages/api-contract/src/schemas/pages.ts`:

- `pageSchema` gains `slug`, `deletable`, `publishedAt`, `hasUnpublishedChanges`,
  and `draftLayout`/`draftTitle`/`draftDescription`/`draftSocialImage`/`draftRobotsAllowed`.
- `updatePageBodySchema` keeps its current fields but the handler writes them
  to the **draft** columns (this is a behavior change for `PATCH /pages/:pageId`).

New endpoints in `contract.pages`:

| method & path                       | purpose                        |
| ----------------------------------- | ------------------------------ |
| `POST /pages/:pageId/publish`       | promote draft → published      |
| `POST /pages/:pageId/discard-draft` | reset draft to published state |

Update `apps/api/src/mcp/tools/pages.ts`, `openapi.ts` output and
`apps/docs` accordingly.

### 4.4 Migration

The Drizzle migration adds the draft/publish columns and team-level
published/draft shared-widget settings. It preserves an existing
homepage's header/footer settings when available, seeds defaults otherwise,
and rewrites every existing published and draft layout into the canonical
locked `header → body blocks → footer` order. Existing content is treated
as published (`published_at = updated_at`), draft fields are backfilled
from their published counterparts, and reserved standard-page slugs are
normalized. The migration is idempotent at the data level: every team ends
with one shell pair and every page with exactly two shared placeholders.

---

## 5. Documents: the shared blog / docs / changelog engine

### 5.1 Schema

```ts
export const documentKinds = ["blog", "doc", "changelog"] as const;

export const documents = pgTable(
    "documents",
    {
        id: text("id").primaryKey().$defaultFn(genId),
        documentId: text("document_id")
            .notNull()
            .unique()
            .$defaultFn(() => genPublicId("doc")), // doc_…
        teamId: text("team_id")
            .notNull()
            .references(() => teams.id, { onDelete: "cascade" }),
        kind: text("kind", { enum: documentKinds }).notNull(),
        slug: text("slug").notNull(),

        // published side (public site + public API read these)
        title: text("title"),
        content: jsonb("content").$type<TextEditorContent>(), // TipTap JSON
        excerpt: text("excerpt"),
        featuredImage: jsonb("featured_image").$type<Record<string, unknown>>(),
        meta: jsonb("meta")
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),

        // draft side (workspace edits these)
        draftTitle: text("draft_title").notNull(),
        draftContent: jsonb("draft_content")
            .$type<TextEditorContent>()
            .notNull(),
        draftExcerpt: text("draft_excerpt"),
        draftFeaturedImage: jsonb("draft_featured_image").$type<
            Record<string, unknown>
        >(),
        draftMeta: jsonb("draft_meta")
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),

        authorAccountId: text("author_account_id").references(
            () => accounts.id,
            { onDelete: "set null" },
        ),
        publishedAt: timestamp("published_at"),
        createdAt: timestamp("created_at").notNull().defaultNow(),
        updatedAt: timestamp("updated_at").notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex("documents_team_kind_slug_idx").on(
            table.teamId,
            table.kind,
            table.slug,
        ),
        index("documents_team_kind_idx").on(table.teamId, table.kind),
        index("documents_published_idx").on(
            table.teamId,
            table.kind,
            table.publishedAt,
        ),
        publicIdCheck("document_id", "doc"),
    ],
);
```

Kind-specific `meta` (validated per-kind by zod in the contract, stored as
jsonb so the core engine stays generic):

| kind        | meta fields                                                                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| _all kinds_ | `seo?: { title?, description? }` — optional overrides for public metadata (§12.3)                                                        |
| `blog`      | `tags: string[]`                                                                                                                         |
| `doc`       | `sectionId: string`, `order: number` (help-center nav tree)                                                                              |
| `changelog` | `releaseDate?: "YYYY-MM-DD"` (version goes in the title; change types are `###` headings in the body) |

Help-center sections get a small companion table:

```ts
export const docSections = pgTable("doc_sections", {
    id,
    sectionId /* sec_… */,
    teamId,
    name,
    slug,
    order,
    createdAt,
    updatedAt,
});
```

Deletion/cleanup: `documents` and `doc_sections` cascade on team delete;
deleting a document (or unpublishing a `doc`) removes its `search_chunks`
rows (§6) in the same transaction.

### 5.2 Authoring flow (identical for all three kinds)

```mermaid
sequenceDiagram
    participant U as Workspace editor
    participant A as apps/api documents module
    participant DB as documents table
    participant W as search index worker

    U->>A: POST /content/documentation { title }
    A->>DB: insert (draft only, publishedAt = null)
    U->>A: PATCH /content/documentation/:id { draftContent } (autosave)
    A->>DB: update draft_* columns
    U->>A: POST /content/documentation/:id/publish
    A->>DB: copy draft_* -> published columns, stamp published_at
    A->>W: request search reindex for the team
    W->>DB: chunk + embed -> search_chunks
```

`draftContent` is a `TextEditorContent` (TipTap JSON) produced by
`@frontlit/text-editor`'s `Editor`; `emptyDoc` seeds new documents and
`normalizeTextEditorContent` sanitizes on write. `excerpt` defaults to
`truncateTextEditorContent(content)` at publish time when not set manually.

### 5.3 Contract & routes

One implementation, three surfaces. `apps/api/src/documents/queries.ts`
holds all logic (create/list/get/update/publish/discard/delete, always
`(teamId, kind)`-scoped). `packages/api-contract` exposes:

- `contract.content.articles` → `/content/articles`
- `contract.content.documentation` → `/content/documentation`
- `contract.content.documentationSections` → `/content/documentation/sections`
- `contract.content.productUpdates` → `/content/product-updates` (plus GitHub import, §8)

built from a shared `makeDocumentContract(kind, metaSchema)` factory in
`schemas/documents.ts`, so schemas stay DRY while the OpenAPI docs show
concrete, type-named endpoints. Matching MCP tools use article,
documentation-page/section, and product-update terminology via a similar
factory.

### 5.4 Public read API

Public site rendering (and any headless consumer) needs unauthenticated,
published-only reads. Add a `public` contract group, resolved by team
public id (no session/API key; rate limits, CAPTCHA and budgets per §13):

| endpoint                                                                | serves                                                                                        |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /public/resolve-host?host=`                                        | host → team resolution for `apps/sites` + TLS "ask" (§12)                                     |
| `GET /public/:teamId/settings`                                          | branding (title, subtitle, logo/favicon) + code-injection snippets for the site shell (§12.5) |
| `GET /public/:teamId/pages/:slug`                                       | published page layout for the renderer                                                        |
| `GET /public/:teamId/content/articles` / `…/articles/:slug`             | `/blog` index + post pages                                                                    |
| `GET /public/:teamId/content/documentation` / `…/documentation/:slug`   | `/docs` nav tree + documentation pages                                                        |
| `GET /public/:teamId/content/product-updates`                           | `/changelog` feed                                                                             |
| `GET /public/:teamId/sitemap`                                           | all published, robots-allowed URLs + `lastmod` — feeds sitemap.xml and RSS generation (§12.3) |
| `POST /public/:teamId/leads`                                            | email-form block submissions → queued sync to SendLit contacts (§10.2)                        |
| `POST /public/:teamId/cookie-consent`                                   | cookie banner decisions → the site's consent log (§12.5); 204                                 |
| `POST /public/:teamId/tickets`, `GET/POST …/tickets/:ticketId/messages` | help-desk submission + magic-token thread (§11)                                               |
| `POST /public/:teamId/chat`                                             | persisted chatbot conversation (§7)                                                           |

These return published fields only and never leak `draft*` columns
(enforced in the serializer next to `omitInternal`).

---

## 6. Search and retrieval (RAG)

One index serves site search, the chatbot, the help desk AI and the MCP
`search_documentation` tool. It covers everything a team publishes:
**docs, builder pages, API reference** always, plus **blog** and
**changelog** when enabled in Settings → AI. Code lives in
`apps/api/src/search/`.

### 6.1 Infrastructure

- Postgres with pgvector (`pgvector/pgvector` image). Full-text search is
  plain Postgres (`tsvector`, GIN index).
- Every AI call uses the **team's own keys**; FrontLit provides none. What a
  team gets depends on its keys:

  | Team has                        | Retrieval                                   |
  | ------------------------------- | ------------------------------------------- |
  | no AI key                       | keyword (full-text) search                  |
  | embedding key (OpenAI / Azure)  | hybrid: full-text + vectors, fused with RRF |
  | chat model key                  | + LLM reranking for chatbot/help desk answers |

  OpenAI and Azure chat keys double as embedding keys. There is no fake
  vector fallback: no key means no vectors.

### 6.2 Schema

`search_chunks` holds one row per chunk: `kind` (`doc` | `page` | `blog` |
`changelog` | `api-operation`), `source_id` (public document id, page slug
or API route), `revision_id` (immutable docs/page revision or API spec),
`source_hash`, `slug`, `title`, `heading`, `anchor`, `context`, `content`,
a generated `search_text` tsvector (title + heading weight A, content B,
context C), and a nullable `embedding vector(1536)` with `embedding_model`
(which model produced it, so a provider change re-embeds).

`search_index_requests` holds one row per team whose index needs
reconciling.

### 6.3 Indexing

Publishing anything (docs activation/purge/API reference via the docs
delivery outbox, page releases, blog/changelog publish/edit/delete) and AI
setting changes upsert a `search_index_requests` row. The search index
worker (`search/indexer.ts`) leases a team and:

1. Computes the desired sources from what is live: active docs publication
   (revision chunks), active API spec operations, active site release pages
   (skipping `robotsAllowed: false`), and published blog/changelog entries
   (respecting the per-kind toggle and `meta.indexable`).
2. Rewrites chunks only for sources whose `source_hash` changed and deletes
   sources that are no longer published.
3. Embeds chunks lacking a vector for the team's current embedding model
   (batched, budgeted via `ai_usage_daily`), or clears vectors when the key
   was removed.

Chunks are split by heading (~300 words). Builder pages produce one chunk
per block: the block title becomes the heading and its visible copy
(descriptions, FAQ items, plan features, rich text) the content; chrome,
forms, embeds, links and styling are skipped. Each chunk carries a
**context** line (kind › title › section, plus the page summary) that is
indexed and embedded with it, so a section keeps its page's meaning.

### 6.4 Retrieval

`searchContent(teamId, query, limit)`:

1. Builds a live scope (active docs revisions, active page revisions,
   active API spec, published articles). Rows outside it are never
   returned, so a lagging index can't leak unpublished content.
2. Runs full-text search (`to_tsquery` OR of the query words, prefix match
   for 3+ characters, ranked with `ts_rank_cd`) and, with an embedding key,
   vector search (cosine, floor 0.25), 30 candidates each.
3. Fuses both lists with reciprocal rank fusion (k = 60).

Results carry a public URL per kind (`/docs/…`, `/<page>`, `/blog/…`,
`/changelog#<slug>`) and, for docs, the live publication/evidence ids used
by citation checks.

The chatbot and help desk AI then **rerank** the 30 fused candidates with
the team's chatbot model (`search/rerank.ts`): one call returns the
numbers of the passages that answer the question, best first. Any failure
falls back to the fused order. Site search skips reranking.

---

## 7. Chatbot (RAG, embeddable)

### 7.1 Settings

```ts
export const chatbotSettings = pgTable("chatbot_settings", {
    id: text("id").primaryKey().$defaultFn(genId),
    teamId: text("team_id").notNull().unique()
        .references(() => teams.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    name: text("name").notNull().default("Assistant"),
    greeting: text("greeting"),
    accentColor: text("accent_color"),
    escalationEnabled: boolean("escalation_enabled").notNull().default(false),
    createdAt / updatedAt,
});
```

The chatbot's AI settings (auto-reply, handoff, and which published content it
answers from) belong to the **Web** channel, not to these settings: see §11.4.

Contract: `contract.chatbot` — `GET /chatbot` / `PATCH /chatbot`
(team-scoped), managed from the workspace settings screen. Each team's LLM
provider, encrypted credential, and per-purpose model selections are managed
at `contract.ai` (`GET` / `PUT` / `DELETE /settings/ai`) and selected via
Vercel AI SDK in
`apps/api/src/ai/`:

All generative and embedding calls run **server-side in `apps/api`** via
Vercel AI SDK Core (`ai` package) — never raw provider `fetch` from route
handlers.

| Team provider | AI SDK package                 | default model                              |
| ------------- | ------------------------------ | ------------------------------------------ |
| `openai`      | `@ai-sdk/openai`               | `gpt-4o-mini`                              |
| `azure`       | `@ai-sdk/azure`                | team Azure deployment name                 |
| `anthropic`   | `@ai-sdk/anthropic`            | `claude-haiku-5-5`                         |
| `openrouter`  | `@openrouter/ai-sdk-provider`  | `openai/gpt-4o-mini`                       |
| `bedrock`     | `@ai-sdk/amazon-bedrock`       | `global.anthropic.claude-haiku-5-5`        |
| `opencode`    | `ai-sdk-provider-opencode-sdk` | `openai/gpt-5.1`                           |
| none          | none (no generated answers)    | —                                          |

When the team's chat provider is OpenAI or Azure OpenAI, embeddings reuse that
provider's credential (and Azure resource endpoint) automatically with
`text-embedding-3-small`; no second embedding setup is shown. Teams using a
different chat provider can configure OpenAI or Azure OpenAI embeddings
separately. Without an embedding credential, search is keyword-only (§6).

Models are intentionally configured separately from credentials. A team may
select one model for the support **chatbot**, another for **grammar
correction**, and a more capable model for the **page and email builder**.
`getLanguageModel(config, purpose)` resolves the right selection, so a new
AI feature does not accidentally inherit the chatbot's model. Only the
chatbot invokes a language model today; the grammar and builder selections
are stored now for their forthcoming features.

### 7.2 Chat endpoint

`POST /public/:teamId/chat` (non-streaming; rate-limited per IP+team
**and** capped by a per-team daily token budget — §13.2):

1. Reject if chatbot disabled for the team.
2. On the first message, create an anonymous `source: "chatbot"` ticket;
   later messages provide the returned conversation id/token and append to
   that same team-scoped thread.
3. Run the inbox AI agent (`inbox-ai/completion.ts`) with bounded history
   from the persisted thread. Its only tool, `search_docs`, takes a
   standalone query the model writes (resolving follow-ups from the
   conversation, retrying with other wording when results are thin) and
   returns hybrid-search candidates reranked by the team's model (§6.4).
4. The answer must cite retrieved chunks as `[n]`; uncited answers or URLs
   not from cited evidence are replaced with a "couldn't verify" reply.
   Greetings, clarifying questions and polite refusals state no product
   facts, so the model sends them through `reply_without_sources`, without
   citations or links. It hands off by calling `hand_off`. Anything it
   writes outside these tools without a citation gets one retry.
5. Persist the bot reply and return it with cited sources and the opaque
   conversation credentials. The widget polls the magic-token thread so
   replies sent by a human agent appear in the same chat.

`POST /public/:teamId/chat/feedback` lets the visitor rate a bot answer
(thumbs up/down, stored on `ticket_messages.feedback`). A thumbs down files
the question under documentation improvements (`negative_feedback`),
alongside retrieval misses and escalations, so the team sees which
questions their content answers badly.

### 7.3 Embedding on sites

- **One loader everywhere** (details in
  [embedded-support.md](embedded-support.md) §6.3 and §6.8): a static,
  dependency-free script (`apps/sites/embed/chat.ts`, built to
  `public/embed/chat.js`, about 2 KB gzipped) with a GA-style API on
  `window.FrontLit` (`init`, `open`, `close`). It draws only the launcher;
  the chat iframe is created on open and removed on close.
- **FrontLit-hosted pages**: when `chatbotSettings.enabled`, the site layout
  inlines `FrontLit.push("init", { teamId, config })` and loads
  `/embed/chat.js` from the site's own origin after the page has loaded and
  the browser is idle. Nothing goes to the embed host until the visitor
  opens the chat.
- **Site theme**: one team-level FrontLit theme is used by every public page,
  built-in content route, shared header/footer, launcher, and chat panel. Its
  `themeId` resolves either a system theme or a team-owned custom theme, so
  colors, typography, corners, and other interactive styles remain consistent
  site-wide. An optional chatbot `accentColor` overrides the primary only.
- **Launcher variants** (workspace `/website?tab=chatbot`):
    - `bubble` — classic floating button; style: shape (circle/rounded/square),
      icon (chat/message/sparkles/bot/help), size (sm/md/lg).
    - `text_input` — bottom bar that looks like a message field; style: corner
      radius, width, placeholder. Clicking opens the same chat panel.
      Accent color is shared. Stored as `variant` + `widget_style` jsonb on
      `chatbot_settings`; exposed on the public settings payload for the site
      and the external embed loader.
- **External sites**: the snippet from embedded-support.md §6.3, loading
  `https://embed.<platform domain>/chat.js`. The embed host
  (`EMBED_ORIGIN`, routed in `apps/sites/proxy.ts`) serves only the loader,
  `/<teamId>/config` (public widget settings) and `/<teamId>/chat` (the
  React chat UI the loader iframes), so team-written page scripts never
  share an origin with the chat. It never touches `apps/web`, which stays
  fully behind auth (§12.4).

---

## 8. Changelog

Changelog entries are `documents` with `kind: "changelog"` — the whole
draft/publish/authoring stack comes for free. They are written in the editor
or drafted by an agent through MCP (`create_product_update`) and published by
a person. There is no GitHub integration for the changelog; see
[changelog-management.md](changelog-management.md) for the decision and
when to revisit it.

`/changelog` renders every published entry on one page, newest first by
`releaseDate ?? publishedAt` (`changelogDate()` in the API contract). Each entry is the anchor
`/changelog#<slug>` (`publicContentPath`), which the RSS feed at
`/changelog/rss.xml` (§12.3), JSON-LD, and AI citations all link to.
Changelog chunks carry their release ("v1.2.0: Dark mode — 2026-11-07") so
retrieval never presents an old change without its date.

---

## 9. Media & file uploads (MediaLit)

All file uploads on the platform — page-builder images, blog/doc/changelog
featured images and inline editor images, social/OG images, team logos — go
through **MediaLit**, exactly as `courselit/apps/web` does
(`services/medialit.ts`): FrontLit servers never receive file bytes.
SendLit already ported this pattern to the same Express + Drizzle + ts-rest
stack FrontLit uses, so `sendlit/apps/api/src/media/` +
`sendlit/apps/web/lib/use-medialit.ts` are the reference implementation.

### 9.1 Upload flow (presigned, direct-to-MediaLit)

```mermaid
sequenceDiagram
    participant B as Workspace (browser)
    participant A as apps/api media module
    participant M as MediaLit

    B->>A: POST /media/presigned
    A->>M: medialit.getSignature({ group: teamId })
    M-->>A: signature
    A-->>B: { signature, endpoint }
    B->>M: TUS resumable upload to endpoint/media/create/resumable (x-medialit-signature)
    M-->>B: Media header (mediaId, url, thumbnail, …)
    B->>A: POST /media { mediaLit payload }
    A->>A: insert `media` row (med_…) for the team's library
```

- The API holds the only credentials (`MEDIALIT_APIKEY`,
  `MEDIALIT_SERVER`) and wraps the `medialit` client in
  `apps/api/src/media/service.ts` — courselit's exact service surface:
  `getSignature` (with `group` = the team's internal id, MediaLit's
  per-tenant isolation, as courselit groups by `domain`), `get`, `seal`,
  `delete`.
- The browser uploads directly to MediaLit with `tus-js-client`
  (resumable, chunked, progress) via a `useMediaLit` hook copied from
  sendlit; a shared media-picker dialog (library tab + upload tab) is used
  by the page builder, the text editor's image insertion, and the SEO
  social-image fields. Upload size limits follow sendlit's
  `media-limits.ts` + `MaxUploadSizeProvider` approach.

### 9.2 Schema & endpoints

A `media` table mirrors sendlit's: public `med_` id, `mediaLitId`, `url`,
`thumbnailUrl`, file metadata (name, mime, size, dimensions), `alt`,
`caption`, team-scoped with `(teamId, mediaLitId)` unique. Media referenced
inside content (page layouts, TipTap docs) is stored as the same
`{ mediaId, url, thumbnail, … }` object shape courselit's `Media` model
uses — the `socialImage`/`featuredImage` jsonb columns in §4/§5 hold
exactly this.

Contract (`contract.media`, per §2 REST + MCP):

| endpoint                            | purpose                                                  |
| ----------------------------------- | -------------------------------------------------------- |
| `POST /media/presigned`             | short-lived MediaLit signature + endpoint                |
| `POST /media`                       | register an uploaded file in the team library            |
| `GET /media`, `GET /media/:mediaId` | browse the library (paginated, mime filter)              |
| `PATCH /media/:mediaId`             | edit `alt`/`caption`                                     |
| `DELETE /media/:mediaId`            | delete from MediaLit + library (409 if still referenced) |

MCP tools: `get_media_upload_signature`, `register_media`, `list_media`,
`get_media`, `update_media`, `delete_media` — so agents can attach images
to the content they author.

### 9.3 Lifecycle & cleanup

CourseLit's page logic (`graphql/pages/logic.ts`) diffs media on every
draft update and publish, deleting orphans from MediaLit while protecting
anything still referenced by the published layout — FrontLit adopts the
same rules in the shared pages/documents queries:

- **Draft edits**: media removed from a draft is deleted only if the
  published side doesn't still use it.
- **Publish**: media dropped from the published layout/social image is
  deleted unless the new draft still references it.
- **Entity/team deletion**: pages, documents and teams cascade their media
  cleanup (team deletion clears the whole MediaLit group).
- Private assets (future: paid downloads) would use MediaLit's
  `access: private` + `seal`; v1 content media is all `public`.

---

## 10. Email: lead capture + SendLit

The README promises email as part of the front office. The
design splits it cleanly:

- **FrontLit owns lead capture** — the page builder's existing
  `email-form` block (`packages/page-builder/src/blocks/email-form/`),
  whose `subscribeEmail()` is currently a stub explicitly "easy to swap for
  a real API call", plus a public capture endpoint.
- **SendLit owns everything email** — **all contact management happens
  internally on SendLit**: contacts, tags, segments, subscription state,
  unsubscribe handling, broadcasts, ESP integration. FrontLit stores **no
  contact data of its own** — there is no local contacts/leads table; every
  contact read or write is a REST call to SendLit. We do **not** rebuild
  any part of a bulk-email engine inside FrontLit.

Every FrontLit team gets **its own SendLit team**, 1:1, and every lead
collected through any FrontLit page is synced into that SendLit team's
contacts.

### 10.1 Integration shape: SendLit's hosted REST API only

FrontLit talks to the **hosted SendLit instance** exclusively through its
public REST API — no shared database, no imported SendLit server code, no
special backdoor. Concretely:

- A typed client built with ts-rest's `initClient` over the published
  `@sendlit/api-contract` package, wrapped in
  `apps/api/src/email/sendlit-client.ts`. FrontLit is just another
  API consumer of SendLit, subject to the same contract, versioning and
  rate limits as anyone else.
- Configuration via env: `SENDLIT_API_URL` (the hosted instance) and a
  scoped `SENDLIT_ORGANIZATION_API_KEY`.
- Per-request auth with the team-scoped API key in SendLit's
  `x-sendlit-apikey` header.
- If the SendLit instance is unreachable, FrontLit degrades gracefully:
  lead capture keeps working (submissions are queued as outbox jobs,
  §10.2) and the sync/sending paths retry; only the read-through audience
  screens are momentarily unavailable.

**Provisioning — one SendLit team per FrontLit team, eagerly.** When a
FrontLit team is created (signup or `provisioning/routes.ts`), the API
calls SendLit's `POST /provisioning/teams` with
`X-Sendlit-Provisioning-Secret`, `externalId` = the FrontLit team's public
id — idempotent find-or-create, exactly how FrontLit's own provisioning
endpoint serves _its_ consumers. The returned `apiKey` (only present on
the creating call) is stored encrypted in the `integrations` table
(`provider: "sendlit"`, its only provider). Creation-time
failures enqueue a `provision_sendlit` outbox job (§10.5). Teams created
while `SENDLIT_API_URL` is unset are skipped silently — there is no
startup backfill — so the 1:1 mapping holds only when SendLit was
configured at team-creation time, or an operator later retries a failed
job. All further calls are server-to-server with that key; the browser
and `apps/sites` never talk to SendLit directly.

### 10.2 Lead capture → SendLit contacts

SendLit is the **system of record for contacts**; FrontLit persists no
contact rows. Capture is an outbox, not a database:

1. The `email-form` widget's `subscribeEmail()` stub is replaced with
   `POST /public/:teamId/leads { email, sourcePageId, sourcePath }` —
   unauthenticated, guarded by the full public-write stack (§13.2–§13.3:
   rate limits, honeypot, Turnstile CAPTCHA, disposable-domain check).
2. The handler enqueues a **`contact_sync` job** on the Postgres outbox
   (§10.5) and returns immediately — capture never depends on SendLit
   being reachable. The worker upserts the contact via SendLit's REST API
   (`POST /contacts`, then tag endpoints) with tags `frontlit` and the
   source page slug — so email can be segmented by which page
   captured the lead. SendLit upserts by email within the team, so
   resubmits and retries are idempotent. Jobs retry with backoff and
   stop after eight failures; exhausted jobs stay `failed` in
   `outbox_jobs` and are not shown in the workspace.
3. **All contact management is read-through**: the workspace's audience
   screens are thin proxies over SendLit's contacts API — list/search
   (`GET /contacts`), detail + delivery history
   (`GET /contacts/:id`, `…/deliveries`), tag add/remove
   (`POST/DELETE /contacts/:id/tags/:tag`), deletion (GDPR erasure =
   deleting the SendLit contact). Subscription state (`subscribed`,
   `unsubscribeToken`) lives only in SendLit, which also handles
   unsubscribe links in every email it sends.
4. **Filtering & segmentation are SendLit's too**: the contact list
   adapter forwards filter conditions (tags, email, subscription state,
   signup date) as SendLit query params, and saved segments proxy
   SendLit's `/segments` CRUD via `GET/POST/PATCH/DELETE
/email/segments…`. FrontLit stores no filter or segment state.

### 10.3 Sending email

Email composition and sending ride SendLit's broadcast stack through
thin, team-scoped adapter endpoints in FrontLit's API. The workspace and
MCP clients talk only to FrontLit; the API forwards each call to the
hosted SendLit instance's REST API with the provisioned team's key:

| FrontLit endpoint                                         | hosted SendLit REST call                                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET /email` / `PATCH /email`                             | `GET/PUT /settings/general` (physical mailing address required in managed marketing footers)                  |
| `GET/PUT/DELETE /settings/esp`, `POST /settings/esp/test` | the matching SendLit default-ESP endpoints; credentials are write-only and SendLit returns only `hasPassword` |
| `GET /email/broadcasts`, `POST /email/broadcasts`         | `GET/POST /sequences` (SendLit models broadcasts as sequences, cf. its `/dashboard/broadcasts` UI)            |
| `PATCH /email/broadcasts/:id`, `POST …/:id/send`          | `PATCH /sequences/:id` + email endpoints, `POST /sequences/:id/start`                                         |
| `GET /email/broadcasts/:id/stats`                         | `GET /sequences/:id/stats`                                                                                    |

**Workspace UI: `@sendlit/email-blocks`.** All email screens in
`apps/web` are assembled from SendLit's headless component package rather
than hand-built — its components are fully controlled (`value` in,
`onChange` out, zero fetching/persistence inside), so they plug straight
into FrontLit's adapter endpoints via the existing BFF proxy:

| screen                          | email-blocks components                                                                                               | backed by adapters for                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Audience list + lead management | `ContactFilterBuilder` (filter conditions, applied-filter chips, segment picker + save/delete) over the contact table | `GET /contacts` with filter params, `/email/segments…` |
| Contact detail                  | `TagEditor` (chips, existing-tag dropdown, create-new)                                                                | `POST/DELETE /contacts/:id/tags/:tag`                  |
| Broadcast composer              | re-exported `EmailEditor`, `TemplateChooser`, `EmailPreview`                                                          | `/email/broadcasts…`                                   |
| Broadcast results               | `SequenceAnalytics`, `SubscriberList`                                                                                 | `…/stats`, `…/subscribers`                             |

The `/settings/esp` workspace screen configures the active FrontLit
team's default SendLit ESP (provider, SMTP host/port/TLS, username,
write-only password/API key, and sender identity), plus the physical
mailing address SendLit requires before sending. The browser never sees
the provisioned SendLit team key and never talks to SendLit directly:
FrontLit resolves the encrypted per-team integration key server-side and
forwards the request. Test sends also pass through FrontLit and always
require an explicit recipient.

Using the re-exported email editor (not `@frontlit/text-editor`) for
broadcast content is deliberate: broadcast bodies must round-trip
SendLit's sequence-email API and render through SendLit's outgoing-mail
pipeline, so they use SendLit's email content model. The
"`@frontlit/text-editor` everywhere" rule applies to _site_ content
(pages, blog, help, changelog), not to emails.

The audience (SendLit contacts, read-through per §10.2) surfaces in the
workspace as the standalone **Contacts** nav item (`/contacts`) —
FrontLit's lead/contact view, not nested under Email — since the
same contact list is also where leads captured via support tickets and
public-site forms show up, not just email subscribers.

Per §2: contacts, segments and email endpoints get MCP twins —
`list_contacts`, `create_contact`, `get_contact`, `delete_contact`, `add_contact_tag`,
`remove_contact_tag`, `list_segments`, `create_segment`,
`update_segment`, `delete_segment`, `get_email_settings`,
`update_email_settings`, `list_broadcasts`, `create_broadcast`,
`update_broadcast`, `send_broadcast`, `get_broadcast_stats`.

### 10.4 Self-hosted setup: one compose file, both products

FrontLit's SaaS uses the hosted SendLit instance; self-hosters get the
same architecture by running their own SendLit next to FrontLit. The
integration contract is identical either way — REST via `SENDLIT_API_URL`
— only the URL changes. `docker-compose.yml` is that two-product stack.
`docker-compose.local.yml` is the host-dev counterpart: Postgres, Redis,
and SendLit only, so `bun run dev:api` / `bun run dev:web` / `bun run dev:sites`
run on the machine.

| service          | image / build                 | notes                                                                                                                                         |
| ---------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres`       | `pgvector/pgvector:pg16`      | one server, two databases (`frontlit`, `sendlit`) created by an init script; pgvector needed only by the `frontlit` DB, harmless to the other |
| `sendlit-api`    | `codelit/sendlit-api:k3s`     | organization bootstrap + ESP credentials                                                                                                      |
| `sendlit-web`    | `sendlit/apps/web/Dockerfile` | optional — SendLit's own dashboard for power users; FrontLit's UI covers the email basics                                                     |
| `frontlit-api`   | `apps/api/Dockerfile`         | `SENDLIT_API_URL=http://sendlit-api:3001`, scoped SendLit organization key, MediaLit + embeddings keys                                        |
| `frontlit-web`   | `apps/web/Dockerfile`         | authenticated workspace                                                                                                                       |
| `frontlit-sites` | `apps/sites/Dockerfile`       | public sites (§12.2)                                                                                                                          |
| `frontlit-redis` | `redis:7-alpine`              | live-event backplane for API replicas (§10.6); optional with one replica                                                                     |

Provisioning, contact sync and broadcasts then work out of the box against
the local SendLit exactly as they do against the hosted one. The compose
file ships with a `.env.example` documenting every variable; volumes
persist postgres data as today.

### 10.5 Postgres outbox (`outbox_jobs`)

FrontLit's only background-job system is a small Postgres table plus an
in-process poll loop. There is no Redis, no Bull, no generic `jobs`
table, and no separate worker service. The same API process that serves
HTTP also drains the queue.

Document chunking uses a separate `document_index_jobs` queue (§6.3).
The SendLit outbox exists so work that **must talk to SendLit** never blocks the
request that triggered it, and so a SendLit outage does not drop that
work. Everything else that looks async (embeddings on publish, custom-
domain DNS verification, ticket-notification emails, GitHub release
import) runs inline in the request that started it. Invitation expiry
and audit-log cleanup are a separate `setTimeout` loop
(`startAuthorizationMaintenance` in `apps/api/src/team/maintenance.ts`),
not rows in this table.

```ts
export const outboxJobTypes = ["contact_sync", "provision_sendlit"] as const;
export const outboxJobStatuses = [
    "pending",
    "processing",
    "done",
    "failed",
] as const;

export const outboxJobs = pgTable(
    "outbox_jobs",
    {
        id: text("id").primaryKey().$defaultFn(genId),
        teamId: text("team_id")
            .notNull()
            .references(() => teams.id, { onDelete: "cascade" }),
        type: text("type", { enum: outboxJobTypes }).notNull(),
        payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
        status: text("status", { enum: outboxJobStatuses })
            .notNull()
            .default("pending"),
        attempts: integer("attempts").notNull().default(0),
        lastError: text("last_error"),
        nextAttemptAt: timestamp("next_attempt_at").notNull().defaultNow(),
        createdAt: timestamp("created_at").notNull().defaultNow(),
        updatedAt: timestamp("updated_at").notNull().defaultNow(),
    },
    (table) => [
        index("outbox_jobs_poll_idx").on(table.status, table.nextAttemptAt),
    ],
);
```

Code: `apps/api/src/db/schema.ts`, `apps/api/src/email/outbox.ts`,
`apps/api/src/email/worker.ts`. `startOutboxWorker()` is started from
`apps/api/src/index.ts`.

| `type`              | Enqueued when                                                                                                  | Worker does                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `contact_sync`      | `POST /public/:teamId/leads` accepts a lead (§10.2)                                                            | `POST /contacts` on SendLit, then tags `frontlit` and `source:<page>`                   |
| `provision_sendlit` | Creating a FrontLit team fails `POST /provisioning/teams` (§10.1). Not enqueued if `SENDLIT_API_URL` is unset. | Idempotent find-or-create of the SendLit team; store the team API key in `integrations` |

Lifecycle of a row:

1. Inserted as `pending`, `next_attempt_at = now()`, `attempts = 0`.
2. The worker claims the oldest ready row (`status = pending` and
   `next_attempt_at <= now()`), flipping it to `processing` with a
   compare-and-set on `status`. A second claim of the same row returns
   null. This is **not** `FOR UPDATE SKIP LOCKED`.
3. Success → `done`.
4. Failure → `pending` again, `attempts + 1`, `last_error` truncated to
   2000 chars, `next_attempt_at` pushed out by `min(2^attempts seconds,
1 hour)`.
5. After **8** failed attempts the row becomes `failed`. The worker
   never picks `failed` (or `done`) rows up again. Recovering one is an
   operator action: reset `status` to `pending`, `attempts` to 0, and
   `next_attempt_at` to now. There is no workspace UI for this.

The worker ticks every 5 seconds, then drains back-to-back while ready
jobs remain. Failed SendLit HTTP calls log `jobId`, `type`, `attempts`
and the error. `/metrics` exposes `outbox_queue_pending` and
`outbox_queue_oldest_pending_age_seconds` from a live count of `pending`
rows (§13.6).

**Ceilings, deliberately accepted.** Two API instances can race the
select-then-update claim; the loser no-ops, so work is not double-done,
but throughput does not scale with replica count the way a
`SKIP LOCKED` queue would. Exhausted jobs are silent to the team
(email/contacts screens just show "not connected to SendLit yet" when
`provision_sendlit` never stored a key). If this table ever has to carry
embeddings, domain verification, or ticket mail, promote it to a generic
`jobs` table with `FOR UPDATE SKIP LOCKED` and a workspace-visible dead
letter — do not grow the `type` enum ad hoc without that.

### 10.6 Live events (WebSocket + Redis backplane)

Agents and chat visitors get pushed **signals**, not data; clients refetch
over REST when one arrives (`apps/api/src/tickets/live.ts`,
`live-server.ts`).

- `/inbox/stream?teamId=` (admin app, `apps/web/lib/use-inbox-live.ts`):
  trusted origin + session cookie + team membership, checked on upgrade.
  Receives `inbox.updated` (`requesterMessage` set when a message needs a
  human, so the app chimes).
- `/public/stream?teamId=&ticketId=` (chat widget): any origin. The ticket
  access token is **not** in the URL (URLs land in proxy and access logs).
  The first message must be `{"type":"auth","token":"..."}`; the server
  checks it like the REST thread endpoints, then follows that ticket.
  Other messages before auth are ignored; a bad token, or no auth within
  5s, closes the socket with code 4401. Receives `ticket.updated`.
- Each API process keeps its sockets in memory by room (team / ticket).
  With `REDIS_URL` set, every publish is also sent on the Redis pub/sub
  channel `frontlit:live` as `{origin, room, key, payload}` and every
  process delivers messages from other origins to its own sockets (the
  Socket.IO Redis adapter / ActionCable pattern). Local sockets are served
  directly, so a Redis outage only stops cross-replica delivery; it never
  fails a request. Without `REDIS_URL` (one replica) nothing changes.
- On auth the visitor socket gets one `ticket.updated` at once, so the widget
  loads what it missed and knows the socket works.
- A missed signal only delays a refresh: the widget also polls, every 30s
  without a working socket and about every 5 minutes with one,
  and reloads when its tab becomes visible.

---

## 11. Help desk (support tickets)

The README's "Help Desk" leg: visitors raise support tickets and start chat
conversations from the public site; teams work both in the workspace inbox.
It deliberately composes
the stacks already defined here — docs deflection (§6), chatbot
escalation (§7), SendLit transactional email for notifications (§10) —
rather than introducing new infrastructure. Tickets (unlike email
contacts) are FrontLit's own domain data and live in FrontLit's Postgres.

### 11.1 Schema

```ts
export const tickets = pgTable("tickets", {
    id: text("id").primaryKey().$defaultFn(genId),
    ticketId: text("ticket_id").notNull().unique()
        .$defaultFn(() => genPublicId("tkt")),
    teamId: text("team_id").notNull()
        .references(() => teams.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    status: text("status",
        { enum: ["open", "pending", "resolved", "closed"] }).notNull().default("open"),
    requesterEmail: text("requester_email"), // null for anonymous chat
    requesterName: text("requester_name"),
    source: text("source",
        { enum: ["form", "chatbot", "api", "email", "discord"] }).notNull().default("form"),
    /** where the conversation happens (§11.4) */
    channel: text("channel", { enum: ["web", "email", "discord"] }).notNull(),
    // Chat apps also set connectionId, audience, externalConversationId and
    // externalUrl (§11.4).
    /** hashed secret behind the visitor's magic thread link */
    accessTokenHash: text("access_token_hash").notNull(),
    assigneeAccountId: text("assignee_account_id")
        .references(() => accounts.id, { onDelete: "set null" }),
    lastMessageAt: timestamp("last_message_at").notNull().defaultNow(),
    createdAt / updatedAt,
}, (table) => [
    index("tickets_team_status_idx").on(table.teamId, table.status, table.lastMessageAt),
    publicIdCheck("ticket_id", "tkt"),
]);

export const ticketMessages = pgTable("ticket_messages", {
    id, messageId /* tmsg_… */, teamId,
    ticketId: text("ticket_id").notNull()
        .references(() => tickets.id, { onDelete: "cascade" }),
    author: text("author", { enum: ["requester", "agent", "bot"] }).notNull(),
    authorAccountId: text("author_account_id"),   // set for agent replies
    content: jsonb("content").$type<TextEditorContent>().notNull(),
    createdAt,
});
```

Visitor-submitted text arrives as plain text and is wrapped into a
minimal `TextEditorContent` paragraph; agent replies are authored with
`@frontlit/text-editor` (site-content rule, §2 intro — tickets are not
emails; the email notification is derived from it). Ticket deletion
cascades messages; team deletion cascades everything.

### 11.2 Flows

**Submission** — three doors, one ticket/message model:

1. A new `support-form` page-builder block (sibling of `email-form`),
   pre-placed on the seeded standard **Help desk** page (`/help`, §4.2).
   Before submitting, the form runs the documentation semantic search
   (§6.4) on the typed subject and suggests matching articles — deflection
   first, ticket second.
2. **Chatbot**: `POST /public/:teamId/chat` creates a ticket on the first
   message and appends requester/bot messages on later turns. A human can
   join at any time; no separate escalation copy is required.
3. Headless consumers via the API/MCP surface (`source: "api"`).

**The visitor side** is a magic-link thread page on `apps/sites`
(`/help/tickets/:ticketId?token=…`, token checked against
`accessTokenHash` — hashing, constant-time comparison, expiry and re-issue
rules in §13.4 — `noindex`): full conversation, reply box, closed/open
state. For tickets with an email address, every agent reply triggers a
transactional email through SendLit's
REST API (`POST /emails` with `x-sendlit-apikey`, the same per-team key
from §10.1) containing the reply and the magic link — **no inbound email
parsing in v1**; visitors reply on the thread page. New requester
messages notify the team (assignee or team owner) the same way.

**The agent side** is the workspace root `/`: a unified, chronological inbox
for chatbot conversations and support tickets, with open/done filtering,
search, snooze/reopen/resolve controls, and a threaded agent reply composer.

### 11.3 Contract, tools & routes

`apps/api/src/tickets/` module, per §2 (REST + MCP twins, see matrix):
team-scoped CRUD — list (filter by status/assignee/search), get with
messages, reply, set status, assign — plus the public submission and
thread endpoints (`POST /public/:teamId/tickets`,
`GET/POST /public/:teamId/tickets/:ticketId/messages` guarded by the
magic token). The chatbot settings (§7.1) include an
`escalationEnabled` flag so teams can run the bot without the help desk
or vice versa.

### 11.4 Channels

Every conversation belongs to a channel: `web` (the chat widget), `email`
(support form, inbound email and API tickets) or `discord`. Each team has one
`channel_connections` row for Web and one for Email, created on first use, and
one for each Discord server it connects. The row holds its AI reply settings
and `content_scope`, the published content its AI answers from (null means
everything). Search enforces the scope, so the model never sees
other content.

What differs between channels lives in one table, `CHANNEL_RULES` in
`apps/api/src/channels/rules.ts`: whether AI answers in the request or from the
queue, whether "Sam has joined" is shown, when replies are emailed, and the
reply style. Code branches on those rules, not on `tickets.source`.

Settings are at `GET /channels` and `PATCH /channels/:connectionId` (MCP
`list_channels`, `update_channel`, `disconnect_channel`) and in the workspace
under **Settings → Channels**.

Chat apps share one path ([support-channels.md](support-channels.md) §7), used
by Discord:

- **In:** an adapter passes each message to `ingestChannelMessage`
  (`channels/ingest.ts`), which finds or creates the ticket and queues an AI run
  if the message should get a reply. A thread has at most one active ticket.
- **Out:** `addTicketMessage` queues bot, teammate and system messages in
  `channel_outbox`. They are sent in order for each ticket and retried up to 8
  times. Messages written in the app are never sent back to it.

Discord (`channels/discord/`) uses one bot per deployment, set with
`DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `DISCORD_BOT_TOKEN`, and is off
without them. Messages arrive over one Gateway WebSocket. A Postgres advisory
lock picks the API instance that holds it.

Two workers in `inbox-ai/worker.ts` do the queued work: one runs up to 5 AI
replies at once, never two for the same ticket, and the other sends email and
chat app messages.

---

## 12. Domains, settings, public sites & the workspace

Two Next.js apps with strictly separated concerns:

| app          | audience                                         | auth                                                |
| ------------ | ------------------------------------------------ | --------------------------------------------------- |
| `apps/web`   | team members (inbox, builder, editors, settings) | **every product page behind auth**                  |
| `apps/sites` | the teams' visitors (published sites)            | fully public, tenant resolved from the request host |

### 12.1 Team URLs & custom domains

Every team is reachable at:

1. **Default subdomain** — `<subdomain>.<PLATFORM_SITE_DOMAIN>` (e.g.
   `acme.frontlit.app`), available only after a team member deliberately
   claims a unique `subdomain` in Domain settings. It is never derived from a
   person's email or the initially generated team name.
2. **Custom domain** — one per team. Attaching an apex (`example.com`) or
   `www.example.com` attaches both halves of the pair; any other host
   (`docs.example.com`) is attached alone. Each host is verified
   independently and the team picks which one is **primary** (defaults to the
   one they typed).

FrontLit has one deliberately strong invariant: **one team is one website**.
All authored content, public settings, support, email state and hosts
belong directly to that team; there is no intermediate `sites` resource. A
new team's public site is inactive until its subdomain is claimed.

The **canonical host** is the verified primary custom host, else the other
verified custom host, else the subdomain. Every other known host
301-redirects there, keeping path and query. The team can opt out of the
subdomain redirect (`redirectSubdomain = false`) so the subdomain keeps
serving with canonical tags pointing at the custom host and `noindex`.

| Custom domain           | Subdomain host                 | Custom hosts                   | Canonical          |
| ----------------------- | ------------------------------ | ------------------------------ | ------------------ |
| none / pending / failed | serves                         | 404                            | subdomain          |
| one host verified       | 301 (or serves, if opted out)  | verified serves, other 301s    | the verified host  |
| both verified           | 301 (or serves, if opted out)  | primary serves, other 301s     | primary            |

A pending half of a pair whose sibling is verified still resolves (and so
redirects): the shared TXT already proves the zone belongs to the team.

Schema — the TXT token lives on `teams`; each host is a `custom_domains` row:

```ts
// teams
subdomain: text("subdomain").unique(), // null until setup; then <subdomain>.<PLATFORM_SITE_DOMAIN>
redirectSubdomain: boolean("redirect_subdomain").notNull().default(true),
hideFromSearch: boolean("hide_from_search").notNull().default(true), // pre-launch, see §12.3
blockAiTraining: boolean("block_ai_training").notNull().default(true), // robots.txt, see §12.3
customDomainVerificationToken: text("custom_domain_verification_token"), // shared by the pair
customDomainTxtSatisfied: boolean("custom_domain_txt_satisfied"),

// custom_domains
hostname: text("hostname").notNull().unique(), // lowercased
primary: boolean("primary").notNull().default(false),
status: text("status", { enum: ["pending", "verified", "failed"] }),
routingSatisfied: boolean("routing_satisfied"),
verifiedAt: timestamp("verified_at"),
```

`subdomain` is just the environment-independent label (for example,
`acme`), never the full hostname. It starts as `null`, so signup cannot
accidentally make a site live. At runtime the API builds
`<subdomain>.<PLATFORM_SITE_DOMAIN>`, so the same database works for
`acme.localhost`, `acme.frontlit.test` and `acme.frontlit.app`.

Host-related deployment configuration has one owner:

```env
# apps/api only
PLATFORM_SITE_DOMAIN=frontlit.app
CUSTOM_DOMAIN_CNAME_TARGET=sites.frontlit.app
# optional: require this A set for apex hosts
# CUSTOM_DOMAIN_A_RECORDS=203.0.113.10,203.0.113.11
```

`apps/sites` forwards the normalized full `Host` and needs neither setting.
It only knows how to contact the API. `PLATFORM_SITE_DOMAIN` classifies a
host and extracts the label; it is not stored with the team and is not part
of the eventual `teams.subdomain = <label>` query.

Attach/verify flow (module `apps/api/src/domains/`):

1. `POST /domain/custom { hostname }` — validates shape, rejects hosts under
   `<PLATFORM_SITE_DOMAIN>` itself and hosts (or their pair) already claimed
   by another team, stores both hosts as `pending` + one verification token.
2. Team adds DNS records (shown in the workspace): per host,
   `CNAME → <CUSTOM_DOMAIN_CNAME_TARGET>` for `www`/subdomains and
   `A → <CUSTOM_DOMAIN_A_RECORDS>`
   for the apex; plus one `TXT _frontlit-verify.<apex> = <token>`.
3. `POST /domain/custom/verify` checks the TXT once and each host's routing
   record separately; a host flips to `verified` when the TXT and its own
   routing pass (re-runnable from the workspace; not queued on the §10.5
   outbox). If only one record is configured the other host stays pending
   and the workspace shows a warning while the verified host serves.
4. `PATCH /domain/custom/primary { hostname }` picks the canonical host;
   `PATCH /domain/subdomain-redirect { redirectSubdomain }` keeps the
   subdomain serving instead of redirecting;
   `PATCH /domain/search-visibility { hideFromSearch?, blockAiTraining? }`
   hides the site from search engines and blocks or allows AI training
   crawlers (§12.3). The first verified custom domain turns hiding off.

**Redirect domains** keep an old host's links working after a move, e.g.
docs that used to live on `docs.example.com`. A team can add any number;
each serves nothing and only 301-redirects to the canonical host. The
`redirect_domains` row holds the hostname, a `pathPrefix` put in front of
every path (`/docs`: `docs.example.com/cli` → `example.com/docs/cli`) and
`rules`, exact old paths sent elsewhere first (`/api/uploadMedia` →
`/docs/api/upload-media`, trailing slash ignored, the request query kept
unless the rule has its own). Each host proves ownership with its own
`TXT _frontlit-verify.<host>` token plus the usual routing record, so it
can sit in any zone; it redirects only once both pass. A hostname is either
a custom or a redirect domain, never both, and belongs to one team.

TLS: terminate at the edge with on-demand certificates (Caddy on-demand TLS
or the hosting platform's domains API, e.g. Vercel). The on-demand `ask`
endpoint (`GET /public/tls-ask?domain=…`) uses the same host authority as
`GET /public/resolve-host`, so every host that serves *or redirects* —
including the other half of a verified pair and a verified redirect
domain — gets a certificate.

Per §2, everything here is REST + MCP (see matrix): `get_domain_settings`,
`set_team_subdomain`, `set_subdomain_redirect`, `attach_custom_domain`,
`set_primary_custom_domain`, `verify_custom_domain`, `remove_custom_domain`,
`add_redirect_domain`, `update_redirect_domain`, `verify_redirect_domain`,
`remove_redirect_domain`.

### 12.2 Public site delivery (`apps/sites`)

A dedicated Next.js app serving all tenants' published sites. Middleware
normalizes the request `Host` (including a local-development port) and sends
the complete hostname to `GET /public/resolve-host`. The API is the sole host
authority: it performs an exact custom-host match or recognizes
`*.<PLATFORM_SITE_DOMAIN>`, extracts the one-label subdomain and queries
`teams.subdomain`, and answers `{ teamId, canonicalHost, redirect }`
(plus `redirectTo { pathPrefix, rules }` for a redirect domain, which the
middleware applies to the path before redirecting).
`apps/sites` has no domain-suffix configuration of its own,
which prevents configuration drift. It caches the result briefly,
deletes those cache keys when the API's domain-change webhook lists
`invalidateHosts`, and either 301-redirects to the canonical host (keeping
path, query, the forwarded scheme and any dev port) or rewrites to
`/sites/[teamId]/…`. The resolver also supplies the canonical host to the
rewritten request for SEO.

| route                                 | renders                                                             |
| ------------------------------------- | ------------------------------------------------------------------- |
| `/[[...slug]]`                        | published page layout via `@frontlit/page-builder` renderer         |
| `/blog`, `/blog/[slug]`               | blog index block / post page (`TextRenderer`)                       |
| `/docs`, `/docs/[slug]`               | documentation: section nav + search / doc page with heading anchors |
| `/help`, `/help/tickets/[ticketId]`   | help desk: support form page / magic-link ticket thread (`noindex`) |
| `/changelog`                          | changelog feed                                                      |
| `/sitemap.xml`, `/robots.txt`         | per-tenant crawler plumbing (§12.3)                                 |
| `/blog/rss.xml`, `/changelog/rss.xml` | RSS feeds (§12.3)                                                   |
| `/embed/chat.js`                      | static chat loader (§7.3); the chat iframe lives on the embed host  |

All public pages, docs included, are cached inside FrontLit (Next.js
Cache Components, with separate shell and content tags per team, shared
through Redis when several replicas run) and invalidated on publish and on
domain changes through outbox-delivered, signed webhooks from the API. A
CDN or HTTP cache in front is optional and vendor-neutral. Crawlers always
receive fully server-rendered HTML. The full caching, invalidation and
page-weight design is in [`site-delivery.md`](site-delivery.md). SEO is a
first-class concern of this app; see §12.3.

### 12.3 SEO

Modeled on CourseLit's multi-tenant SEO implementation
(`courselit/apps/web/app/layout.tsx` and the `generateMetadata` functions
in `(with-layout)/page.tsx`, `(with-layout)/p/[id]/page.tsx` and
`(with-layout)/blog/[slug]/[id]/layout.tsx`), adapted to `apps/sites`.
The page's SEO data (§4: `title`, `description`, `socialImage`,
`robotsAllowed` — edited as drafts, promoted on publish) is the single
source of truth for everything crawlers see. Only **published** values are
ever emitted; `draft*` fields never reach `apps/sites` (the public read
API strips them, §5.4).

**Layered `generateMetadata`, CourseLit-style:**

- The **root layout** resolves the tenant (CourseLit does it per-request
  from the host via `getAddressFromHeaders(headers)`; `apps/sites` uses
  the middleware's resolved team) and emits site-wide defaults from team
  settings (`team_settings`, §12.5) — branding `title`, `subtitle` as
  description, `logo` as default OG/Twitter image, favicon `icons` from
  the logo, plus `generator: "FrontLit"` / `applicationName`. The root
  layout also mounts the team's snippets with `InjectedCode` behind the
  cookie banner (`SiteConsent`, §12.5), mirroring CourseLit's
  `home-page-layout.tsx`.
- **Each public route** implements its own `generateMetadata`, composing
  with the parent exactly like CourseLit's product pages:
  `` title: `${page.title} | ${(await parent)?.title?.absolute}` ``, and
  overriding `description`, `openGraph` and `twitter` (title, description,
  `images: [{ url, alt }]`) per page.
- **Fallback chains** follow CourseLit's precedence so metadata is never
  empty: title = page `title` → entity title → page `name` → site title;
  image = page `socialImage` → entity `featuredImage` → team logo;
  description = page `description` → entity excerpt → site subtitle.
- **Robots**: `robots: { index: page.robotsAllowed }` per route, exactly
  as CourseLit's page routes do; robots-disallowed pages are also excluded
  from the sitemap.

Document-backed routes (blog posts, docs, changelog) plug their
published fields into the same chains — `title`, `excerpt`,
`featuredImage` — the mirror of how CourseLit's blog layout uses the
product's `title`/`featuredImage` with the site logo as fallback — plus
`publishedAt`/`updatedAt` as `article:published_time`/`article:modified_time`
and optional `meta.seo = { title?, description? }` overrides.

**Default OG image** — when no social/featured image or logo is set, a
default OG image is generated with `next/og` (team name + page title) so
shares never render bare.

#### Canonical, sitemap, robots.txt, JSON-LD & RSS

CourseLit stops at metadata — it has none of these — so this part is new
build, not adaptation. All of it lives in `apps/sites`. Because the
middleware rewrites every host to `/sites/[teamId]/…` (§12.2), the
Next.js single-file conventions (`app/sitemap.ts`, `app/robots.ts`) don't
fit a multi-tenant app; these are plain **route handlers** under the tenant
segment instead:

| file (under `app/sites/[teamId]/`) | serves                   |
| ---------------------------------- | ------------------------ |
| `sitemap.xml/route.ts`             | per-tenant sitemap       |
| `robots.txt/route.ts`              | per-tenant robots policy |
| `blog/rss.xml/route.ts`            | blog feed                |
| `changelog/rss.xml/route.ts`       | changelog feed           |

**Canonical** — every route's `generateMetadata` sets
`alternates.canonical` to `https://<canonical-host>/<path>` (path without
query strings), and `openGraph.url` to the same URL where the route sets
Open Graph. The canonical host is the verified primary custom host (§12.1);
other hosts 301 there, so crawlers see exactly one canonical URL per
resource.

**Sitemap** — **fully auto-generated; never authored or curated.** The
sitemap is derived entirely from what is published: the API assembles it
straight from the `pages` and `documents` tables via one cached call,
`GET /public/:teamId/sitemap` (§5.4) — every published, robots-allowed URL
with its `lastmod`: pages (by slug), blog posts, docs (grouped under
their sections), and `/changelog` itself (`lastmod` = latest published
entry). The route handler renders `<urlset>` with absolute URLs on the
**canonical host** and `lastmod` from `publishedAt`/`updatedAt`.

It stays fresh automatically: publish, unpublish, delete, slug edits and
custom-domain verification/removal all invalidate the sitemap's cache tag through the
same signed revalidation webhook that refreshes pages (§12.2) — there is no
"regenerate sitemap" button, no cron, and nothing for the team (or the
workspace) to manage. Draft-only, unpublished and robots-disallowed
content never appears; unpublished/deleted URLs themselves 404.

**robots.txt** — generated per host by `buildRobotsTxt` from
`@frontlit/site-seo`:

```
User-agent: *
Allow: /
Disallow: /embed/

# AI search crawlers
User-agent: OAI-SearchBot
User-agent: Claude-SearchBot
User-agent: PerplexityBot
…
Allow: /
Disallow: /embed/

# AI training crawlers
User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Google-Extended
…
Disallow: /

Sitemap: https://<canonical-host>/sitemap.xml
```

AI search crawlers are always allowed by name, so the site can be read and
cited in AI answers. The AI training group appears only while the team's
`blockAiTraining` is on (the default; Domain page → Search engines). The
crawler lists live in `@frontlit/site-seo` and are shared with the CourseLit
storefront.

It is served on every host that does not redirect; the sitemap itself
always lists canonical URLs.

**Search visibility** — `resolve-host` returns the team's `hideFromSearch`
flag and the proxy marks each request:

- **Hidden** (pre-launch; on for new sites, off once a custom domain is
  first verified or when the team turns it off): every response is
  `noindex` (meta tag + `X-Robots-Tag`), robots.txt is
  `User-agent: *` / `Disallow: /` and the sitemap is empty.
- **Non-canonical host that serves** (the subdomain with
  `redirectSubdomain` off): `noindex` with canonical tags pointing at the
  canonical host; robots.txt and sitemap stay as above.

**JSON-LD** — a small `JsonLd` server component renders
`<script type="application/ld+json">` (serialized with `<` escaped to
`\u003c` to prevent script injection from user-authored titles) from typed
builder functions in `@frontlit/site-seo` (`packages/site-seo`, shared with
the CourseLit storefront):

| route     | schema.org type                  | fed by                                                                                |
| --------- | -------------------------------- | ------------------------------------------------------------------------------------- |
| homepage  | `Organization` + `WebSite`       | team name, logo, canonical host                                                       |
| blog post | `BlogPosting`                    | published `title`, `excerpt`, `featuredImage`, `publishedAt`/`updatedAt`, author name |
| doc       | `TechArticle` + `BreadcrumbList` | doc fields + section → doc trail                                                      |
| changelog | `WebPage` + `ItemList`           | published entries (name + URL)                                                        |

**RSS** — the feed handlers reuse the public Content API (`…/content/articles`,
`…/content/product-updates`, ordered by `publishedAt`, capped at the 50 newest) and
render RSS 2.0 with `Content-Type: application/rss+xml`. Item
`description` = `excerpt`; full HTML body via `content:encoded`, rendered
server-side from the published TipTap JSON with `@frontlit/text-editor`'s
static renderer. `/blog` and `/changelog` advertise their feeds with
`<link rel="alternate" type="application/rss+xml">` (Next
`alternates.types`) in their page heads.

### 12.4 Workspace (`apps/web`) — everything behind auth

`apps/web` follows the pattern proven in `sendlit/apps/web`:

- **Auth gate in layouts**: `requireAuth()` (`lib/server-auth.ts` — checks
  the server session, `redirect("/login")` otherwise) is awaited in the
  `(workspace)`, builder and editor layouts. The authed root `/` is the
  unified chat/support inbox. Every page route lives under a gated layout;
  there is no public page surface in `apps/web`.
- **Infrastructure entry points**: `/login` establishes the session;
  `app/api/auth/[...path]` is the Better Auth handler,
  `app/api/proxy/[...path]` is the BFF, and `app/api/team/switch` updates
  the selected-team cookie. They retain their protocol-specific policies.
  The proxy forwards only the httpOnly session cookie and selected team id
  upstream, where the API revalidates auth and membership. There are no
  unauthenticated product pages in `apps/web`.
- **App shell**: shadcn sidebar layout as in sendlit — `SidebarProvider` +
  `AppSidebar` + `SidebarInset` with a `SidebarTrigger` header
  (`components/workspace/app-sidebar.tsx`). Nav is a single unlabeled
  group rather than sendlit's content/engage/library split: **Inbox** (`/`,
  with a live count of conversations waiting on the team),
  **Website**, **Content**, Email and Contacts. Content contains Articles,
  Documentation, and Product updates as permission-aware views. The
  sidebar footer holds **Account** (`/teams` — team rename/
  delete + API keys; frontlit has no separate personal-profile surface
  yet, so this doubles as workspace settings), **Media library**
  (`/media`), and a collapsible **Settings** group
  (`components/ui/collapsible` + `SidebarMenuSub`) nesting Branding,
  Domain, Code injection and Chatbot. A `details`/`summary` team
  switcher lives in the header and an account dropdown (avatar, name/
  email, sign out) sits below the footer nav, both matching sendlit's
  native-disclosure pattern instead of a Radix dropdown. `Banner` is
  used inline for account/team-load errors and connection-state notices
  (e.g. "not connected to SendLit yet").
- **Contacts (`/contacts`)**: FrontLit's leads/contacts view — a
  read-through over SendLit contacts (§10.2/§10.3), reusing the exact
  same `listContacts`/`createContact`/`deleteContact` calls as the Email
  page's audience section used to. FrontLit stores no contact rows of
  its own; there is deliberately no separate `users`/`leads` table, to
  avoid a second, drifting source of truth for the same data SendLit
  already owns.
- **Workspace routes**: `/content?type=articles|documentation|product-updates`
  is the unified content workspace; `/media`, `/email`, `/contacts`,
  `/settings/branding`, `/settings/code-injection` (§12.5), and
  `/settings/domain` (subdomain,
  custom domain attach/verify wizard, canonical-domain explanation, live DNS
  status), `/settings/chatbot`, plus `/editor/content/:type/:documentId` and
  `/editor/pages/:pageId` wrapping `@frontlit/text-editor` or
  `@frontlit/page-builder`
  with autosave, a shared `EditorToolbar` (publish/discard-draft/status
  badge) and per-type fields — mirroring sendlit's `editor/*`
  full-screen editor layout.

### 12.5 Team settings: branding, code injection & shared page shell

Per-team site-wide settings, modeled on CourseLit's `SiteInfo`
(`courselit/packages/common-models/src/site-info.ts`: `title`, `subtitle`,
`logo`), minus its payment/commerce fields, which FrontLit doesn't need.
Instead of CourseLit's two code injection fields, FrontLit keeps a list of
code snippets, like Wix's "Custom code":

```ts
export const teamSettings = pgTable("team_settings", {
    id: text("id").primaryKey().$defaultFn(genId),
    teamId: text("team_id").notNull().unique()
        .references(() => teams.id, { onDelete: "cascade" }),
    // branding
    title: text("title"),                 // site name
    subtitle: text("subtitle"),           // tagline / default description
    logo: jsonb("logo").$type<Record<string, unknown>>(),   // Media shape (§9.2)
    // code snippets: [{ id, name, code, location: "head" | "body", category }]
    codeSnippets: jsonb("code_snippets").$type<StoredCodeSnippet[]>().notNull().default([]),
    // page shell: exactly one header and footer per team
    sharedWidgets: jsonb("shared_widgets")
        .$type<SharedWidgetsRow>().notNull().default(DEFAULT_SHARED_WIDGETS),
    draftSharedWidgets: jsonb("draft_shared_widgets")
        .$type<SharedWidgetsRow>().notNull().default(DEFAULT_SHARED_WIDGETS),
    createdAt / updatedAt,
});
```

**Shared page shell** keeps navigation consistent across the whole public
site. `sharedWidgets` is the published header/footer pair and
`draftSharedWidgets` is its editable draft. Page layouts store only locked
`shared: true` placeholders; `apps/api/src/pages/shared-widgets.ts`
hydrates them on reads, extracts validated settings on writes, and rejects
missing or duplicate shell blocks. Publishing any page promotes the team
draft pair atomically with that page. Consequently a header/footer edit is
authored once, cannot be deleted or moved out of the first/last positions,
and becomes visible on every published page together.

**Branding** feeds everything site-wide, replacing the loose "team
settings" references in §12.3: `title` is the `<title>` template suffix
and JSON-LD `Organization` name; `subtitle` is the fallback meta
description; `logo` (a MediaLit `Media` object picked with the §9 media
dialog) is the default OG/Twitter image, the JSON-LD logo, the chat
widget avatar — **and the favicon**: the public layout emits
`icons: { icon: logo.file }` exactly as CourseLit's layouts do
(`icons.icon` falling back to `/favicon.ico`). No settings = sensible
defaults from the team name.

**Code snippets** let a team add third-party code (analytics, chat tools,
pixels) to their public site. Each snippet has a name, free-form HTML, a
location (`head` or `body`) and one cookie consent category; the list
(at most 30; names up to 100 characters; code up to 16 KB) is injected in
order, **only** on the team's `apps/sites` pages — never in the workspace —
by `InjectedCode` from `@frontlit/page-builder/consent` (parses each
snippet, re-creates `<script>` elements with attributes copied so the
browser actually executes them, appends into `document.head`/`body`).
`PATCH /settings` and `update_team_settings` replace the whole list; the
server assigns `snip_…` ids to new snippets.

Each snippet waits, under the site's cookie banner (`ConsentProvider`),
until the visitor accepts its category (`necessary` runs at once); markup
tagged `type="text/plain" data-category="…"` waits for its own category.
The banner (on by default) lists only the categories in use, with the
names of the snippets that wait for each as its "Services used"; its
text, per-category descriptions and privacy policy link are editable on
the same screen. The banner speaks the
page's language (`/<locale>/…` or the default language): its built-in
labels come in the seven site languages (`apps/sites/lib/consent-locale.ts`),
and the owner's text is per language (`cookieBanner` for the default
language, `cookieBannerLocalized` for translations, like the localized
header and footer); a language without its own text uses the built-in text
in that language. The policy link is one value. `revision` is one counter
per site, bumped by the server whenever what the banner shows in any
language changes (including adding or removing a site language); each
revision's snapshot of every language's text is kept in
`cookie_consent_revisions`, so visitors are asked again. Every decision is
logged in `cookie_consent_log` (consent ID, revision, categories, action,
language, anonymized IP, truncated user agent) through the public
`POST /public/:teamId/cookie-consent` (30 per 10 minutes per IP and site),
kept 12 months by the hourly maintenance job, and readable by the owner
only (`GET /settings/cookie-consents`, MCP `list_cookie_consents`, and a
lookup box on the code injection screen). The site adds a "Cookie
settings" footer link (`#cookie-settings`) while the banner is on. The
consent cookie is `site_consent` (`__Host-` over HTTPS). Our own chat
loader and RUM beacon store nothing before the visitor interacts, so they
aren't gated. See docs/cookie-consent.md §10.

Security posture (reconciling with §13.4's CSP): code snippets are _by
design_ arbitrary script on the team's **own** site — the same trust
model as CourseLit and every site builder. Containment, not
sanitization:

- Editing them requires the team **owner** role (not mere members), and
  writes are audit-logged.
- The strict default CSP applies to tenants without injection; saving a
  non-empty snippet switches that tenant's site to a relaxed
  `script-src` (the setting is per-tenant, so one team's scripts never
  run on another's site — host isolation does the heavy lifting).
- Snippets never render on ticket thread pages (§11.2, they contain
  visitor PII) nor inside the chat embed iframe.
- Stored verbatim (no lossy sanitization that would break legit
  snippets), size-capped (30 snippets, 16 KB of code each).

Contract: `GET /settings` / `PATCH /settings` (team-scoped; SendLit's
`/settings/general` shape as precedent) + MCP twins `get_team_settings`,
`update_team_settings` (§2 matrix). The generic settings payload excludes
the internal shared-widget columns; those move only through page
draft/publish operations. `apps/sites` reads public settings through
`GET /public/:teamId/settings`, which returns branding, the code
snippets and the cookie banner (they're public by nature — they ship in
the page HTML) but nothing else. Changing code snippets or the banner is
owner-only.

---

## 13. Security, abuse prevention & scale

Cross-cutting requirements for every feature above. Nothing here is
optional hardening — each public endpoint ships **with** its protections
in the same milestone (§15), not retrofitted later.

### 13.1 Threat model, briefly

The dangerous surface is `/public/*`: unauthenticated, reachable from any
tenant's site, and — for chat — spending real money (LLM + embedding
tokens) per request. Secondary surfaces: webhook handlers (signed but
internet-facing), the MCP server (agent-driven writes), and user-authored
content rendered on public pages (stored XSS).

### 13.2 Rate limiting (layered, per endpoint class)

All limits enforced in `apps/api` with `express-rate-limit` (already a
dependency) backed by a **Postgres/`rate-limit` store, not the default
in-memory store** — the API must stay correct when horizontally scaled.
Keys combine IP and team so one tenant's traffic (or attacker) can't
exhaust another's budget:

| endpoint class                            | key                                         | default limit                                                                                              | on breach                        |
| ----------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Public reads (pages/content/sitemap)      | IP                                          | generous (≈300/min) — mostly absorbed by site cache                                                        | 429                              |
| Lead capture, ticket submission           | IP+team **and** team-global                 | strict (≈5/min/IP, ≈100/day/team-global)                                                                   | 429 + CAPTCHA escalation (§13.3) |
| Ticket thread reads/replies (magic token) | token+IP                                    | moderate (≈30/min)                                                                                         | 429                              |
| Chat (`POST /public/:teamId/chat`)        | IP+team **and** per-team daily token budget | ≈10 msg/min/IP; team budget caps LLM spend (tracked in a `usage_counters` table, checked before each call) | 429 / "budget exhausted" event   |
| Docs search                               | IP+team                                     | ≈60/min (embeds one query per call)                                                                        | 429                              |
| Authed API (session or API key)           | API key / account                           | ≈600/min                                                                                                   | 429                              |
| Webhooks                                  | source + signature                          | ≈60/min                                                                                                    | 429                              |

`apps/sites` and the embed iframe pass the visitor's IP upstream via
`X-Forwarded-For` (trusted only from known proxy hops — Express
`trust proxy` configured explicitly, never `true`).

### 13.3 CAPTCHA & anti-spam on public writes

Every unauthenticated **write** (`/leads`, `/tickets`, ticket-thread
replies) gets three stacked defenses:

1. **Honeypot field + minimum-fill-time check** (bots fail both silently
   — the API returns success but drops the submission, so bots don't
   learn).
2. **CAPTCHA — Cloudflare Turnstile** (invisible/managed mode, so humans
   almost never see a challenge): the `email-form` and `support-form`
   blocks embed the Turnstile widget; the API verifies the token
   server-side (`TURNSTILE_SECRET_KEY`) before accepting. Site key is
   FrontLit-global, not per-team — zero tenant setup. Self-hosters can
   set `CAPTCHA_PROVIDER=none` to fall back to honeypot-only.

The hosted sign-in page is guarded the same way when `TURNSTILE_SITE_KEY`
is also set: it renders the widget, and Better Auth's `captcha` plugin
verifies the token on the request that emails a sign-in code
(`/email-otp/send-verification-otp`). Entering the code is not gated — it
already proves control of the inbox. Tokens must come from the API's host.
3. **Escalation**: when the rate limiter flags an IP (or the team-global
   daily cap nears), the endpoints flip from invisible to interactive
   challenge for that key.

Disposable-email domains are rejected on lead capture (small deny-list,
same approach the ESP world uses); ticket submission accepts them (real
users may write from anywhere) but tags the ticket for review.

### 13.4 Tokens, secrets & tenant isolation

- **Magic ticket links** (§11): 32-byte random token, stored as SHA-256
  hash, compared constant-time, **expires 30 days after the ticket
  closes**; every requester email re-sends a fresh link. Thread pages are
  `noindex` and excluded from sitemaps.
- **Secrets at rest**: SendLit API keys and GitHub tokens in
  `integrations.config` are encrypted with AES-256-GCM under a dedicated
  `INTEGRATIONS_ENCRYPTION_KEY` env var (not the DB password); rotation =
  re-encrypt migration.
- **Tenant isolation is structural**: every queries-layer function takes
  `teamId` as its first argument and every table carries `team_id` — no
  query can be written without scoping. `search_chunks` retrieval
  filters `team_id` **before** the vector search; the public serializer
  strip-list (`draft*`, `teamId`, internal ids) is a shared helper with a
  unit test enumerating every schema's columns, so adding a column
  without classifying it fails CI.
- **Prompt-injection containment** (chat): visitor turns are wrapped in
  `<visitor_message>` (untrusted data); retrieved chunks live in
  `<help_article>` blocks. Instructions force a support-only scope for the
  team, refuse general inference / jailbreaks / prompt extraction, and
  still allow a polite no-docs reply (with `escalate`) when retrieval is
  empty — the bot is never a free open chat endpoint. System prompt also
  forbids tool use/URL fetching
  (there are none to call); answers cite only `/docs/*` URLs from the
  retrieved set, never model-generated links; response length capped.
- **XSS**: user-authored content is never rendered as raw HTML — TipTap
  JSON goes through the static renderer's node whitelist
  (`normalizeTextEditorContent` on write, typed renderer on read), JSON-LD
  escapes `<` (§12.3), and `apps/sites` sets a strict CSP
  (`script-src 'self'` + the Turnstile origin; the chat iframe is
  sandboxed) — relaxed per-tenant only when the team opts into code
  injection, with the containment rules of §12.5. Link `href`s in
  authored content are protocol-whitelisted (`https`, `mailto`) at
  normalize time.
- **Webhooks & internal calls**: ISR revalidation and GitHub webhooks are
  HMAC-signed with per-purpose secrets and include timestamps (±5 min
  replay window). `GET /public/resolve-host` only answers for hosts it
  knows — it is also the TLS issuance gate (§12.1), so unknown hosts can't
  mint certificates.
- **SSRF**: the GitHub/SendLit clients only call pinned base URLs from
  env, and custom-domain verification does DNS lookups, not HTTP fetches.
  The one exception is the address of an MCP server a team connects. Every
  request to it, its sign-in included, goes through `safeFetch`
  (`apps/api/src/mcp-connections/safe-fetch.ts`), which reaches only public
  addresses over HTTPS (mcp-connections.md §10).

### 13.5 Scale posture

What keeps the design boring under load, and the known ceilings:

- **Reads scale in `apps/sites`**: the built-in page and data cache
  (tag-invalidated on publish, shared through Redis across replicas)
  means public traffic mostly never reaches the API, with or without a
  CDN. An optional edge cache adds `stale-if-error`, so sites stay up
  through API or database outages ([`site-delivery.md`](site-delivery.md)).
  The hot uncacheable paths are chat and search, which are rate-limited
  and budget-capped by design (§13.2).
- **The Postgres outbox** (§10.5) is the only job queue: two SendLit
  job types, claimed by an in-process poller with compare-and-set (not
  `FOR UPDATE SKIP LOCKED`). Multiple API instances will not double-
  process a row, but they also will not share the queue efficiently.
  Exhausted jobs stay `failed` with no workspace surfacing. If volume
  ever outgrows this table, promote the module — callers already go
  through `enqueueOutboxJob`.
- **pgvector ceiling**: per-team HNSW search over a shared index degrades
  if one tenant's corpus dwarfs others (HNSW + filter = post-filtering).
  Fine for help-doc corpora (hundreds of chunks/team); if a ceiling is
  hit, the escape hatches are partial indexes per large tenant or
  IVFFlat — schema unchanged.
- **Host resolution** is one indexed lookup, cached in `apps/sites` with
  short TTL + event invalidation (in Redis when `REDIS_URL` is set, so
  invalidation reaches every replica); a stampede on cache expiry
  collapses into one upstream call per host (request coalescing in the
  middleware helper).
- **Postgres growth**: `search_chunks` and `ticket_messages` are the
  only unbounded-ish tables; both are team-scoped and prunable
  (chunks are regenerable derived data; closed-ticket retention is a
  policy knob). `usage_counters` rows are date-bucketed and swept.

### 13.6 Operability

- **Structured logs** via the existing `pino` (§2 modules already use
  `services/log.ts`) with `teamId` + request id on every line; queue
  jobs log attempt counts.
- **Metrics that matter**: rate-limit hits, CAPTCHA failures, queue depth
    - oldest-pending age, chat token spend per team, webhook signature
      failures, `resolve-host` cache hit rate. Exposed via a `/metrics`
      endpoint (Prometheus format) on the API, not public.
- **Backups/restore**: pg_dump schedule + MediaLit holds media (restore =
  DB + env secrets); document chunks rebuild from documents via a
  re-embed maintenance script.

---

## 14. Testing (vitest, both apps)

The repo adopts SendLit's vitest setup wholesale — same stack, same
patterns, proven on the sibling codebase (`sendlit/apps/api/vitest.config.ts`,
`sendlit/apps/web/vitest.config.ts`, `sendlit/apps/api/src/test/{db,setup}.ts`).
Per-workspace configs, colocated `*.test.ts` files, `bun run test` fans out
via `bun run --workspaces --if-present test` (the root script already does this).

### 14.1 `apps/api` — real Postgres semantics via PGlite

- `vitest.config.ts`: `environment: "node"`, `include: ["src/**/*.test.ts"]`,
  `setupFiles: ["src/test/setup.ts"]`, file-parallel but in-file
  sequential, generous timeouts — verbatim from sendlit (WASM postgres
  startup dominates, so each file boots one instance).
- `src/test/db.ts` — sendlit's `makeTestDb()` pattern: an in-memory
  **PGlite** instance with the real drizzle migrations applied, injected
  by mocking `db/client` per test file. Tests exercise actual unique
  indexes, CHECK constraints (`publicIdCheck`!), FK cascades and jsonb
  semantics instead of mocked query builders — which is precisely what
  the draft/publish copies, slug uniqueness, and cascade-cleanup rules in
  this doc need. Plus `truncateAll()` (FK-safe, called in `beforeEach`)
  and a `seed()` helper for the minimal account→team graph.
- **pgvector in tests**: PGlite ships the `vector` extension, so chunk
  storage and `searchContent` ordering are testable in-memory
  (`new PGlite({ extensions: { vector } })` + the same
  `CREATE EXTENSION` migration). No Docker in unit tests.
- `src/test/setup.ts` seeds required env (`INTEGRATIONS_ENCRYPTION_KEY`,
  `SENDLIT_API_URL`, `TURNSTILE_SECRET_KEY=test…`) before app modules
  load, as sendlit does for its secrets.
- **External services are mocked at the client seam**, never the
  network: `email/sendlit-client.ts`, `media/service.ts` (MediaLit),
  the embeddings provider, and the GitHub client are single modules by
  design (§9–§10), so `vi.mock` on each covers every consumer.
  Deterministic fake embeddings (hash → vector) keep retrieval tests
  stable.
- What gets tested where, mirroring sendlit's spread (`queries.test.ts`,
  `mcp/tools/tools.test.ts`, `mcp/routes.test.ts`): every module's
  queries logic (draft/publish state machine, publish-side media
  diffing, outbox claim/retry/`failed` transitions (§10.5), domain
  verification state, ticket token hashing/expiry), MCP tools against the same PGlite
  db (parity §2 makes this cheap — same functions under both adapters),
  and route-level tests for auth/team-scoping/rate-limit/CAPTCHA
  rejection paths.

### 14.2 `apps/web` (and `apps/sites`) — node-env unit tests

- `vitest.config.ts` per app: `environment: "node"`, the `@` alias, and
  `include: ["app/**/*.test.ts", "lib/**/*.test.ts"]` — sendlit's config
  verbatim.
- Coverage targets what sendlit proves is worth testing at this layer:
  the BFF proxy route (cookie/team-header forwarding and response passthrough
  — sendlit's `app/api/proxy/[...path]/route.test.ts` is the template),
  `lib/` helpers (`login-url`, `server-session`, token/cookie handling),
  and `apps/sites`' pure logic — host→team resolution + rewrite
  decisions, SEO metadata fallback chains (§12.3), sitemap/RSS/JSON-LD
  builders, magic-token page guards. These are plain functions by
  design, so they need no browser emulation.
- Component/UI testing is deliberately out of scope for v1 (sendlit
  ships none); the page-builder and email-blocks packages carry their
  own suites upstream. If UI tests become necessary, they slot in as a
  separate `environment: "jsdom"` project without touching this setup.

### 14.3 Rules

- Tests are part of every milestone's definition of done (§15) — a
  module PR without tests for its queries logic is incomplete.
- Tests colocate with the code (`src/<module>/queries.test.ts`), never
  in a parallel tree.
- CI runs `bun run test` + `bun run typecheck`; both gate
  merges.

---

## 15. Delivery sequence

Each milestone's definition of done includes the full API surface from §2
(contract schemas, REST routes, regenerated OpenAPI, MCP tools registered
in `registerAllTools`, `apps/docs` REST reference updates), **the §13
protections for any public endpoint it introduces** (rate limits, CAPTCHA
on public writes, budgets on LLM-spending paths), and **§14 vitest
coverage** for its queries logic and tools. Security and tests ship with
the feature, not in a later pass.

0. **Test harness** — vitest configs in `apps/api` + `apps/web` (and
   `apps/sites`), PGlite `test/db.ts` + `setup.ts` ported
   from sendlit, wired into root `bun run test` and CI. _(Tiny; lands before
   or with milestone 1 so every subsequent module arrives tested.)_

1. **Pages draft/publish** — schema + migration, PATCH→draft semantics,
   publish/discard endpoints + `publish_page`/`discard_page_draft` tools,
   standard-page seeding, builder wiring. _(Everything else reuses this
   pattern.)_
2. **Media library (MediaLit)** — media module ported from sendlit
   (service, `media` table, presigned + library routes/tools), `useMediaLit`
   hook + shared media-picker dialog, courselit-style orphan cleanup wired
   into pages draft/publish. _(Blocks featured images and editor uploads in
   3+.)_
3. **Content engine** — `documents` table, typed contract + MCP tool
   facades, unified Content workspace/editor, and a FrontLit content-feed
   loader through the generic page-builder data-slot mechanism for public
   `/blog`, `/docs`, and `/changelog` pages.
4. **Documentation behavior** — sections + doc routes/tools, pgvector
   image + extension, chunking/embedding worker, search endpoint +
   `search_documentation` tool.
5. **Chatbot** — settings routes/tools, persisted RAG chat endpoint
   (public widget only; no MCP ask twin yet), widget + embed loader.
6. **Product-update behavior** — update routes/tools, RSS.
7. **Email** — eager per-team SendLit provisioning with
   `provision_sendlit` retry on the §10.5 outbox, typed REST client
   (`@sendlit/api-contract`), public capture endpoint wired into the
   `email-form` block, `contact_sync` outbox job, contact/segment
   read-through + broadcast adapter routes/tools, `/email`
   assembled from `@sendlit/email-blocks`, docker-compose grown to boot
   both products (§10.4).
8. **Help desk** — `tickets` + `ticket_messages` tables, tickets
   routes/tools, `support-form` block + `/help` standard page, magic-link
   thread page, SendLit transactional notifications, chatbot escalation,
   unified root `/` inbox. _(Needs 4 for deflection, 7 for
   notifications.)_
9. **Domains, settings & public sites** — one-team-one-website `teams`
   domain columns (`subdomain` plus one optional custom domain), domain
   routes/tools, `team_settings` (branding +
   code injection, §12.5) with `CodeInjector`, `resolve-host` endpoint,
   `apps/sites` scaffold with host middleware + canonical-host propagation, SEO plumbing
   (§12.3: `generateMetadata` from page SEO data + branding, canonical,
   robots.txt, sitemap, JSON-LD, default OG images), workspace domain +
   branding + code-injection settings. _(Can start in parallel with 3–6;
   blog/docs/changelog public routes land in `apps/sites` as their
   milestones complete.)_
10. **Hardening & operability** — verification pass over §13 (load-test
    the public endpoints, abuse-test CAPTCHA escalation, restore drill),
    `/metrics` endpoint + dashboards, ISR revalidation webhook, RSS feeds,
    docs site updates.

## 16. Open questions

1. TLS for custom domains: Caddy on-demand TLS in front of `apps/sites`, or
   the hosting platform's domains API (e.g. Vercel)? Decides who answers
   the `resolve-host` "ask" during certificate issuance.
2. Embeddings/LLM providers: OpenAI-only initially, or provider-agnostic via
   the `ai` SDK from the start?
3. Should blog `tags` be first-class (own table) for tag pages, or jsonb
   until the UI needs tag browsing?
4. Changelog markdown→TipTap conversion: acceptable to depend on a markdown
   parser in `apps/api`, or should the converter live in
   `@frontlit/text-editor`?
5. Email double opt-in: FrontLit-side confirmation email before the
   lead syncs to SendLit, or rely on SendLit-side confirmation once it
   grows the feature? Affects where the confirmation template lives.
6. Should `@sendlit/api-contract` be consumed as a published npm package or
   via a git dependency until it's published? (FrontLit must not import
   SendLit server code either way — REST only.)
