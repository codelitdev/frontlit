# Docs Internationalization (i18n) — Proposal

Status: PRD, 2026-12-03. Phase 1 implemented in PR #297 (see §5 for the phasing). Phase 2 (AI translation and retrieval quality) not started.  
Scope: Let a team write and publish its documentation in more than one language.  
Related: [`docs-management.md`](docs-management.md) (§14 lists "Multilingual content and navigation" as later scope; §6 defers non-Latin URL policy to this work).

## 1. Problem

A team has one docs area at `/docs`. It is written in one language, which is
assumed to be English everywhere: `<html lang="en">`, `to_tsvector('english', …)`
in search, and hardcoded chrome strings such as "On this page" and "More".
Teams with users in other languages cannot publish translated docs, and their
customers cannot search docs or ask the chatbot in their own language.

## 2. How other docs tools do it

| Tool | Source layout | URL | Missing translation |
| --- | --- | --- | --- |
| Docusaurus | Parallel tree `i18n/<locale>/…/current/` | `/<locale>/docs/…` | Falls back to default-locale content |
| Fumadocs / Nextra | Suffix `page.fr.mdx` or folder `fr/` (configurable) | `/<locale>/docs/…` | Falls back or 404, configurable |
| Mintlify | Folder per language; each language has its own nav in `docs.json` | `/<locale>/…` | Page is absent from that language's nav |
| GitBook | A separate space per language, grouped as variants | Per-variant path | Not applicable (separate spaces) |
| Starlight (Astro) | Folder per locale `docs/fr/…` | `/<locale>/…` | Default-locale content with a "not translated" notice |
| VitePress | Folder per locale `fr/…` | `/<locale>/…` | 404 |
| Hugo, MkDocs (`mkdocs-static-i18n`) | Suffix `page.fr.md` **or** folder, both supported | `/<locale>/…` | Configurable |

Other conventions they share:

- Config keys are `defaultLocale` and `locales` (Docusaurus, Starlight,
  Next.js, Fumadocs `defaultLanguage`/`languages`).
- Locale codes are BCP 47 tags with the usual casing (`pt-BR`, `zh-CN`).
- A translation may have its own slug (Docusaurus, Hugo, Mintlify), while
  pairing with its source by file path.
- Custom heading IDs use `{#id}` (Docusaurus, Hugo, MkDocs, VitePress).
- Internal links are relative file links, `[Inbox](./inbox.md)`, resolved to
  the target page's URL at build time (Docusaurus, Fumadocs, Starlight,
  VitePress, Hugo, MkDocs). They also work when browsing the repository on
  GitHub. FrontLit rejects them today (D13).

**Our rule:** where a pattern is established, follow it so teams can move
from these tools to FrontLit and back with file moves, not rewrites.
FrontLit-only concepts (`_sections.json`, the API, MCP, publication) may
follow their own design.

The tools above agree on three things: a page in another language is a separate file,
pages are paired across languages by path, and the locale goes in the URL.

## 3. Proposal in one paragraph

A team picks a **default locale** and a list of **extra locales** in its docs
settings. Each translation is its own `documents` row, with its own draft,
revisions and publication state. It is linked to the default-locale page it
translates. A translation uses its source page's route under a locale
prefix (`/docs/getting-started` → `/fr/docs/getting-started`), unless it sets
its own slug. In Git a translation lives either in a locale folder
(`fr/getting-started.md`) or next to its source with a suffix
(`getting-started.fr.md`). Both are established conventions, and FrontLit
accepts both. Sections and ordering still come from the default-locale
pages. A locale's
navigation lists every default-locale page. Pages with no translation show the
default-locale content with an "not translated yet" notice.

## 4. Decisions

### D1. Locales are configured per team

`documentation_settings` gains:

```ts
defaultLocale: text("default_locale").notNull().default("en"),
locales: jsonb("locales").$type<string[]>().notNull().default([]), // extra locales, e.g. ["fr", "pt-BR"]
```

Codes are BCP 47 tags in their usual casing (`fr`, `de`, `pt-BR`, `zh-CN`),
validated against a fixed allowlist. Input matches case-insensitively, so
`pt-br` and `pt_BR` are accepted. Config, `<html lang>` and hreflang use the
canonical form. URL segments, folders and file suffixes use the lowercase
form (`/pt-br/docs`, `docs/pt-br/`, `x.pt-br.md`), matching the docs slug
policy and common URL practice (Microsoft Learn, Starlight). Matching is
case-insensitive there too, so a ported `docs/pt-BR/` folder works as is.
Common aliases from other tools map to an allowlisted code (`zh-Hans` →
`zh-CN`). The allowlist also carries the display name, the
Postgres text-search config (D7), and the chrome-string dictionary (D8).
Removing a locale unpublishes its translations on the next publication but
keeps them as drafts. For Git-owned docs these settings come from the
repository instead (D6).

### D2. A translation is a document linked to its source

`documents` gains two nullable columns, used only for `kind = 'doc'`:

```ts
locale: text("locale"),                 // null = the team's default locale
translationOf: text("translation_of"),  // source page's public documentId; null on default-locale pages
```

- Add a unique index on `(team_id, translation_of, locale)` where
  `translation_of is not null`.
- Default-locale pages keep `locale = null`, so existing docs need no data migration.
- A translation cannot have translations. Its source must be a default-locale page.
- Deleting a source page deletes its translations, with a confirmation that
  lists them.

