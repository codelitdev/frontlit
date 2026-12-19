# Site Internationalization (pages i18n) — Proposal

Status: PRD, 2026-12-03. Phase 1 (builder) and phase 2 (Git) implemented; see §9 and §10 for how they differ from this text.  
Scope: Let a team publish its whole public site, meaning builder pages plus the shared header and footer, in more than one language. Add one site-wide language switcher in the footer.  
Related: [`docs-i18n.md`](docs-i18n.md) (docs translations, which this extends; D3 and D8 there anticipated localizing pages, the header and the footer later), [`site-delivery.md`](site-delivery.md) (releases, caching), [`marketing.md`](marketing.md).

## 1. Problem

Docs can be translated (`/fr/docs/…`), but everything else on the site is
single-language:

- `/fr/pricing` redirects to `/pricing` (`apps/sites/proxy.ts`).
- The header and footer always show the default-language text, even on
  French docs pages.
- The language switcher lives in the docs header, so it only appears on docs.

A reader who picks Français in the docs is back in English as soon as they
open the home or pricing page. They expect a site to switch language as a
whole, from a switcher on every page.

## 2. Proposal in one paragraph

Languages become a site-wide setting, and docs use the same list. A builder
page can have a translation per language, the same way a docs page can:
- a `pages` row with `locale` and `translationOf`;
- it starts as a copy of the source;
- it is published with or after its source;
- it is flagged outdated when the source changes.

The header and footer get a version per language. `/<locale>/<slug>` serves
the translated page in that language's header and footer. An untranslated
page shows the default-language page inside the localized chrome. The footer
gets a language switcher that links to the current page in each language. The
docs header switcher is removed.

## 3. Decisions

### P1. One site-wide language list

- The default language and translation languages move from
  `documentation_settings` to `team_settings` (`default_locale`, `locales`).
  Docs read them from there. The allowlist stays `DOCS_LOCALES`, renamed
  `SITE_LOCALES`.
- The Languages dialog moves to a new Website → Languages page. The docs settings row
  becomes a read-only summary that links there.
- **Git.**
  - When pages are Git-owned, `site.json` declares `defaultLocale` and
    `locales`, which is where Next.js, Astro and Docusaurus keep i18n config.
  - Git-owned docs keep declaring languages in `_sections.json`. The
    importer rejects a docs repository whose languages differ from the
    site's, with `LOCALES_MISMATCH`.
  - With one list, a page and its docs can never disagree about which
    languages exist (decided, §7 decision 1).
- No data migration concerns: there is no production deployment yet. Move the
  columns and drop the old ones.

### P2. A page translation is a page row linked to its source

```ts
// pages
locale: text("locale"),                 // null on default-language pages
translationOf: text("translation_of"),  // source page_id; null on sources
translatedFromRevisionId: text("translated_from_revision_id"),
```

- Uniqueness becomes `(team_id, coalesce(locale, ''), slug)`.
- A translation uses its source's slug. Pages don't get their own translated
  slugs: marketing URLs are few and short, and own slugs bring redirect and
  collision rules that docs needed but pages don't. Name, title, description
  and social image are translated.
- **Creating a translation** copies the source's live layout, or its draft
  if it isn't live. The builder then edits it like any page.
- **Publishing.**
  - `site_release_pages` gains `locale`, unique on
    `(release_id, coalesce(locale, ''), slug)`.
  - A translation can only go live with or after its source.
  - Unpublishing or deleting a source does the same to its translations.
  - Removing a language unpublishes that language's pages and keeps their
    drafts.
- **Outdated.** A translation is outdated when the source's live revision
  differs from `translatedFromRevisionId`, until it is published again or
  marked as up to date. This is the same rule as docs D10, and the same
  "Outdated" chip and "Mark as up to date" action.

### P3. Header and footer per language

