# @frontlit/page-builder

## 0.7.0

### Minor Changes

- 512facc: Page width now goes up to `max-w-7xl` (1280px), for the theme and for each block's own maximum width.

### Patch Changes

- 76e4dcb: Header links (logo, nav links, CTA) now pass `eagerPrefetch` to the host link component, so a host can prefetch them as soon as they are visible. `NavLink` and `PageBuilderLinkProps` accept the new optional `eagerPrefetch` prop.

## 0.6.1

### Patch Changes

- 9284378: Editing a system theme no longer saves an untouched "X - Copy" in the custom themes. The copy joins the custom themes on its first change, or when it's used as the site theme, so opening the theme editor and leaving it saves nothing.

## 0.6.0

### Minor Changes

- 1ba2bf8: `PageBuilder` takes a `blockStarterSettings` prop: an app's own starter copy for new blocks, keyed by block name (such as its hero title or FAQ questions). It's written into a block when the block is added, and into the starter layout of a blank page, so the copy is stored with the page. `createWidgetInstance` and `createDefaultLayout` accept it too. Block defaults are unchanged, so existing pages render exactly as before.
- 956716c: `DropdownMenu` is now a client island at `@frontlit/page-builder/islands/dropdown-menu`, so hosts can use the themed menu without loading the full client bundle.

### Patch Changes

- 5d5112d: Outline buttons keep their border in themes whose buttons have none (`border-0` or `border-none`), so they no longer blend into the page.
- Updated dependencies [d39f2a3]
  - @frontlit/text-editor@0.3.2

## 0.5.0

### Minor Changes