Separate rows let translations reuse the existing draft, revision,
publication, membership, chunk and Git file machinery. Code that treats every
`doc` row as a navigable page must still learn about locales; §6 lists it.
`documentation_memberships` gains a nullable `locale` (null = default), and
its route index becomes unique on `(publication, coalesce(locale, ''), route)`.
A translation that reuses its source's slug therefore has the same `route`
in another locale. `(publication, document)` stays unique.

### D3. Routes: locale prefix at the root, `/<locale>/docs/…`

```text
/docs/getting-started           default locale (no prefix)
/fr/docs/getting-started        French translation
/fr/docs                        French docs feed
/fr/docs/collections/setup      French section listing
/fr/docs/getting-started.md     French Markdown export
```

- This is the industry-standard shape: Docusaurus, Fumadocs, Nextra and
  Mintlify all put the locale first, and the default locale has no prefix.
  It also means ported sites keep their localized URLs without redirects. If
  pages, the header and the footer are localized later, they fit under the
  same prefix without another URL change.
- A translation's route is `/<locale>/docs/` plus its slug. By default
  that is the source page's slug. A translation may set its own slug, as
  Docusaurus, Hugo and Mintlify allow: `/fr/docs/demarrage`. Pairing comes
  from `translationOf`, not from the slug. The language switcher, hreflang
  and link localization use the pairing, and slugs follow the existing
  ASCII policy. Route uniqueness applies within each locale, and fallback
  routes (D4) count: a French slug may not equal the slug of another source
  page, because `/fr/docs/<that slug>` already shows that page's fallback.
  When a translation has its own slug, `/fr/docs/<source slug>` redirects
  (308) to it, so the switcher, old links and link localization never land
  on the English fallback for a page that is translated.
- **Only docs are localized under the prefix.** `/<locale>` and any
  non-docs path under it (`/fr`, `/fr/pricing`, `/fr/blog/x`) redirect with
  307 to the default-locale URL (`/`, `/pricing`, `/blog/x`). The site header
  and footer stay in the default language on localized docs pages.
- **Locale codes are reserved page slugs.** Every code on the allowlist
  (`fr`, `de`, `es`, `pt-br`, `ja`, `zh-cn`, in lowercase URL form, and `en` when it is not the
  default) joins `isReservedPageSlug` in `api-contract`. Page-builder and
  Git page imports then reject them with the existing `RESERVED_ROUTE`
  diagnostic. Reserving the whole allowlist, not just a team's enabled
  locales, means enabling a language can never collide with an existing
  page. Docs slugs are unaffected: a docs page may still be `/docs/fr-faq`
  or `/docs/fr/intro`.
- Routing: the sites host rewrite maps `/<locale>/docs/*` to the existing
  docs routes with the locale as a parameter. Passing the locale through
  the rewrite also lets the root layout set `<html lang>` (D8).

### D4. Missing translations fall back to the default locale

On `/fr/docs/<slug>`, when no French translation is published, render the
default-locale page in the French chrome. Show a notice: "This page is not
available in Français yet." Set `canonical` to the default-locale URL, add
`noindex`, and leave the page out of `hreflang` and the sitemap. This keeps
the French navigation complete, so readers never hit a dead end. The
alternative, hiding untranslated pages from the nav, leaves partially
translated docs with holes.

### D5. Navigation and sections come from the default locale

- Sections, membership and order are owned by default-locale pages.
  Translations cannot move pages between sections or reorder them.
- A localized nav uses the translation's `nav_title` or title where one
  exists, and the default-locale text otherwise.
- Section names gain per-locale labels: `doc_sections.labels jsonb` of type
  `{ [locale]: string }`, and the same `labels` field per entry in `_sections.json`.
- The published navigation snapshot stores localized labels, so one
  publication still serves every locale consistently.

### D6. Git: folder per locale or file suffix, both supported

