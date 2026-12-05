---
"@frontlit/page-builder": minor
---

New `@frontlit/page-builder/consent` subpath: a cookie consent banner and preferences dialog built from the page-builder primitives (so they follow the theme), and code injection that waits for consent. It follows CookieConsent v3's markup, cookie shape and API names, with the categories `necessary`, `preferences`, `analytics` and `marketing`.

- `ConsentProvider` takes a `config` (`revision`, the categories in use, `cookie.name`, `policyUrl`, `necessaryCookies`, `onFirstConsent`/`onConsent`/`onChange`), a `theme` and `labels`. It shows nothing when no categories are in use, opens the preferences from any `#cookie-settings` link, sends Google Consent Mode v2 signals, and on withdrawal clears the category's `autoClear` cookies and reloads.
- `InjectedCode` takes the site's `snippets` (`CodeSnippet`: `id`, `name`, `code`, `location` head|body, `category`) and adds each where it belongs, in order: scripts execute, injected nodes carry `data-code-injection`, unchanged snippets aren't injected twice, and a snippet's untagged scripts, iframes, images and third-party links wait for its `category`. `type="text/plain"` plus `data-category` (with `data-src`, `data-type`, `!category` and aliases like `statistics` or `ads`) is honoured inside a snippet.
- `useConsent()`, `ConsentGate` and a standalone `showPreferences()`.
- `@frontlit/page-builder/consent/core` exports the React-free, server-safe logic: `categoriesInUse(snippets)`, `servicesByCategory(snippets)` (the banner's "Services used" from snippet names), `CODE_SNIPPET_LIMITS`, `parseConsentCookie`, `serializeConsentCookie`, `isConsentValid`, `consentModeState`, `createConsentStore` and the markup helpers.
- New `PageBuilderLabels` keys for the banner and dialog text (`cookieBannerTitle`, `acceptAll`, `rejectAll`, `managePreferences`, `savePreferences`, `alwaysActive`, `servicesUsed`, `categoryAnalytics`, …).
