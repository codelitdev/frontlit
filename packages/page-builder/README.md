# @frontlit/page-builder

Block-based page builder and renderer for React. Self-contained — no backend and no framework lock-in. Themes, blocks, and the WYSIWYG builder all run client-side.

**You and your agents can collaborate on the same pages.** People edit visually in the WYSIWYG builder. AI agents edit the same page data, which is plain JSON (blocks plus their settings), with no screenshots or browser automation involved. Both kinds of edit go through the same draft and publish flow, so you can review an agent's changes in the builder before they go live, and an agent can pick up where you left off.

- **In FrontLit**, agents use the MCP server's page and theme tools: `list_pages`, `get_page`, `create_page`, `update_page`, `publish_page`, `discard_page_draft`, `list_themes`, `create_theme`, `update_theme` and the matching delete tools.
- **To teach a coding agent to write good FrontLit pages**, install [frontlit-skills](https://github.com/codelitdev/frontlit-skills).
- **In your own app**, the layout the builder emits through `onChange` is the same JSON your agent reads and writes. See [`docs/ai-editing.md`](./docs/ai-editing.md) for the planned in-builder AI editing design.

Rich text editing and rendering live in [`@frontlit/text-editor`](https://www.npmjs.com/package/@frontlit/text-editor), which this package depends on and installs automatically.

## Installation

```sh
npm i @frontlit/page-builder
# or
pnpm add @frontlit/page-builder
```

Peer dependencies: `react` and `react-dom` (^18 or ^19). Next.js is **not** required. Tailwind is **not** required — import the compiled stylesheet:

```ts
import "@frontlit/page-builder/styles.css";
```

That file includes the utilities, default tokens, the theme-picker fonts (Inter, Playfair, and the rest), and the TipTap prose styles from `@frontlit/text-editor`. Hosts that already inject those faces via `next/font` keep working: `--font-inter` on the document still wins.

**Future:** split the theme-picker faces out of `styles.css` into an opt-in `@frontlit/page-builder/fonts.css`. Hosts that already load Inter, Playfair, and the rest (for example via `next/font`) can skip that file; everyone else imports it next to `styles.css`. `--font-*` on the document and the system-font fallbacks in `theme.css` stay as they are.

If the host already runs Tailwind CSS v4, you can skip `styles.css` and scan the packages instead. Import the prose sheet so rich-text lists and code blocks survive Tailwind preflight:

```css
@import "@frontlit/page-builder/theme.css";
@import "@frontlit/text-editor/prose.css";
@source "./node_modules/@frontlit/page-builder";
@source "./node_modules/@frontlit/text-editor";
```

## Usage

```tsx
import {
    PageRenderer,
    PageBuilder,
    createDefaultLayout,
    getDefaultTheme,
} from "@frontlit/page-builder";
import "@frontlit/page-builder/styles.css";

// Read-only rendering (a published page, a marketing site, a preview):
<PageRenderer
    layout={createDefaultLayout()}
    theme={getDefaultTheme()}
    pageData={{ pageType: "landing" }}
/>;

// The interactive editor — persist however you like:
<PageBuilder
    onChange={({ layout, theme }) => {
        /* save */
    }}
/>;
```

Both `PageRenderer` and `PageBuilder` are client components (this package ships with a `"use client"` directive on UI entries).

### Optional: client-side routing

Internal `/...` links render as native `<a>` tags by default, so the package works in Vite, Remix, Astro, or any other React host. Next.js (or any other router) can inject its own link:

```tsx
import Link from "next/link";
import {
    PageRenderer,
    type PageBuilderLinkProps,
} from "@frontlit/page-builder";

function AppLink(props: PageBuilderLinkProps) {
    return <Link {...props} />;
}

<PageRenderer layout={layout} theme={theme} linkComponent={AppLink} />;
```

`PageBuilder` accepts the same `linkComponent` prop and forwards it to the live preview.

### Server rendering (React Server Components)

`PageRenderer` is a client component. To render published pages on the server, use `ServerPageRenderer` from `@frontlit/page-builder/server`: static blocks render on the server and ship no JavaScript; only the interactive parts (mobile menu, marquee, email/support forms, copy buttons, links) are client islands.

```tsx
import { ServerPageRenderer } from "@frontlit/page-builder/server";
import { resolveTheme } from "@frontlit/page-builder/theme";

const theme = resolveTheme(themeId, themeStyle);

<ServerPageRenderer layout={layout} theme={theme} pageData={pageData} />;
```

Because nothing crosses the server/client boundary as a function, it takes no callbacks. Instead:

- **Links** — wrap the page in a client component that renders `PageBuilderLinkProvider` (from `@frontlit/page-builder/islands/nav-link`) with your router's link.
- **Light/dark control** — pass a ready client element as `themeSwitcher` (e.g. one built on `@frontlit/page-builder/islands/theme-mode-switcher`); it is shown in the footer.
- **Images** — call `setImageAttributesResolver` once at start-up to swap an image's `src`/`srcSet` for your optimizer's URLs (the sites app uses Next's `getImageProps`).
- **Dark mode** — section backgrounds switch with the `dark` class on an ancestor, so the server needs no colour mode.

### Translating the built-in text

The rendered page has a little text of its own: the theme toggle, the header's mobile menu and GitHub link, close buttons of dialogs, drawers and the video modal, the pricing badge and Monthly/Yearly switch, code-snippet copy buttons, video thumbnail alt text and the embed frame's title. Translate it with a partial `PageBuilderLabels`; anything you leave out stays English (`defaultPageBuilderLabels`). Text that contains a value is a function (`videoThumbnailAlt: (title) => …`).

- `PageRenderer` and `ServerPageRenderer` take `labels`.
- `PageBuilderLabelsProvider` (from `/components` or `/renderer`) sets them for every component below it: `PageRenderer`, `ThemeModeSwitcher`, `DialogContent`, `AlertDialogContent`, `Drawer`, `CodeSnippet`, `VideoWithPreview`. It is a client component, so from a server component pass it only strings.
- `ThemeModeSwitcher`, `CodeSnippet`, `VideoWithPreview` and the header's mobile menu also take `labels`; `DialogContent`, `AlertDialogContent` and `Drawer` take `closeLabel`.

```tsx
<PageBuilderLabelsProvider labels={{ switchToDarkMode: "Modo oscuro", close: "Cerrar" }}>
  <PageRenderer layout={layout} theme={theme} pageData={pageData} />
</PageBuilderLabelsProvider>
```

Blocks get the labels as `state.labels` (set only by the renderer's `labels` prop); a custom block should fall back to `defaultPageBuilderLabels`. The builder's own UI is not translated.

The server build is separate from the main bundle (`tsup.server.config.ts`): its client islands are listed in `tsup.islands.ts`, built on their own with a `"use client"` banner, and imported — not bundled — by the server entry. A block that needs state or effects must either live in that list or be split so only its interactive part does. The block lookup used by the server renderer is `src/server/registry.ts`; keep it in step with `src/registry.ts` when adding a block.

### Cookie consent

`@frontlit/page-builder/consent` keeps the site owner's third-party code from running until the visitor agrees. It follows [CookieConsent v3](https://cookieconsent.orestbida.com/)'s markup, cookie and API names, with four fixed categories: `necessary`, `preferences`, `analytics`, `marketing`. The banner (a box at the bottom right, a bar on phones) and the preferences dialog (a drawer on phones) are built from the primitives, so they follow the theme you pass; their text comes from `PageBuilderLabels` (`cookieBannerTitle`, `acceptAll`, `categoryAnalytics`, …).

```tsx
"use client";
import {
  ConsentProvider,
  InjectedCode,
  categoriesInUse,
  servicesByCategory,
  type CodeSnippet,
} from "@frontlit/page-builder/consent";

// Each snippet: { id, name, code, location: "head" | "body", category }.
const snippets: CodeSnippet[] = settings.codeSnippets;
const services = servicesByCategory(snippets); // e.g. { analytics: "PostHog, Google Analytics" }

<ConsentProvider
  theme={theme.theme}
  config={{
    revision: settings.consentRevision, // bump to ask everyone again
    categories: categoriesInUse(snippets).map((id) => ({ id, services: services[id] })),
    cookie: { name: "site_consent" },
    policyUrl: "/privacy",
    onFirstConsent: (consent) => log(consent),
  }}
>
  {children}
  <InjectedCode snippets={snippets} />
</ConsentProvider>;
```

- With no categories in use the provider renders only its children: no banner, no cookie, no Consent Mode signals.
- `InjectedCode` adds each snippet to `<head>` or `<body>`, in order, and gates its untagged scripts, iframes, images, `<noscript>`, `<object>`, `<embed>` and links to other origins by the snippet's `category` (`"necessary"` runs at once). `CODE_SNIPPET_LIMITS` holds the suggested caps (30 snippets, 100-character names, 16 KB of code each). Inline `<style>` and `<meta>` always run. Markup written for consent tools works unchanged: `<script type="text/plain" data-category="analytics">`, `data-src`, `data-type`, and `data-category="!analytics"` for code that runs when the category is off. `essential`, `functional`, `statistics`, `advertising` and `ads` are accepted as aliases. Accepting a category activates its code without a reload; withdrawing one deletes its `autoClear` cookies and reloads the page. Outside a provider, everything runs at once.
- `useConsent()` gives `ready`, `validConsent()`, `acceptedCategory(cat)`, `acceptCategory("all" | [] | cats)`, `show()` and `showPreferences()`; `<ConsentGate category="marketing" fallback={…}>` renders its children only after consent.
- Any link to `#cookie-settings` opens the preferences dialog; `showPreferences()` does the same from outside React.
- Google Consent Mode v2 is on by default (`googleConsentMode: false` turns it off): `default` with everything denied before any gated code, `update` on every decision.
- The decision is a first-party cookie (`Path=/`, `SameSite=Lax`, `Secure` over HTTPS) holding URL-encoded JSON `{categories, revision, consentId, consentTimestamp, lastConsentTimestamp}` for 182 days (`cookie.expiresAfterDays`). `onChange` runs just before a withdrawal reloads the page, so send logs with `keepalive` or `navigator.sendBeacon`.
- The React-free logic (`categoriesInUse`, `servicesByCategory`, `parseConsentCookie`, `isConsentValid`, `consentModeState`, `createConsentStore`, …) is also exported from `@frontlit/page-builder/consent/core`, which is safe to import in server components.

## What's inside

| Subpath                             | What it exports                                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `@frontlit/page-builder`            | Everything below, re-exported from one place                                                                                |
| `@frontlit/page-builder/models`     | `Theme`, `WidgetInstance`, `Widget<T>`, `Page`, `Media`, etc. (re-exports `TextEditorContent` from `@frontlit/text-editor`) |
| `@frontlit/page-builder/primitives` | Themed UI atoms (`Button`, `Header1-4`, `Section`, `PageCard`, ...) + built-in themes                                       |
| `@frontlit/page-builder/components` | Shared presentational bits: `Image`, `NavLink`, `VideoWithPreview` (re-exports `TextRenderer` from `@frontlit/text-editor`) |
| `@frontlit/page-builder/blocks`     | The block library: Header, Hero, Content, Featured, Faq, Pricing, Banner, EmailForm, Footer, …                              |
| `@frontlit/page-builder/renderer`   | `PageRenderer` — renders a page's `WidgetInstance[]` layout, with an `editing` mode for use inside the builder              |
| `@frontlit/page-builder/builder`    | `PageBuilder` — the full WYSIWYG editor (add/remove/reorder blocks, edit settings, switch themes)                           |
| `@frontlit/page-builder/data-slots` | Server-safe helper for hosts to resolve named data slots before rendering                                                   |
| `@frontlit/page-builder/server`     | `ServerPageRenderer`, `setImageAttributesResolver` — server-component page rendering (see above)                            |
| `@frontlit/page-builder/theme`      | `resolveTheme`, `themes`, `generateThemeStyles` — server-callable and light enough for client components                    |
| `@frontlit/page-builder/primitives/server` | The hook-free primitives, callable from server components                                                            |
| `@frontlit/page-builder/schema`    | Server-safe page and site files: `parsePageFile`, `serializePageFile`, `canonicalizeLayout`, and `editPageDocument` for `str_replace`-style edits through the page file |
| `@frontlit/page-builder/consent`    | Cookie consent: `ConsentProvider`, `useConsent`, `ConsentGate`, `InjectedCode`, `showPreferences` (see above)              |
| `@frontlit/page-builder/consent/core` | The React-free, server-safe consent logic: cookie codec, `categoriesInUse`, Consent Mode mapping, `createConsentStore`  |
| `@frontlit/page-builder/islands/*`  | Small client islands (`nav-link`, `theme-mode-switcher`) hosts can import without the full client bundle                    |

`createDefaultLayout()` / `getDefaultTheme()` (exported from the root) build a ready-to-render starter landing page.

`header` and `footer` are required layout-level blocks. The builder repairs legacy or empty initial layouts by adding them, keeps them at the outer edges, and never permits moving or deleting them.

## License

MIT