Both layouts are established, and tools split between them: folders
(Docusaurus, Mintlify, Starlight, VitePress, Nextra 4) and suffixes
(Fumadocs' default, Hugo, MkDocs, Nextra 2/3). Hugo, MkDocs and Fumadocs
support both. FrontLit accepts both, so a ported repository keeps its layout:

```text
Folder layout                     Suffix layout
docs/                             docs/
  _sections.json                    _sections.json
  getting-started.md                getting-started.md
  support/inbox.md                  getting-started.fr.md
  fr/                               support/inbox.md
    getting-started.md              support/inbox.fr.md
    support/inbox.md
```

- **The repository declares the locales** for Git-owned docs. Git is
  canonical, and an offline checker or a coding agent must be able to tell
  from the files alone what is a translation. `_sections.json` gains
  `"defaultLocale": "en"` and `"locales": ["fr", "de"]`, using the key
  names Docusaurus, Starlight and Next.js use. Its section entries gain
  `labels` (D5). The docs settings show the Git-declared locales
  read-only. Editor-owned docs keep the settings from D1.
- **Pairing.** A file is a translation only when its locale is declared:
  - **Folder:** a top-level folder named after a declared locale
    (`fr/`) is that locale's tree, not a section. `fr/support/inbox.md`
    pairs with `support/inbox.md`, and its section comes from the mirrored
    path.
  - **Suffix:** `<name>.<locale>.md` pairs with `<name>.md` in the same folder.
  - A repository may mix the layouts, but one page cannot be translated
    twice into the same locale (`DUPLICATE_TRANSLATION`).
  - Undeclared codes change nothing: `fr/` stays a section and `x.fr.md`
    stays an ordinary file, so existing repositories keep their meaning.
  - A translation without a source file fails validation with
    `ORPHAN_TRANSLATION`. Docusaurus and Mintlify allow translation-only
    pages; when porting, the skill reports them (D11).
- **Frontmatter.** A translation may set `title`, `description`,
  `nav_title`, `slug`, `published`, `indexable` and `featured_image`.
  `nav_order` on a translation is ignored with a warning, not an error,
  because order comes from the source. Ported files often still carry it.
- **Links.** Translators can leave internal links unchanged. A link to a
  default-locale route (`/docs/inbox#set-up-email`) from a French page is
  localized at render time: to the French translation's route if it is
  published, otherwise to the default route. This is how Docusaurus treats
  absolute links in a locale build. Links that already include the locale
  (`/fr/docs/inbox`, common in ported content) are accepted as written.
  Relative file links (`./inbox.md`) follow D13 and are localized the same
  way.
- **Heading IDs.** Anchors come from heading text, so translating
  `## Set up email` changes `#set-up-email`, and links from other pages would
  break. A translated heading keeps the source anchor with the standard
  `{#id}` syntax: `## Configurer l'e-mail {#set-up-email}`. Validation checks
  a link's anchor against the page it actually lands on: the translation if
  it is published, otherwise the source. This needs explicit heading IDs in
  the Markdown and TipTap conversion; today they don't exist. The editor adds
  them automatically when it creates a translation from a copy. Porting maps
  Fumadocs' `[#id]` to `{#id}`.
- **Proposals and adoption.** The editor writes new translations, and the
  editor-to-Git adoption PR exports them, using the layout the repository
  already uses. A repository with no translations yet gets the folder layout,
  the more common of the two.

### D7. Search and AI answers are locale-aware

**Phase 1 minimum.** Translations are published in phase 1, so the index must
already tell languages apart. Otherwise French chunks would show up in English
search results and chatbot citations. Phase 1 adds a `locale` column to
`search_chunks` (null = default) and filters every query to one locale: the
page's locale for site search, and the default locale for the chatbot and help
desk. French readers can search French pages, using English stemming, which
is imperfect but works. Everything below is phase 2.

- `search_chunks` gains `locale` and a `ts_config regconfig` column. The
  generated `search_text` uses `to_tsvector(ts_config, …)` instead of
  hardcoded `'english'`. The query side uses the same config. CJK locales
  use `'simple'`.
- Site search on `/fr/docs/*` searches French chunks first. If there are too
  few hits, it adds default-locale chunks.
- Chatbot and help-desk suggestions retrieve from the reader's locale (page
  locale, or the detected language of the question) plus the default locale,
  and answer in the reader's language. Citations link to the localized route
  when a translation exists. Embeddings (`text-embedding-3-small`) are
  multilingual, so vector retrieval across languages works with no changes.
- Fallback pages (D4) are not indexed a second time.

### D8. Site chrome and SEO