- **Storage.**
  - `team_settings.draft_shared_widgets` becomes keyed by language:
    `{ default: {header, footer}, fr?: {header, footer} }`.
  - Release snapshots store the same shape in `SiteReleaseSnapshot`.
  - A language without its own header or footer uses the default one.
- **Builder.** Editing the header or footer while on a French page edits the
  French version. The first edit copies the default version. "Reset to
  default language" removes the override.
- **Git.**
  - `site.<locale>.json` next to `site.json` may hold `header`, `footer` and
    `agentInstructions`.
  - Theme and redirects stay in `site.json` only. A per-language file that
    sets them fails with `FIELD_NOT_TRANSLATABLE`.
  - One small file per language keeps translators away from the theme, and
    matches the suffix convention docs already accept.

### P4. Routes and fallback

- **Translated pages.** `/<locale>/<slug>` and `/<locale>` (the home page)
  serve the translation if it is live.
- **Untranslated pages** fall back to the default-language page, rendered in
  the localized header and footer.
  - Docs show a "not available in Français yet" notice. Marketing pages do
    not, because a notice on a landing page looks broken (decided, §7
    decision 2).
  - Canonical points at the default-language URL, the page is `noindex`, and
    it is left out of hreflang and the sitemap. These match docs D4.
- **Blog and changelog stay single-language.** `/fr/blog/…` and
  `/fr/changelog/…` redirect (307) to the default URL, as `/fr/pricing` does
  today.
- **Redirects** from `site.json` apply to default-language paths only. A
  redirect's `from` with a locale prefix is rejected.
- **`<html lang>`** is set on the server from the locale the proxy passes,
  for every page. This replaces the client-side `DocumentLang` workaround the
  docs used.

### P5. The footer language switcher

- The footer block renders a language menu when the site has two or more
  languages. A footer setting `showLanguageSwitcher` (default on) hides it.
  The menu is built from page-builder primitives, per AGENTS.md.
- **Targets.**
  - Each language links to the current page in that language: the
    translation if one is live, otherwise the fallback route.
  - On blog and changelog pages, where those routes aren't localized, each
    language links to that language's home page.
  - Links carry `hrefLang` and `lang`.
- The docs header switcher (`DocsLanguageSwitcher`) is removed. Docs pages
  already render the site footer.
- The reader's choice is only the URL. There is no cookie and no
  `Accept-Language` redirect: both hurt caching and SEO, and a reader may
  arrive on any language's URL.

### P6. SEO

- Translated pages carry hreflang alternates for every live translation plus
  `x-default`.
- The sitemap lists translated page routes with alternates.
- Translated pages are listed in `/llms/<locale>.txt`, with that
  language's docs, and `llms.txt` links to each file.
- `robotsAllowed` is per page, so a translation can opt out on its own.

### P7. Authoring surfaces

- **Website → Pages list.** Per-language chips (Not translated, Draft,
  Outdated, Live) and a language filter, as in the docs list.
- **Builder.**
  - A language switcher in the top bar, and "Add translation".
  - Name and slug are read-only on a translation: the slug comes from the
    source, and the name is shown with its language.
- **REST and MCP.**
  - Pages list, get, create and update take `locale`, `translationOf`,
    `needsTranslation` and `markCurrent`, matching the docs tools.
  - Publishing names translations like any page.
- **`frontlit-pages` skill.**
  - Documents `pages/<locale>/<slug>.json`, `site.<locale>.json` and the
    languages in `site.json`.
  - The checker pairs translations with their sources and reports
    `ORPHAN_TRANSLATION` and `INVALID_LOCALE`. A translation's slug always
    equals its source's.
  - A translation section covers what to translate: text props, button
    labels, alt text and SEO fields. It also covers what not to translate:
    URLs, block names, setting keys and media.

### P8. Git layout for pages

Folder layout only:

```text
frontlit/
  site.json            # defaultLocale, locales, theme, header, footer, redirects
  site.fr.json         # header, footer, agentInstructions (all optional)
  pages/
    home.json
    pricing.json
    fr/
      home.json
      pricing.json
```