- 0eb17f5: New `@frontlit/page-builder/consent` subpath: a cookie consent banner and preferences dialog built from the page-builder primitives (so they follow the theme), and code injection that waits for consent. It follows CookieConsent v3's markup, cookie shape and API names, with the categories `necessary`, `preferences`, `analytics` and `marketing`.

  - `ConsentProvider` takes a `config` (`revision`, the categories in use, `cookie.name`, `policyUrl`, `necessaryCookies`, `onFirstConsent`/`onConsent`/`onChange`), a `theme` and `labels`. It shows nothing when no categories are in use, opens the preferences from any `#cookie-settings` link, sends Google Consent Mode v2 signals, and on withdrawal clears the category's `autoClear` cookies and reloads.
  - `InjectedCode` takes the site's `snippets` (`CodeSnippet`: `id`, `name`, `code`, `location` head|body, `category`) and adds each where it belongs, in order: scripts execute, injected nodes carry `data-code-injection`, unchanged snippets aren't injected twice, and a snippet's untagged scripts, iframes, images and third-party links wait for its `category`. `type="text/plain"` plus `data-category` (with `data-src`, `data-type`, `!category` and aliases like `statistics` or `ads`) is honoured inside a snippet.
  - `useConsent()`, `ConsentGate` and a standalone `showPreferences()`.
  - `@frontlit/page-builder/consent/core` exports the React-free, server-safe logic: `categoriesInUse(snippets)`, `servicesByCategory(snippets)` (the banner's "Services used" from snippet names), `CODE_SNIPPET_LIMITS`, `parseConsentCookie`, `serializeConsentCookie`, `isConsentValid`, `consentModeState`, `createConsentStore` and the markup helpers.
  - New `PageBuilderLabels` keys for the banner and dialog text (`cookieBannerTitle`, `acceptAll`, `rejectAll`, `managePreferences`, `savePreferences`, `alwaysActive`, `servicesUsed`, `categoryAnalytics`, …).

- 4f02f90: New `MessageBubble` primitive: a chat message on the accent (visitor) or the muted surface (team), with the theme's body font and card corners.
- f98e1ef: `site.json` (`SiteDocument`, `parseSiteFile`, `serializeSiteFile` and the `site.v1` schema) takes `defaultLocale` and `locales`, the site's languages when pages come from Git.
- b57767e: `Tabs` can be controlled with `value` and `onValueChange`, and takes `listClassName` and `panelClassName` for the tab list and panels.

### Patch Changes

- Updated dependencies [fe5b783]
  - @frontlit/text-editor@0.3.1

## 0.4.1

### Patch Changes

- 6546b34: Opening a page in the builder no longer calls `onChange`; it fires only after the user changes something.

## 0.4.0

### Minor Changes

- 0c857a6: Add surgical edits: `applyTextEdits` (exact-match `str_replace` edits), `toEditableMarkdown` / `fromEditableMarkdown` (Markdown that round-trips any content exactly, with blocks Markdown can't express kept as fenced `tiptap` JSON) and `editContent` in `@frontlit/text-editor/blocks`, and `editPageDocument` (edits through the canonical page file) in `@frontlit/page-builder/schema`.

### Patch Changes

- Updated dependencies [3ab4bd3]
- Updated dependencies [0c857a6]
  - @frontlit/text-editor@0.3.0

## 0.3.0

### Minor Changes

- 5ca41eb: Translate the rendered page's built-in text. `PageRenderer` and `ServerPageRenderer` take an optional `labels` prop, and the new `PageBuilderLabelsProvider` sets labels for every component below it. Covered: the theme toggle, the header's mobile menu and GitHub link, the close buttons of `DialogContent`, `AlertDialogContent`, `Drawer` and the video modal, the pricing "Most popular" badge and Monthly/Yearly switch, code-snippet copy buttons, video thumbnail alt text and "not supported" message, and the embed frame's title. Labels with a value in them are functions (`videoThumbnailAlt: (title) => …`). Anything not passed stays English; `PageBuilderLabels`, `defaultPageBuilderLabels` and `resolvePageBuilderLabels` are exported from the root, `/components`, `/renderer` and `/server`. Blocks receive the labels as `state.labels`. `ThemeModeSwitcher`, `CodeSnippet` and `VideoWithPreview` also take `labels`; `DialogContent`, `AlertDialogContent` and `Drawer` take `closeLabel`.

### Patch Changes

- e82df2e: Render the builder preview in standards mode so tables in embeds inherit the theme's text colour. In dark mode they showed dark text on a dark background.
- Updated dependencies [bdb7029]
- Updated dependencies [c417e00]
  - @frontlit/media-uploader@0.2.0
  - @frontlit/text-editor@0.2.0

## 0.2.0

### Minor Changes

- 01c830f: Footer: shows the Branding logo next to the site title (turn it off with the new `showLogo` switch), and adds social icon links (`socials`: Facebook, X/Twitter, Instagram, LinkedIn, YouTube, Discord, GitHub) in every layout. A platform without a URL shows no icon.
- e5281b3: `layoutToMarkdown` takes an options object: `slot` (was the second argument) and `blocks`, Markdown serializers for an app's own block types (or overrides for built-in ones), so pages built with custom blocks keep their content in the Markdown version.

## 0.1.0

### Minor Changes

- fb32112: Pricing and Header block fixes, and block icons (#137).

  - Pricing: the grid now has one column per plan (up to 4) on desktop, so 1–2 plans fill the row; a single plan is capped at `max-w-xl`.
  - Pricing: optional Monthly/Yearly switch (`pricingSwitcher`, `monthlyPriceCaption`, `yearlyPriceCaption`, `defaultPeriod`) with per-tier `priceYearly` and `buttonActionYearly`, each falling back to the monthly value. Both prices are server-rendered; a small client island flips between them.
  - Header: the mobile menu button is hidden when the header has no links or CTA.
  - Header: optional GitHub link (`githubRepo` as `owner/repo` or a github.com URL) with an optional star count (`showGithubStars`), fetched in the browser.
  - Every built-in block has its own icon (`metadata.icon`) in the "Add a block" picker and the block settings header, instead of one shared layout icon.

- 9ec98c5: Add `Tabs`, `Table`, `Collapsible`, `NativeSelect` and `InlineCode` primitives (all themed; `Tabs` is a client island, the rest are server-safe), and export `CodeSnippet` from `@frontlit/page-builder/primitives/server`.
- 253e3cf: Page builder fixes and theme/typography features from the Grok bot editor feedback (#43–#49, #33).

  - Rich-text block fields sync to the canvas after 150 ms and flush pending edits when the panel closes, so text is no longer lost. The builder also flushes its save debounce on unmount.
  - The "+" between blocks is clickable again; "Add block" inserts after the selected block, and new blocks scroll into view and flash.
  - Deleting a block asks for confirmation in a dialog.
  - Theme editor: editing a built-in theme previews a renameable copy until "Use this theme"; all typography levels are edited on one screen; colours accept oklch and other CSS colour functions and flag invalid values.
  - Block titles get a heading level (H1–H3; Hero defaults to H1, other blocks to H2) and per-device size overrides on the Design tab. Header and footer logos are no longer headings.
  - Fluid typography: heading levels can scale between a phone and a desktop size (`clamp()`), with a new Display level for hero headlines. Built-in themes ship with fluid sizes, balanced wrapping and roomier line height on phones.
  - Words wrapped in `*asterisks*` in block titles are highlighted, in the primary colour or as a marker (new theme `highlight` setting).
  - New `CodeSnippet` primitive, "Code snippet" block and Hero install-command field, with a new optional `code` typography level.
  - New "Terminal" built-in theme, a section hairline option (`structure.section.dividers`), and four new self-hosted fonts: Archivo, JetBrains Mono, Hanken Grotesk and Spline Sans Mono (new Mono category).
  - Hero gets an optional small-print line under the buttons.
  - Device previews keep the page at exactly 390px/768px by accounting for the iframe scrollbar.
  - New primitives and helpers: `Display`, `createHeading`, `fluidFontSize`, `HeadingTag`, and an `as` prop on `Header1`–`Header4`. `debounce()` now returns a function with `flush()`.
  - Header and footer logo text falls back to the new `pageData.siteTitle`, and the footer tagline to `pageData.siteSubtitle`. Without a logo the header shows the FrontLit mark (new `FrontLitLogo` component), and without a title either, the FrontLit name.
  - The color mode switcher moved from the header block to the footer block (`showThemeSwitcher` is now a footer setting). In the mobile menu, header links shown as buttons are full width. The mobile menu opens inside the builder preview instead of over the whole editor.

- a367f8a: Rich text in page blocks is basic formatting only: paragraphs, headings 2–4, lists, quotes, code blocks, dividers and line breaks, with bold, italic, strikethrough, inline code and links. The editor no longer offers images, tables, tabs, steps, callouts or other text-editor blocks (pages have their own Media and Embed blocks), and saves, page files and the renderer refuse them, so no route (builder, REST, MCP or Git) can add them. `pageTextProfile` and `PAGE_TEXT_FORMAT` are exported from `@frontlit/page-builder/schema`, and the JSON Schema and MCP `update_page` describe the allowed format.

### Patch Changes

- 8784af1: Accessibility fixes in site chrome: the `Drawer` trigger props now go on the trigger element instead of a wrapping `span` (no more `aria-expanded` on a non-interactive element), and footer column titles are `h2` instead of `h4`, so headings no longer skip levels.
- 86100b2: The `Image` primitive now goes through the host's image resolver, like block images, so blog, docs and feed images are resized by the host's optimizer. It also accepts `priority` for above-the-fold images. The resolver is shared across the package's entry points.
- b81387d: `Section` clips its content with `overflow: clip` instead of `overflow: hidden`, so sticky elements inside a section (such as a docs sidebar) stick to the viewport again.
- Updated dependencies [fc2a99f]
- Updated dependencies [08c80fc]
- Updated dependencies [faed9fa]
- Updated dependencies [b3490c4]
- Updated dependencies [253e3cf]
- Updated dependencies [121ad02]
- Updated dependencies [d32aba4]
- Updated dependencies [e518076]
- Updated dependencies [2b73b72]
- Updated dependencies [d035eb3]
  - @frontlit/text-editor@0.1.0
  - @frontlit/media-uploader@0.1.0

## 0.1.0-alpha.11

### Patch Changes

- Updated dependencies [121ad02]
  - @frontlit/text-editor@0.1.0-alpha.7

## 0.1.0-alpha.10

### Patch Changes

- Updated dependencies [fc2a99f]
  - @frontlit/text-editor@0.1.0-alpha.6

## 0.1.0-alpha.9

### Patch Changes

- Updated dependencies [2b73b72]
  - @frontlit/text-editor@0.1.0-alpha.5

## 0.1.0-alpha.8

### Patch Changes

- Updated dependencies [08c80fc]
  - @frontlit/text-editor@0.1.0-alpha.4

## 0.1.0-alpha.7

### Minor Changes

- 9ec98c5: Add `Tabs`, `Table`, `Collapsible`, `NativeSelect` and `InlineCode` primitives (all themed; `Tabs` is a client island, the rest are server-safe), and export `CodeSnippet` from `@frontlit/page-builder/primitives/server`.

### Patch Changes

- 8784af1: Accessibility fixes in site chrome: the `Drawer` trigger props now go on the trigger element instead of a wrapping `span` (no more `aria-expanded` on a non-interactive element), and footer column titles are `h2` instead of `h4`, so headings no longer skip levels.
- b81387d: `Section` clips its content with `overflow: clip` instead of `overflow: hidden`, so sticky elements inside a section (such as a docs sidebar) stick to the viewport again.

## 0.1.0-alpha.6

### Patch Changes

- 86100b2: The `Image` primitive now goes through the host's image resolver, like block images, so blog, docs and feed images are resized by the host's optimizer. It also accepts `priority` for above-the-fold images. The resolver is shared across the package's entry points.

## 0.1.0-alpha.5

### Minor Changes

- fb32112: Pricing and Header block fixes, and block icons (#137).

  - Pricing: the grid now has one column per plan (up to 4) on desktop, so 1–2 plans fill the row; a single plan is capped at `max-w-xl`.
  - Pricing: optional Monthly/Yearly switch (`pricingSwitcher`, `monthlyPriceCaption`, `yearlyPriceCaption`, `defaultPeriod`) with per-tier `priceYearly` and `buttonActionYearly`, each falling back to the monthly value. Both prices are server-rendered; a small client island flips between them.
  - Header: the mobile menu button is hidden when the header has no links or CTA.
  - Header: optional GitHub link (`githubRepo` as `owner/repo` or a github.com URL) with an optional star count (`showGithubStars`), fetched in the browser.
  - Every built-in block has its own icon (`metadata.icon`) in the "Add a block" picker and the block settings header, instead of one shared layout icon.

## 0.1.0-alpha.4

### Minor Changes

- 253e3cf: Page builder fixes and theme/typography features from the Grok bot editor feedback (#43–#49, #33).

  - Rich-text block fields sync to the canvas after 150 ms and flush pending edits when the panel closes, so text is no longer lost. The builder also flushes its save debounce on unmount.
  - The "+" between blocks is clickable again; "Add block" inserts after the selected block, and new blocks scroll into view and flash.
  - Deleting a block asks for confirmation in a dialog.
  - Theme editor: editing a built-in theme previews a renameable copy until "Use this theme"; all typography levels are edited on one screen; colours accept oklch and other CSS colour functions and flag invalid values.
  - Block titles get a heading level (H1–H3; Hero defaults to H1, other blocks to H2) and per-device size overrides on the Design tab. Header and footer logos are no longer headings.
  - Fluid typography: heading levels can scale between a phone and a desktop size (`clamp()`), with a new Display level for hero headlines. Built-in themes ship with fluid sizes, balanced wrapping and roomier line height on phones.
  - Words wrapped in `*asterisks*` in block titles are highlighted, in the primary colour or as a marker (new theme `highlight` setting).
  - New `CodeSnippet` primitive, "Code snippet" block and Hero install-command field, with a new optional `code` typography level.
  - New "Terminal" built-in theme, a section hairline option (`structure.section.dividers`), and four new self-hosted fonts: Archivo, JetBrains Mono, Hanken Grotesk and Spline Sans Mono (new Mono category).
  - Hero gets an optional small-print line under the buttons.
  - Device previews keep the page at exactly 390px/768px by accounting for the iframe scrollbar.
  - New primitives and helpers: `Display`, `createHeading`, `fluidFontSize`, `HeadingTag`, and an `as` prop on `Header1`–`Header4`. `debounce()` now returns a function with `flush()`.
  - Header and footer logo text falls back to the new `pageData.siteTitle`, and the footer tagline to `pageData.siteSubtitle`. Without a logo the header shows the FrontLit mark (new `FrontLitLogo` component), and without a title either, the FrontLit name.
  - The color mode switcher moved from the header block to the footer block (`showThemeSwitcher` is now a footer setting). In the mobile menu, header links shown as buttons are full width. The mobile menu opens inside the builder preview instead of over the whole editor.

### Patch Changes

- Updated dependencies [faed9fa]
- Updated dependencies [253e3cf]
  - @frontlit/media-uploader@0.1.0-alpha.1
  - @frontlit/text-editor@0.1.0-alpha.3