- Built-in strings in `themed-docs.tsx`, `docs-tree.ts` and search ("On this
  page", "More", "Search", "Previous", "Next", the fallback notice) move to a
  small dictionary for each allowlisted locale. These are FrontLit's strings,
  not the team's.
- Add a language switcher to the docs header, built from `page-builder`
  primitives per AGENTS.md. It links to the same slug in each locale.
- Article metadata emits `alternates.languages` (hreflang) for every published
  translation plus `x-default`. `sitemap.xml` lists translated routes with
  their alternates.
- `<html lang>` comes from the locale that the host rewrite passes (D3),
  instead of the hardcoded `"en"` in `app/layout.tsx`.
- `/fr/docs/<slug>.md` and agent-markdown work through the same route
  resolution. `llms.txt` lists default-locale pages and links
  to one file per locale (`/llms/<locale>.txt`) with that locale's docs and
  pages.

### D9. Authoring: web editor, REST and MCP

The web editor, REST API and MCP tools share services and validation
(`docs-management.md` §13), so they share one set of rules. Each surface only
decides how to present those rules.

#### D9.1 Rules shared by every surface

1. **A translation is an ordinary documentation page.** It has its own
   `documentId` and `draftVersion`, and its own draft, preview, revisions,
   discard, publish and delete. Every existing endpoint and tool works on it
   unchanged, including surgical `edit_documentation_page` edits and
   stale-draft checks. Editing a translation and its source at the same time
   never conflicts, because they are separate rows.
2. **Some fields are owned by the source page.** `sectionId`, `order` and
   `gitSourcePath` can only be set on the source page. Sending them for a
   translation returns `422` with diagnostic `TRANSLATION_FIELD_OWNED_BY_SOURCE`.
   A translation owns `title`, `excerpt`, body, `featuredImage` (screenshots
   are often localized), `indexable`, and an optional `slug` (D3; empty means
   the source slug). Responses still include the inherited
   route and section, read-only, so clients can display them.
3. **Creating a translation** requires `translationOf` (the source
   `documentId`) and an enabled `locale`. The source must be a default-locale
   page. If a translation for that locale already exists, the request returns
   `409 TRANSLATION_EXISTS` with the existing `documentId`, so callers can
   retry safely. The body is optional. When omitted, the draft starts as a
   copy of the source page's published content, or its draft if it was never
   published.
4. **The source records what was translated.** Each translation stores
   `translatedFromRevisionId`, the source's published revision when the
   translation was created or last marked current. It is set on create and
   updated only when the caller asks (`markCurrent: true` on update, or the
   "Mark as up to date" action in the editor). A typo fix in a translation must
   not hide that the source has moved on. A translation is **outdated** when
   the source's active published revision differs from `translatedFromRevisionId`.
   For Git-owned docs the importer sets it, without frontmatter or GitHub API
   calls. When a translation file's `blobSha` changes in an import, the
   translation is set to current against the source's revision in that same
   import. Editing a translation file in Git counts as "brought up to date".
   That matches what a translator does in a PR.
5. **Publishing rules.**
   - A translation can be published only when its source is published, or is
     published in the same publication. Otherwise validation fails with
     `TRANSLATION_SOURCE_NOT_PUBLISHED`.
   - Unpublishing or deleting a source page also removes its translations from
     the publication. Deleting it also deletes them. The confirmation lists
     the affected translations.
   - Changing the source's slug or section moves every translation with it at
     publication. No edit to the translations is needed.
   - Translators often finish 30 pages and publish them together.
     `publish_documentation_changes` already publishes many drafts at once.

#### D9.2 Web editor

**Docs list (`documentation-view.tsx`).** The tree keeps one row per source
page, so it never fills up with duplicate rows. With extra locales enabled:

- Each row gets compact locale chips: `FR ✓`, `DE draft`, `ES –`, `PT ⚠`
  (outdated). Clicking a chip opens that translation, or offers to create it
  if it is missing.
- A **language filter** in the toolbar (`All languages`, `English`,
  `Français` and so on). Choosing a non-default language turns the list into a
  translation worklist. Rows show translated titles, and untranslated rows are
  marked *Not translated* with an *Add translation* action. New filters show
  *Missing* and *Outdated*.
- The publish/review dialog groups selected drafts by language, so "publish
  all French drafts" is a single selection.
- "New doc" always creates a default-locale page. Translations are created
  from a source page, never on their own.

**Page editor (`documentation-editor.tsx`).** Translations reuse the same
editor with these changes:

- A **language switcher** in the header, next to the section context label,
  lists the default language and every enabled locale with its status. Picking
  a locale goes to that translation's editor URL. For a missing locale it
  opens the *Add translation* dialog.
- **Add translation dialog**: choose the language, then *Start from a copy of
  English* (default) or *Start blank*. *Translate with AI* is added in phase 2
  and creates a draft for review, never publishing on its own.
- **Translation settings panel**: the section and Git path fields are
  replaced by a read-only line: "Section *Setup*. Set on the English page."
  with a link to it. The slug field stays, with prefix `/fr/docs/`. It is
  blank by default, showing the source slug as a placeholder, and is
  optional. Title, description, featured image and the search toggle stay
  editable.
- An **outdated banner** appears when the source has changed since the
  translation: "The English page changed since this translation. *View
  changes* · *Mark as up to date*". *View changes* reuses the existing
  revision history and diff view on the source page, comparing
  `translatedFromRevisionId` with the current revision.
- **Source reference**: a *Show English* toggle opens the source's published
  content read-only beside the editor, for side-by-side translation. It is
  useful but not required for phase 1.
- Deleting a source page lists the translations that will be deleted with it.

**Docs settings.** A new *Languages* card holds the default language (editable
only while there are no translations, see §8 decision 2) and the list of
extra languages, each with its translated/total count. Removing a language
warns that its translations will be unpublished and kept as drafts.

**Sections.** The add/rename section dialog gets an optional label for each
enabled language. Blank labels fall back to the default name.

**Git-owned docs.** Nothing new. A translation draft saved in the editor
creates a proposal like any other draft. Its file path is derived in the
repository's layout (`fr/getting-started.md` or `getting-started.fr.md`,
D6) and shown read-only.
Moving editor-owned docs to Git (the reviewed adoption PR,
`docs-management.md` §21.5) writes each translation in the folder layout
(D6), and writes `defaultLocale`, `locales` and section `labels` into
`_sections.json`.

#### D9.3 REST API

There are no new resources. The existing `/content/documentation` endpoints
get a few new fields:

| Endpoint | Change |
| --- | --- |
| `POST /content/documentation` | Optional `translationOf` + `locale`. Rule 3 applies; `409 TRANSLATION_EXISTS` returns `{ documentId }`. |
| `PATCH /content/documentation/:id` | Rule 2 applies to translations. New optional `markCurrent: boolean`. |
| `GET /content/documentation/:id` | Adds `locale` (null = default), `translationOf`, `outdated`, `translatedFromRevisionId`. A source page also returns `translations: { [locale]: { documentId, status, outdated } }`. |
| `GET /content/documentation` | New `locale` query, defaulting to the default locale, so existing clients see no duplicates. `locale=fr` lists French translations. New `needsTranslation=fr` lists source pages whose French translation is missing or outdated: the worklist. |
| `GET/PATCH /content/documentation/settings` | Adds `defaultLocale` and `locales`. |
| `POST/PATCH /content/documentation/sections` | Adds `labels: { [locale]: string }`. |
| `GET /content/documentation/search` | Optional `locale`. |
| Public `by-slug`, `snapshot`, `sections`, `search` | Optional `locale`; `by-slug` returns the fallback flag (D4). |