Docs support a suffix layout as well because ported docs tools use it. Page
JSON is FrontLit's own format, so there's nothing to port, and one layout is
simpler. Today the importer reads `pages/*.json` flat, and locale codes are
already reserved page names, so `pages/fr/` can't collide with an existing
page.

## 4. Phasing

1. **Phase 1, builder.**
   - P1 site-wide languages, with docs moved onto them.
   - P2 page translations.
   - P3 header and footer per language, builder side.
   - P4 routing and fallback, P5 footer switcher, P6 SEO.
   - P7 admin, REST and MCP.
2. **Phase 2, Git.**
   - P8 folder layout and `site.<locale>.json`.
   - Languages in `site.json` and the `LOCALES_MISMATCH` rule.
   - The editor-to-Git export of translations and the `frontlit-pages` skill
     changes.

## 5. Implementation touchpoints (phase 1)

| Area | Files | Change |
| --- | --- | --- |
| Schema | `apps/api/src/db/schema.ts`, new migration | `pages.locale/translation_of/translated_from_revision_id`, unique index per locale; `site_release_pages.locale`; `team_settings.default_locale/locales` and per-language shared widgets; drop the docs language columns |
| Languages | `api-contract/src/locales.ts`, docs `authoring.ts`/`localized.ts`, settings routes | Rename to `SITE_LOCALES`; docs read site languages |
| Pages | `apps/api/src/pages/queries.ts`, `releases.ts`, `shared-widgets.ts`, `routes.ts` | Create-from-source, source-owned fields, publish rules, outdated state, per-language chrome in releases |
| Site | `apps/sites/proxy.ts`, `app/layout.tsx`, page routes, `components/themed-docs.tsx` | Serve `/<locale>/<slug>`, fallback, server `<html lang>`, remove the docs switcher |
| Footer block | `packages/page-builder/src/blocks/footer/*` | Language menu (primitives), `showLanguageSwitcher` setting; locale options passed in by the site |
| Admin | `apps/web` pages list, builder top bar, Website → Languages | Chips, filter, language switcher, Add translation, Languages dialog moved |
| MCP | `apps/api/src/mcp/tools/pages.ts` | `locale`, `translationOf`, `needsTranslation`, `markCurrent` |

## 6. Acceptance scenarios (phase 1)

| # | Scenario | Expected |
| --- | --- | --- |
| A1 | Enable fr; translate Home and Pricing; publish | `/fr` and `/fr/pricing` show French content, French header/footer, `<html lang="fr">`, hreflang en/fr/x-default |
| A2 | `/fr/about` with no French About | English About in French chrome, no notice, canonical `/about`, noindex |
| A3 | Footer switcher on `/pricing` | Links to `/pricing`, `/fr/pricing`; on `/blog/x` links to `/` and `/fr` |
| A4 | Publish a French page before its source | Refused with `TRANSLATION_SOURCE_NOT_PUBLISHED` in both Check and Publish |
| A5 | Republish English Pricing | French Pricing shows Outdated until republished or marked up to date |
| A6 | Edit the footer on a French page | Only the French footer changes; English pages keep the default |
| A7 | Docs on a site with fr enabled | `/fr/docs/...` unchanged in behavior, switcher now in the footer, docs settings show the site languages |
| A8 | Remove fr | French pages and chrome leave the live site; drafts are kept |

## 7. Product decisions (decided 2026-12-03)

1. **One site-wide language list.** Docs and pages share it (P1). A team
   that translates only its docs still gets localized chrome on every page,
   and untranslated pages fall back (P4).
2. **No notice on untranslated marketing pages.** They show the
   default-language page in the localized header and footer. Docs keep their
   "not available in … yet" notice.