We considered a nested resource, `/content/documentation/:id/translations/:locale`,
and rejected it. It would duplicate update, publish, discard and delete for
one address. `translationOf` on create, the `translations` map on read, and
`409 TRANSLATION_EXISTS` cover the same addressing needs.

#### D9.4 MCP

MCP clients are LLMs that can translate themselves. The tools only need to
make the worklist and the workflow obvious. They don't need server-side AI
translation. The tools mirror REST:

- `create_documentation_page`: `translationOf` and `locale` inputs. The
  description says: "To translate a page, read the source with
  `get_documentation_page`, then create the translation with the translated
  Markdown. Do not set section or order on a translation; set `slug` only
  for a localized URL."
- `list_documentation_pages`: `locale` and `needsTranslation` inputs. Each
  summary includes `locale` and, for source pages, a `translations` map.
- `get_documentation_page`: returns `locale`, `translationOf`, `outdated`, and
  the `translations` map, so one read tells an agent where a page stands in
  every language.
- `update_documentation_page`: `markCurrent` input. Its description says to
  set it only after the whole translation has been brought in line with the
  current source.
- `edit_documentation_page`: unchanged. It is the right tool to update an
  outdated translation section by section.
- `get_documentation_settings` / `update_documentation_settings`: locales
  and the team's *Translation instructions* (D12). Agents must follow the
  instructions so their translations match what the in-app AI produces.
- `create_documentation_page` / `update_documentation_page` (phase 2, with
  D12): an optional `machineTranslated: true` input. Agents set it on text they wrote, which
  puts the page in the editor's *Unreviewed* filter for a person to check,
  the same as an in-app AI translation.
- Section tools: `labels`.
- Errors use the existing structured diagnostics, so an agent can recover from
  `TRANSLATION_FIELD_OWNED_BY_SOURCE` or `TRANSLATION_EXISTS` without help.

A typical agent loop, "translate missing French docs":
`list_documentation_pages(needsTranslation: "fr")` → for each page,
`get_documentation_page` → `create_documentation_page(translationOf, locale: "fr", markdown)`,
or `edit_documentation_page` plus `markCurrent` if it is outdated →
one `publish_documentation_changes` with all draft versions.

For Git-owned docs, agents should write translation files in the repository's layout (D6) and open a PR.
The `frontlit-docs` skill gets both file layouts, the frontmatter rules
from D6, and this loop.

### D10. Keeping translations fresh

Outdated translations are the main long-term problem with translated docs.
Detection ships in phase 1 because it is cheap and agents need it. AI updates
ship in phase 2.

- Editor, REST and MCP: `translatedFromRevisionId` compared with the source's
  active revision.
- Git: the importer rule in D9.1 rule 4 on the server. The skill's local
  check compares the last commits that touched each file (D11). The two can
  disagree briefly before a merge, and the server is authoritative.

When the source changes, the translation shows as **outdated** in the docs
list, the language switcher and the API responses. Optionally the public page shows a soft "the English version
was updated more recently" notice. The AI action re-translates only the
changed sections of an outdated page and produces a draft for review.

### D11. `frontlit-docs` skill changes (frontlit-skills repo)

The skill is how coding agents author Git docs, and its bundled checker runs
before the PR check. Without changes, the checker reports every
`*.fr.md` file as `INVALID_SLUG` (a dot in the default route), treats a
`fr/` folder as a section, and rejects relative file links. Agents would
not know the layouts, frontmatter limits or anchor rule either. The changes ship
in the same release as phase 1. Shipping them earlier would teach agents a
format the importer rejects.

| File | Change |
| --- | --- |
| `SKILL.md` | New workflow **2c. Translating docs**: read `locales` from `_sections.json`, or ask the user and add them. Detect the layout in use (folder or suffix; folder for a new setup) and keep it. Build the worklist: source pages with no translation file, and outdated ones (source file has a later commit than its translation). Translate, run the checker, open one PR per language. The PR description lists translated, updated and still-missing pages. Add an MCP branch for editor-owned docs that points to `references/mcp.md`. If MCP is connected, read the team's translation instructions from `get_documentation_settings` and follow them in both modes. |
| `references/format.md` | Folder and suffix layouts and pairing; `defaultLocale`, `locales` and section `labels` in `_sections.json`; locale-code casing; translation frontmatter (own `slug` allowed, `nav_order` ignored); links (unchanged or already localized); `{#id}` heading IDs. Links section rewritten for D13: relative file links are the recommended form, `/docs/<slug>` still works; drop "Do not link to `.md` files". |
| `references/writing.md` | A translation section: <br>• Translate prose, titles, descriptions, `nav_title`, image `alt` text and Callout/Tab titles. <br>• Never translate code, identifiers, CLI flags, URLs, frontmatter keys or component names and props. <br>• Use the product's localized UI labels if it has them, otherwise the English labels. <br>• Keep the same block structure and heading order as the source, so citations and anchors line up. <br>• Keep each source anchor with `{#id}`. |
| `references/porting.md` | Keep the source's layout: <br>• Suffix tools (Fumadocs dot parser, Nextra 2/3, Hugo, MkDocs): `x.<locale>.mdx` → `x.<locale>.md`. <br>• Folder tools (Mintlify, Starlight, VitePress, Nextra 4, Fumadocs dir parser): `<locale>/x` stays `<locale>/x`. <br>• Docusaurus: `i18n/<locale>/docusaurus-plugin-content-docs/current/x.md` → `<locale>/x.md`; translated sidebar labels from `current.json` → section `labels`. <br>• Mintlify `navigation.languages`: the default language's tree wins, and pages that exist only in another language are reported. <br>• Locale config → `defaultLocale`/`locales` in `_sections.json`; aliases such as `zh-Hans` → allowlisted codes. <br>• Fumadocs `[#id]` → `{#id}`. <br>• Relative file links stay as they are (D13), with `.mdx` changed to `.md` to match the converted files; links to files outside the docs folder are rewritten to routes or external URLs. <br>• GitBook language spaces → one source space plus the folder layout. <br>Localized URLs already match FrontLit's `/<locale>/docs/x`, so they need no redirects unless the slug changed. |
| `references/mcp.md` | The editor-owned translation loop from D9.4 (`needsTranslation`, `translationOf`, `markCurrent`, one `publish_documentation_changes`). |
| `scripts/check.mjs` + tests | Read `locales` from `_sections.json`. Strip the locale folder or suffix before section and route derivation; check route uniqueness per locale. New errors: `ORPHAN_TRANSLATION`, `DUPLICATE_TRANSLATION`; warning for `nav_order` on a translation. Resolve anchors per locale. List missing translations as a summary, not as errors. Replace the `.md` link rejection with D13 resolution: resolve against the file's source-equivalent path, `BROKEN_LINK` only when no file matches. |

`frontlit-pages` needs one line in its format reference: locale codes
(`fr.json`, `de.json` and so on) are reserved page names (D3). Pages, the
header and the footer are otherwise not localized (§9).

### D12. AI translation with the team's own AI provider (phase 2)

Teams already bring their own provider and key (Settings → AI, `ai_settings`),
so FrontLit pays nothing per token. This fits *Translate with AI* well. The
main beneficiaries are editor-owned teams without a coding agent. Git and MCP
users already have an agent that translates (D9.4, D11).

**Rules**

- **Always a draft, never a publish.** The AI writes into the translation's
  draft only, and a person reviews and publishes. The draft carries a
  *Machine translated, not reviewed* flag (`draftMeta.machineTranslated`).
  The flag clears on the first manual edit or on *Mark as reviewed*. The
  docs list's *Outdated* filter gets a sibling filter, *Unreviewed*.
- **Structure-safe.** Translate the page's editable Markdown, not TipTap JSON.
  Then run the output through the same docs validation as any save. Code
  blocks, inline code, URLs, link targets, component names and props, and
  `{#id}` anchors must come back unchanged. The server checks this by
  comparing the two documents after parsing. If the output fails, nothing is
  saved and the editor shows the diagnostic.
- **Incremental for outdated pages.** For an outdated translation, diff the
  source's `translatedFromRevisionId` against its current revision by heading
  section. Send only the changed sections, together with their existing
  translations for consistency, and splice the results into the draft. This
  costs less, and it keeps a reviewer's earlier edits to unchanged sections.
  This is the main thing in-app AI does better than "paste into ChatGPT".
- **Team instructions.** A single free-text *Translation instructions* field
  in the docs Languages settings is sent with every request. It holds tone,
  formality (`tu`/`vous`) and terms to keep in English. A structured glossary
  can wait until teams ask for one.
- **Model.** Add a `translation` entry to `aiModelPurposes`, shown as a
  *Docs translation* field on the AI settings page and defaulting to the
  provider's capable model. Today the `grammar` and `builder` entries are
  configured there, but no API code reads them, so don't overload either one.
- **Cost control.** Translation runs only when a user clicks it, one page per
  request, under the page-size limits that publishing already enforces. There
  is no automatic re-translation when a source changes. Account usage in
  `ai_usage_daily`, but don't share the inbox AI's daily budget, or a
  translation session would silence the help desk. *Translate all missing
  pages* in bulk waits until single-page use shows demand. It would need a
  cost estimate and a background job.
- **Unavailable without AI settings.** The menu item shows *Set up AI in
  Settings → AI* and links there.

**Surfaces**

- Web editor: *Translate with AI* in the Add translation dialog, and
  *Update with AI* on the outdated banner.
- REST: `POST /content/documentation/:documentId/translate` with
  `{ expectedDraftVersion, mode: "full" | "changed-sections" }`. It writes the
  draft and returns the page, following the normal stale-draft rules.
- MCP: not exposed at first. An agent can translate with its own model, and
  a server-side translation tool would spend the team's key without the
  team's review step. Add it only if agents turn out to need cheaper bulk
  translation.

### D13. Relative file links (all docs, phase 1)

Not specific to translations, but it is the biggest remaining blocker to
switching, and translated trees depend on it. Docusaurus, Fumadocs,
Starlight, VitePress, Hugo and MkDocs all recommend linking to the source
file, `[Inbox](./inbox.md#set-up-email)`. FrontLit's skill checker rejects
these (`use /docs/<slug>, not a file path`), and the server resolves a
relative href against the page URL, so `./inbox.md` becomes the missing slug
`inbox.md` and fails with `BROKEN_LINK`. Both contradict
`docs-management.md` §6, which says relative Markdown links resolve against
source paths. A ported Docusaurus site has to rewrite every internal link
today.

- **Applies to Git-owned docs.** A relative href ending in `.md`
  (optionally with `#anchor`) resolves against the linking file's
  repository path. `/docs/<slug>` links keep working. Editor-owned docs have
  no file paths, so their editor keeps inserting `/docs/<slug>` links, and a
  `.md` href there stays `BROKEN_LINK`.