3. **No translated slugs for pages for now** (`/fr/tarifs`). A translation
   uses its source's slug (P2). Own slugs can come later the way docs did
   them, with a 308 from the source slug.

## 8. Out of scope

- Translating blog posts and changelog entries.
- Language detection or redirects based on `Accept-Language`.
- Per-language themes, logos or code injection.
- AI translation of pages. Docs D12 covers docs; pages could reuse it later.
- Right-to-left languages. None of the allowlisted languages need them.

## 9. Implementation notes (phase 1)

Phase 1 shipped as described, with these differences:

- **Per-language chrome storage.** `draftSharedWidgets` still holds the
  default language. Overrides live in a separate
  `team_settings.draft_localized_widgets` (`{ [locale]: { header?, footer? } }`).
  The release snapshot carries `locales[locale]`.
- **Chrome edits on a translation.** An override is stored only when the
  edited header or footer differs from the default, or when an override
  already exists. The builder offers "Use the default header and footer"
  (`resetSharedWidgets`).
- **Pages without translations.** `blog`, `changelog`, `docs` and `help`
  (`UNTRANSLATED_PAGE_SLUGS`) get no "Add translation" chip. Their sections
  stay unprefixed: `/fr/blog`, `/fr/changelog` and `/fr/help` redirect to the
  default URL. `/fr/docs` keeps the docs routing.
- **`<html lang>`** is set on the client by the same scope that docs use,
  not by the server layout.
- **A translation's name** follows its source and is read-only, like the
  slug.
- **Removing a language** is refused while docs are Git-owned, because the
  repository declares the languages. Removed languages are filtered at read
  time; their drafts are kept.
- **Not done yet.** MCP `needsTranslation`, and renaming `DOCS_LOCALES` to
  `SITE_LOCALES` (cosmetic).

## 10. Implementation notes (phase 2)

Phase 2 shipped as described, with these differences:

- **The homepage file is `index.json`**, as before, so its translation is
  `pages/fr/index.json` (§P8 shows `home.json`).
- **`site.<locale>.json` holds `header` and `footer` only.** There is one
  `/llms.txt`, so `agentInstructions` stays in `site.json`. Any site-only
  field (`defaultLocale`, `locales`, `theme`, `redirects`,
  `agentInstructions`) in a language's file fails with
  `FIELD_NOT_TRANSLATABLE`.
- **Who declares the languages.** With pages in Git, `site.json` does, and
  the pages release writes them; Git-owned docs then stop writing them.
  `_sections.json` may still declare languages, but they must match
  (`LOCALES_MISMATCH`); a `_sections.json` without languages inherits the
  site's. A `site.json` without languages means one language, like
  `_sections.json` (docs D6). Website → Languages shows which file declares
  them and is read-only.
- **New import errors.** `INVALID_LOCALE` (an unsupported code, a language
  folder or `site.<locale>.json` for a language `site.json` doesn't list, or a
  folder for the default language), `ORPHAN_TRANSLATION`,
  `DUPLICATE_TRANSLATION`, `NOT_TRANSLATABLE` (blog, changelog, docs and
  help), `TRANSLATION_SOURCE_NOT_PUBLISHED`, `FIELD_NOT_TRANSLATABLE` and
  `INVALID_REDIRECT` (a redirect `from` under a declared language's prefix).
- **Outdated from Git** follows docs: a sync that changes a translation's file
  records the source's revision in that release as what it was translated
  from; an untouched translation keeps its old one, so it shows as outdated
  once the source changes.
- **Builder on a Git-owned site.** "Add translation" is allowed: the
  translation is a draft until **Create pull request** writes
  `pages/<locale>/<slug>.json`, plus `site.<locale>.json` when that
  language's header or footer differs from what's live.
- **Export.** The setup pull request writes translations to their language
  folders, the languages to `site.json` (once there are translations or the
  default isn't English) and each language's header and footer to
  `site.<locale>.json`. Drafts of removed languages aren't exported.