- **Authored links are kept.** Drafts, Git proposals and the Markdown
  round trip store the href as written. Publication resolves it to the target
  page's public route in the published content, as docs-management §6
  already specifies. The site, `.md` agent URLs and llms.txt only ever show
  routes.
- **Translations.** A link in a translation resolves against the
  source-equivalent path: strip the locale folder or suffix, so `./b.md` in
  `fr/a.md` or `a.fr.md` means the source `b.md`. D6 link localization then
  sends it to the French page when one is published. An explicit link to a
  translation file (`./b.fr.md`, `../fr/b.md`) is accepted as written.
- **Validation.** No matching file → `BROKEN_LINK`; a missing anchor →
  `BROKEN_ANCHOR`, checked against the page the link lands on (D6). The same
  rule is in the server and in `check.mjs`.
- **Adoption** exports editor links unchanged as `/docs/<slug>`; it does not
  rewrite them to file links.

## 5. Phasing

1. **Phase 1, core**: D1–D6, the locale-aware public routes, fallback and
   switcher, chrome dictionary and hreflang (D8). D9 authoring: shared rules,
   list chips and language filter, editor switcher and Add translation (copy
   or blank), Languages settings, section labels, REST/MCP fields including
   `needsTranslation`. Outdated detection (D10): `translatedFromRevisionId`,
   `outdated`, `markCurrent`, the Outdated chip, filter and banner. The
   `locale` column and filter on search chunks (D7 phase 1 minimum). Git
   import and validation for both layouts, repo-declared locales, `{#id}`
   heading IDs, adoption export. Relative file links (D13). The `frontlit-docs` skill and checker changes (D11),
   released together.
2. **Phase 2, AI and retrieval quality**: per-locale text-search configs and
   language-aware chatbot and help-desk retrieval (D7), AI translation with
   the team's provider (D12), `machineTranslated` and the Unreviewed filter,
   side-by-side source view.
3. **Later**: site-wide locale prefix (pages, header, footer),
   automatic browser-language redirect (rarely wanted for docs; a dismissible
   "view in Français" hint is enough), and per-locale API references.

## 6. Implementation touchpoints (phase 1)

Today every `kind = 'doc'` row is treated as a navigable default-language
page. Each place below must either skip translations or resolve them through
their source.

| Area | Files | Change |
| --- | --- | --- |
| Schema and migration | `apps/api/src/db/schema.ts`, `drizzle/` | D1 settings columns; `documents.locale`, `translation_of`, `translated_from_revision_id`; `documentation_memberships.locale` and its route index; `doc_sections.labels`; `search_chunks.locale`; translation instructions (phase 2). Migrations can be regenerated (AGENTS.md). |
| Contract | `packages/api-contract/src/schemas/documentation.ts`, `contract.ts` | Fields from D9.3; new diagnostic codes. |
| Authoring | `documents/queries.ts`, `documentation/authoring.ts`, `mcp/tools/documents.ts`, `documentation/routes.ts` | Create from source (copy body, add `{#id}`), source-owned field guard, `409 TRANSLATION_EXISTS`, `markCurrent`, list `locale`/`needsTranslation`, `translations` map, cascade delete. Link validation (`authoring.ts` ~L300) resolves `.md` hrefs against `gitSourcePath` (D13) instead of the page URL. |
| Publication | `documentation/publications.ts`, `projections.ts`, `experience.ts`, `content-validation.ts` | Translation routes from the source route; source-published rule; source unpublish/delete removes translations; localized navigation snapshot; anchor validation per landing page. |
| Search | `search/indexer.ts`, `search/extract.ts`, `search/search.ts`, `documentation/chunking.ts` | `locale` on chunks; filter every query by locale (D7 phase 1 minimum). |
| Git | `github/importer.ts`, `github/source.ts`, `github/proposal-patch.ts`, `github/proposals.ts`, `github/migrations.ts`, `github/worker.ts` | `_sections.json` keys; folder and suffix pairing and errors; `blobSha` freshness rule; layout-preserving paths in proposals; adoption export; D13 link resolution to routes when building the publication. |
| Lifecycle | `deletion-ledger.ts`, `deletion-replay.ts`, `improvements.ts`, `index-policy.ts`, `index-status.ts` | Treat translations as pages for purge and retention; improvements stay on default-locale pages in phase 1. |
| Text editor | `packages/text-editor` (heading node, Markdown parse/serialize, `content.v1.json` schema) | Explicit heading IDs `{#id}`, round-tripped. |
| Pages | `packages/api-contract` (`isReservedPageSlug`) | Reserve allowlisted locale codes (D3). |
| Site | host rewrite/middleware, `app/layout.tsx`, `apps/sites/app/sites/[teamId]/(site)/docs/**`, `lib/docs-tree.ts`, `lib/api.ts`, `components/themed-docs.tsx`, `sitemap.xml`, `llms.txt`, `agent-markdown` | `/<locale>/docs` rewrite, non-docs locale redirects, `<html lang>`, fallback page, chrome dictionary, switcher (page-builder primitives), hreflang, sitemap, `lang`, link localization. |
| Web editor | `components/content/documentation-view.tsx`, `editors/documentation-editor.tsx`, docs settings, section dialog | D9.2. |
| Skill | frontlit-skills `plugins/frontlit/skills/frontlit-docs/**` | D11. |

## 7. Acceptance scenarios (phase 1)

Each scenario needs automated coverage at the service level, plus a browser
smoke locally and then on QA (AGENTS.md definition of done).

| ID | Scenario | Expected |
| --- | --- | --- |
| I01 | Enable `fr` in an editor-owned team; add a French translation by copy; publish | `/fr/docs/<slug>` renders French with French chrome; `/docs/<slug>` unchanged; hreflang on both. |
| I02 | Visit `/fr/docs/<slug>` with no French translation | English content, "not available in Français" notice, canonical to English, `noindex`, absent from sitemap. |
| I03 | Set `sectionId` or `order` on a translation (UI, REST, MCP); then set a translation slug `demarrage` | `422 TRANSLATION_FIELD_OWNED_BY_SOURCE` for the first; the slug publishes at `/fr/docs/demarrage`, and the switcher and hreflang still pair it with the source; `/fr/docs/<source slug>` → 308 `/fr/docs/demarrage`; a French slug equal to another source page's slug fails validation. |
| I04 | Create a second `fr` translation of the same page | `409 TRANSLATION_EXISTS` with the existing `documentId`. |
| I05 | Publish a translation whose source was never published | `TRANSLATION_SOURCE_NOT_PUBLISHED`; publishing both in one publication succeeds. |
| I06 | Change the source slug and section, then publish | A French page without its own slug moves to the new route; every translation moves section; no translation edit. |
| I07 | Unpublish, then delete, a source with translations | The confirmation lists the translations; they leave the publication; delete removes them. |
| I08 | Publish a source change after a translation | The translation reports `outdated`; the chip, filter and banner appear; `markCurrent` clears it; a typo edit without `markCurrent` does not. |
| I09 | Create a page-builder page with slug `fr`, in the UI and in a Git page import; visit `/fr` and `/fr/pricing` | `RESERVED_ROUTE` on both; `/fr` → 307 `/`, `/fr/pricing` → 307 `/pricing`; docs slug `fr-faq` still works. |
| I10 | Links and anchors on a French page to a translated and an untranslated page | Translated target → `/fr/docs/…#id`; untranslated → `/docs/…#id`; a missing anchor fails validation. |
| I11 | Site search on `/fr/docs/*` and the chatbot on English pages | French search returns only French chunks; English search and chatbot citations contain no French chunks. |
| I12 | Section labels for `fr` | French nav and section listing show French labels; blanks fall back. |
| I13 | Git repo declares `locales: ["fr"]`; push `x.md` + `fr/x.md` (folder), `z.md` + `z.fr.md` (suffix), an orphan `fr/y.md`, then both `fr/z.md` and `z.fr.md` | Orphan → `ORPHAN_TRANSLATION`; double → `DUPLICATE_TRANSLATION`; after fixing, `/fr/docs/x` and `/fr/docs/z` are live. |
| I14 | Git repo does **not** declare `fr` but has `x.fr.md` | Behaves as today (an ordinary file, failing the slug rule); no locale routes. |
| I15 | Git: change `x.md`, merge; then change `x.fr.md`, merge | French is outdated after the first merge and current after the second. |
| I16 | Edit a French translation in the editor of a Git-owned team; create a PR | The PR changes only that translation's file, in the repository's layout; frontmatter limited to translation fields. |
| I17 | Adopt editor-owned docs with translations into Git | The adoption PR contains `fr/` folder files and `_sections.json` locales and labels; the import after merge round-trips without changes. |
| I18 | MCP agent loop from D9.4 for two pages | Both French pages publish in one publication; `needsTranslation` is then empty. |
| I19 | Skill checker on a repo with translations in both layouts, with a ported `pt-BR/` folder | No `INVALID_SLUG` for declared locales; `pt-BR` matches `pt-br`; reports orphan and duplicate errors and the `nav_order` warning; lists missing translations. |
| I20 | Remove `fr` from the settings | French pages leave the next publication; drafts remain; `/fr/docs/*` returns not found. |
| I21 | Git repo: `guides/a.md` links `[B](../b.md#setup)`; `fr/guides/a.md` keeps the same link; `b.md` has a French translation; then a link to `./missing.md` | Published `/docs/guides/a` links `/docs/b#setup`, `/fr/docs/guides/a` links `/fr/docs/b#setup`; the repository file still contains `../b.md`; `.md` agent URL shows routes; the missing file → `BROKEN_LINK` in the server and in `check.mjs`. |

## 8. Product decisions (decided 2026-12-03)

1. **Launch languages:** `en`, `fr`, `de`, `es`, `pt-BR`, `ja`, `zh-CN`
   (lowercase in URLs and file names, D1).
   Each needs a chrome dictionary and a text-search config. Add more on request.
2. **Changing the default language:** allowed only while no translations
   exist (D9.2). Swapping which language is the source is unsupported.
3. **Fallback pages in site search:** only the original is indexed, and
   results link to the localized fallback route.
4. **Billing:** no limits on locales or translated pages at launch. Revisit
   with usage data.
5. **URL shape:** the industry-standard `/<locale>/docs/…` with no prefix
   for the default locale (D3).

## 9. Out of scope

- Translating page-builder pages, blog, changelog or the site header and footer.
- Separate navigation trees per locale (Mintlify-style). Mirroring the default
  locale's tree covers the common case and avoids a second organization model.
- Right-to-left layout. It needs a separate review of the `page-builder`
  primitives before Arabic or Hebrew go on the allowlist.

