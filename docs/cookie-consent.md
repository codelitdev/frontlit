# Cookie consent

Scope: a themeable cookie consent banner and preferences dialog, shipped in
`@frontlit/page-builder`, that keeps a site owner's third-party scripts from
running until the visitor agrees. FrontLit sites and CourseLit storefronts
both use it. Both also keep a consent log so the school or team can prove
consent.
Tracking issues: CourseLit
[#956](https://github.com/codelitdev/courselit/issues/956) (banner) and
[#957](https://github.com/codelitdev/courselit/issues/957) (consent log),
under the GDPR epic [#939](https://github.com/codelitdev/courselit/issues/939).

Status: draft, design decisions open (see §13).

> Nothing in this document is legal advice. Points marked **(judgement)**
> are our reading of EU guidance without a lawyer's review.

**Design rule: follow conventions.** Cookie consent is a solved, common
feature. Owners and their agencies already know how website builders and
consent tools behave, and the snippets they paste are written for those
conventions. We copy established behaviour, names and markup, and
improvise only where our products need it. §3 lists the conventions we
follow and §4 every place we deviate, with the reason.

## 1. Problem

Site owners add analytics, ad pixels and chat widgets through **code
injection** (head and body HTML) and through the page-builder **Embed**
block (a URL in an iframe, or a raw script snippet). Both run the moment the
page loads:

- CourseLit: `apps/storefront/components/code-injector.tsx` injects the
  school's code on mount; pages render the default page-builder registry,
  which includes `embed`.
- FrontLit: `apps/sites/components/code-injector.tsx` (nearly the same code)
  injects the team's code in the `(site)` layout; pages use the same Embed
  block.

Under the ePrivacy Directive and GDPR, a site that serves visitors in the EU
may not set or read non-essential cookies, or load trackers that do, before
the visitor consents. The site owner is the controller for those scripts;
we are the processor. Today we give owners no way to comply, which blocks
EU schools and teams from adopting either product.

Our own first-party storage does not need consent:

- CourseLit storefront: the learner session cookie, the login nonce, the
  Google sign-in request cookie, `sidebar_state`, localStorage theme mode
  and signed-in hint, and a sessionStorage identity-link token. It sends no
  browser analytics.
- FrontLit sites: to be confirmed for the chat loader and the RUM beacon
  (§10).

So the banner exists only for content the owner adds.

## 2. Goals and non-goals

**Goals**

- Owner-added scripts, iframes and pixels don't load until the visitor
  consents to their category.
- A site with nothing to gate shows no banner.
- Owners can paste snippets written for common consent tools (`type="text/plain"`
  plus `data-category`) and they work unchanged.
- Google tags get Google Consent Mode v2 signals, as builders and consent
  tools send.
- The banner and dialog are built from page-builder primitives, follow the
  site's theme, and can be translated through page-builder labels.
- Rejecting is as easy as accepting; withdrawing is as easy as giving.
- When the categories or wording change, visitors are asked again.
- CourseLit keeps a server-side consent log tied to the school and, once
  known, to the learner. Learner data export and erasure include it.
- FrontLit sites keep the same log per team (§10); visitors stay anonymous.
- One shared implementation for both products.

**Non-goals (for now)**

- IAB TCF strings and vendor lists (needed only by ad-funded publishers).
- Showing the banner only in some regions (geo-IP).
- Automatic cookie scanning and cookie tables (Cookiebot-style).
- Per-service toggles inside a category (`data-service`).
- Global Privacy Control. EU consent tools generally don't act on it; it
  belongs to US opt-out laws.
- Consent for lesson embeds in CourseLit. They already run in a sandboxed
  `srcdoc` iframe, and video uses `youtube-nocookie.com`.
- Owner-defined consent categories.

## 3. Conventions we follow

Reference points:

- **orestbida CookieConsent v3** (`vanilla-cookieconsent`, MIT), the most
  widely used open-source consent library. Its markup, cookie shape and API
  names are what developers expect.
- **Wix**, the builder whose consent banner gates custom code: each custom
  code snippet gets a category (Essential, Functional, Analytics,
  Advertising).
- **Cookiebot / CookieHub / CookieYes**, for the consent log, categories
  and banner UX.
- **Shopify**'s Customer Privacy categories (preferences, analytics,
  marketing).
- **Google Consent Mode v2**, the signal Google tags read.

| Area | Convention we adopt | Source |
|---|---|---|
| Categories | Necessary, Preferences, Analytics, Marketing | Cookiebot (necessary, preferences, statistics, marketing), Shopify, Wix (Essential, Functional, Analytics, Advertising) |
| Necessary category | Shown, locked on, labelled "Always active" | Cookiebot, CookieYes, CookieConsent `readOnly` |
| Script blocking markup | `<script type="text/plain" data-category="analytics">`; `data-src` instead of `src`; `data-type` for the real type (e.g. `module`); `!analytics` runs when the category is off | CookieConsent v3 manage-scripts |
| Snippet-level category | The owner picks a category for pasted code; the banner gates it | Wix "Categorizing your custom code" |
| First layer | Accept all, Reject all, Manage preferences; equal-weight buttons | CookieConsent `equalWeightButtons: true` (default); EDPB guidance |
| Preferences layer | Accept all, Reject all, Save preferences; switches off by default | CookieConsent preferences modal |
| Layout | Box at bottom right (desktop); full-width bottom bar on small screens; no page-blocking overlay | CookieConsent defaults (`box`, `bottom right`, `disablePageInteraction: false`) |
| Cookie | First-party, `Path=/`, `SameSite=Lax`, `Secure`; JSON value `{categories, revision, consentId, consentTimestamp, lastConsentTimestamp}` | CookieConsent `cc_cookie` |
| Expiry | 182 days, then ask again | CookieConsent `expiresAfterDays` default |
| Re-ask | Integer `revision`; a cookie with an older revision is invalid | CookieConsent `revision` |
| Consent ID | Random ID created on first decision, stored in the cookie and in the log, used only for documentation | Cookiebot, CookieConsent `consentId` |
| API names | `acceptedCategory(cat)`, `acceptCategory('all' \| [] \| cats)`, `show()`, `showPreferences()`, `validConsent()`; callbacks `onFirstConsent`, `onConsent`, `onChange` | CookieConsent API |
| Withdrawal | Clear the category's known cookies (`autoClear`) and reload the page | CookieConsent `autoClear`, `reloadPage` |
| Bots | No banner for crawlers | CookieConsent `hideFromBots: true` (default) |
| Google Consent Mode v2 | `gtag('consent','default', all denied)` before any tag; `update` on every decision. `analytics_storage` ← analytics; `ad_storage`, `ad_user_data`, `ad_personalization` ← marketing; `functionality_storage`, `personalization_storage` ← preferences; `security_storage` granted | CookieConsent Google Consent Mode guide |
| Consent log | Consent ID, timestamp, consent state, banner revision, anonymized IP (last 16 bits of IPv4, last 96 bits of IPv6 removed), user agent | Cookiebot |
| Log retention | 12 months | CookieHub |
| Embeds | Placeholder with "Load content" instead of the iframe until consent | Klaro contextual consent, Complianz placeholders |
| Reopening | A "Cookie settings" link in the footer | Common across builders and tools |

## 4. Where we deviate, and why

1. **Our own UI instead of the CookieConsent library.** AGENTS.md requires
   storefront UI to be built from page-builder primitives so the site theme
   applies, and the library renders its own DOM and CSS. We mirror its
   markup, cookie shape, API names and defaults, so behaviour matches what
   people know.
2. **Untagged code is gated by its snippet's category.** CookieConsent only
   blocks scripts already marked `type="text/plain"`, and owners paste
   vendor snippets unmodified. Wix solves this with a category per snippet,
   and so do we: custom code is a list of named snippets, each with a
   location and one category (§10.1). Tagged markup overrides it.
3. **No default category.** Wix defaults custom code to Essential, which
   runs it before consent. FrontLit makes the owner pick a category for
   every snippet, with no preselection, and warns that tracking code must
   not be Necessary. Code migrated from the old Head/Body fields became
   Marketing snippets, the most restrictive choice (Wix's advice when a
   snippet's purpose is unclear). Open decision 4.
4. **`revision` is bumped automatically.** In CookieConsent the developer
   bumps it by hand. Our owners won't know to, so the server increments it
   whenever the banner's categories, services (snippet names), text or
   policy link change.
5. **Category aliases in `data-category`.** Snippets from other tools use
   other names. We accept `essential` → necessary, `functional` and
   `functionality` → preferences, `statistics` → analytics, `advertising`,
   `advertisement` and `ads` → marketing. The stored cookie uses only our
   four IDs.
6. **Reopen link is `href="#cookie-settings"`.** Page-builder footer links
   only have an `href`, so a plain anchor is the only way an owner can add
   the link without a new block setting. `showPreferences()` is also
   exported for hosts.
7. **Cookie name is set by the host** (CourseLit: `courselit.consent`)
   instead of `cc_cookie`, so we never claim to be that library and nothing
   user-facing carries FrontLit branding.

## 5. Users

- **Visitor / learner.** Sees the banner once, chooses, and can change the
  choice from a footer link.
- **Site owner** (CourseLit school admin, FrontLit team owner). Adds
  third-party code, picks its category, edits banner text, and in CourseLit
  can see a learner's consent history.
- **CourseLit school answering a regulator or a learner.** Needs to show
  what a visitor saw and chose, and when.

## 6. User experience

**First visit, with gated content on the site**

- A box at the bottom right (a full-width bottom bar on phones), using the
  site theme (`Card`, `Text2`, `Button`). It shows a title, short text, a
  privacy policy link, and three equal-weight buttons: **Accept all**,
  **Reject all**, **Manage preferences**.
- No overlay; the site stays usable. Until the visitor chooses, nothing
  gated runs and the banner shows on every page.

**Manage preferences dialog**

- `Dialog` on larger screens, `Drawer` on phones.
- One row per category in use. Each row has a title, a description, an
  optional "Services used" line (for example "Google Analytics, Meta
  Pixel"), and a `Switch`.
- **Necessary** is listed first with an "Always active" badge, and lists
  the host's own necessary cookies.
- Optional switches start off. Buttons: **Accept all**, **Reject all**,
  **Save preferences**.

**Changing a choice later**

- A **Cookie settings** link opens the dialog. It is any link to
  `#cookie-settings`: one the owner adds to a page-builder footer, or one
  the host adds next to its legal links.
- Turning a granted category off clears its known cookies and reloads the
  page, because scripts that already ran can't be unloaded.

**No gated content**

- No banner and no consent cookie.

**Re-ask**

- When the site's `revision` is newer than the visitor's cookie, or the
  cookie has expired (182 days), the banner shows again. Nothing gated runs
  until the visitor chooses.

## 7. Shared package: `@frontlit/page-builder/consent`

### 7.1 Where it lives

The code goes in a new `consent` subpath export of `@frontlit/page-builder`,
not a separate package:

- The Embed block lives in page-builder and must read consent. A separate
  package that uses page-builder primitives would create a dependency cycle.
- The banner gets theme, primitives and labels without new plumbing.
- The logic with no React in it (cookie codec, revision check, markup
  partitioning, Consent Mode mapping) lives in `consent/core` with its own
  tests, so it can be split out later.

### 7.2 Categories

Fixed IDs: `necessary`, `preferences`, `analytics`, `marketing` (§3).
Owners can edit descriptions, not the IDs. The banner lists only the
categories **in use**, computed from each snippet's category and any
`data-category` attributes (`categoriesInUse(snippets)`). Its "Services
used" line under each category is the names of the snippets that wait for
it (`servicesByCategory(snippets)`), so it can't go stale.

Our own theme and sidebar storage is set only after the user acts, so we
treat it as user-requested and exempt **(judgement)**. **Preferences**
therefore appears only when owner content uses it.

### 7.3 API

Names and semantics follow CookieConsent v3 (§3).

```ts
type Category = "necessary" | "preferences" | "analytics" | "marketing";
type OptionalCategory = Exclude<Category, "necessary">;

type ConsentConfig = {
  revision: number;                   // host-managed, bumped on change
  categories: Array<{
    id: OptionalCategory;
    description?: string;             // overrides the label default
    services?: string;                // "Google Analytics, Meta Pixel"
    autoClear?: { cookies: Array<{ name: string | RegExp; path?: string; domain?: string }> };
  }>;                                  // only those in use
  necessaryCookies?: Array<{ name: string; description: string }>;
  cookie: { name: string; expiresAfterDays?: number }; // default 182
  policyUrl?: string;
  text?: { title?: string; description?: string };
  googleConsentMode?: boolean;        // default true
  hideFromBots?: boolean;             // default true
  onFirstConsent?: (c: ConsentCookie) => void;
  onConsent?: (c: ConsentCookie) => void;   // every page load with valid consent
  onChange?: (c: ConsentCookie, changedCategories: OptionalCategory[]) => void;
};

type ConsentCookie = {
  categories: Category[];             // accepted, always includes "necessary"
  revision: number;
  consentId: string;
  consentTimestamp: string;           // first decision, ISO 8601
  lastConsentTimestamp: string;       // latest change
};

// React
<ConsentProvider config={config} labels={labels}>{children}</ConsentProvider>
useConsent(): {
  ready: boolean;                     // cookie read (false during SSR)
  validConsent(): boolean;
  acceptedCategory(c: Category): boolean;
  acceptCategory(c?: "all" | [] | OptionalCategory[]): void;
  show(): void;
  showPreferences(): void;
};
<ConsentGate category="marketing" fallback={<Placeholder />}>…</ConsentGate>
<InjectedCode snippets={snippets} />  // CodeSnippet: { id, name, code, location: "head" | "body", category }

// Outside React
showPreferences(): void;

// Core (no React)
parseConsentCookie(value: string): ConsentCookie | null;
serializeConsentCookie(c: ConsentCookie): string;
categoriesInUse(snippets: CodeSnippet[]): OptionalCategory[];
servicesByCategory(snippets: CodeSnippet[]): Partial<Record<OptionalCategory, string>>;
CODE_SNIPPET_LIMITS; // { maxSnippets: 30, maxNameLength: 100, maxCodeLength: 16384 }
consentModeState(accepted: Category[]): GoogleConsentState;
```

- `ConsentProvider` renders the banner and dialog itself. It renders
  nothing, writes no cookie and sends no Consent Mode signals when no
  categories are in use.
- It intercepts clicks on `a[href="#cookie-settings"]`.
- Text comes from new `PageBuilderLabels` keys (`cookieBannerTitle`,
  `cookieBannerDescription`, `acceptAll`, `rejectAll`,
  `managePreferences`, `savePreferences`, `alwaysActive`,
  `categoryNecessary`, `categoryAnalytics`, …). `text` overrides title and
  description per site.

### 7.4 `InjectedCode` (replaces both apps' `CodeInjector`)

- Keeps today's behaviour: it parses each snippet's HTML into `<head>` or
  `<body>`, in list order, recreates `<script>` nodes so they execute, marks
  injected nodes, and doesn't re-inject unchanged snippets. A snippet whose
  code, location or category changes is removed and added again.
- **Tagged markup** (convention): `type="text/plain"` plus `data-category`
  is activated when that category is accepted. Activation restores
  `data-type` (default `text/javascript`) and moves `data-src` to `src`.
  `data-category="!analytics"` runs when the category is off. `data-src` on
  `iframe` and `img` is handled the same way.
- **Untagged markup** takes the snippet's `category` (deviation 2):
  - inline `<style>` and `<meta>` are never gated;
  - `<script>`, `<iframe>`, `<img>`, `<noscript>`, `<object>`, `<embed>` and
    `<link>` to another origin wait for the category.
  - External `<link>` is gated because loading it sends the visitor's IP to
    a third party, as in the German Google Fonts ruling **(judgement)**.
- A `necessary` snippet is one the owner says is strictly necessary: it
  runs at once and adds no banner category.
- Accepting a category during the visit activates its nodes without a
  reload. Each node activates at most once, as in CookieConsent.

### 7.5 Google Consent Mode v2

When `googleConsentMode` is on and any category is in use, the provider
runs this before any gated code:

```js
window.dataLayer = window.dataLayer || [];
function gtag(){ dataLayer.push(arguments); }
gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied",
  ad_personalization: "denied", analytics_storage: "denied",
  functionality_storage: "denied", personalization_storage: "denied",
  security_storage: "granted" });
```

It calls `gtag("consent", "update", …)` with the mapping in §3 from
`onFirstConsent`, `onConsent` and `onChange`. Google tags still load only
after consent ("basic" Consent Mode), which is the strict option.

### 7.6 Embed block (open decision 3)

When consent is enabled, an Embed block shows a themed placeholder instead
of loading its iframe or snippet: "This content is hosted by youtube.com.
**Load content** · Always allow". This follows the placeholder convention
of Klaro and Complianz.

- "Load content" loads this one embed for this page view.
- "Always allow" accepts `marketing`.
- A block setting **Category** (default Marketing) lets the owner mark an
  embed as necessary (for example a first-party form).

## 8. CourseLit integration

### 8.1 Admin settings

On the Website › Code injection page, beside the two code fields:

- **Category** for each field, in Wix's style: Necessary / Preferences /
  Analytics / Marketing / Analytics and marketing. Default: Analytics and
  marketing (deviation 3). Help text explains `type="text/plain"` plus
  `data-category` for mixed code.
- A **Cookie banner** section:
  - **Ask visitors for consent**: on by default. Turning it off runs all
    code at once, as today, with a warning that the school is then
    responsible for consent another way.
  - Per category in use: description and "Services used".
  - Banner title and description, prefilled with the defaults.
  - Privacy policy link: the school's privacy legal page by default.

Contract operations `getCookieConsentSettings` and
`updateCookieConsentSettings` (OAuth/API-key, so each gets an MCP tool and
an entry in `operation-descriptions.ts`). The update goes in
`MCP_HIGH_IMPACT_OPERATIONS` because it changes what runs for every visitor.

The API stores `revision` and increments it when categories in use, text,
services or the policy link change (deviation 4). Editing code within the
same categories does not bump it **(judgement)**.

### 8.2 Storefront

- The school layout wraps the site in `ConsentProvider`, with settings from
  the public site settings, and swaps `CodeInjector` for `InjectedCode`.
  The owner-only trial path (code fetched through the owner's session) goes
  through the same gate.
- Cookie name `courselit.consent`, with the `__Host-` prefix over HTTPS as
  for the session cookie.
- `necessaryCookies` lists the storefront's own cookies (§1).
- A **Cookie settings** link (`#cookie-settings`) sits next to the legal
  links in the storefront footer whenever the banner is enabled.
- `onFirstConsent` and `onChange` post the decision to the API (§8.3).

### 8.3 Consent log (#957)

Fields follow the Cookiebot convention (§3).

**Tables** (rewrite the original migration; no backwards compatibility):

- `cookie_consent_revisions`: `school_id`, `revision`, `snapshot jsonb`,
  `created_at`; unique on (`school_id`, `revision`). `snapshot` holds the
  exact title, description, categories, descriptions, services and policy
  link that were shown, so a school can prove what the visitor saw.
- `cookie_consent_log`:
  - `id`, `school_id`, `consent_id`
  - learner reference (nullable, through the learner's school account)
  - `revision`, `categories text[]`
  - `action` (`accept_all` / `reject_all` / `custom`)
  - `anonymized_ip`: last 16 bits of IPv4 and last 96 bits of IPv6 removed
  - `user_agent`
  - `created_at`

**Write path.** Public storefront endpoint
`POST /v1/learner/site/cookie-consent` with body
`{ consentId, revision, categories, action }`.
- The server adds the IP (anonymized before storage) and the user agent.
- It is rate-limited by IP and rejects unknown revisions.
- It's a learner/public surface, not an OAuth/API-key operation, so it's
  outside MCP parity.
- If the visitor is signed in, the entry carries their account.

**Linking after sign-in.** On sign-in the storefront sends the `consentId`
from the cookie, and the API attaches the learner to that school's
unlinked entries with that `consentId`. Only the visitor's own cookie can
claim entries.

**Retention.** A worker job deletes entries 12 months after `created_at`,
and revision snapshots no longer referenced (CookieHub's period;
**judgement**). That covers the 182-day validity of any decision.

**Learner rights**

- *Export:* `collectLearnerData` includes the learner's entries, each with
  its snapshot.
- *Erasure:* open decision 6: unlink the learner and keep the anonymous
  entry, or delete the entries. `learner-data-coverage.ts` enforces
  whichever we choose.

**Admin view.** A **Cookie consent** card on the contact page lists the
learner's decisions (date, categories, action, link to the wording shown),
backed by a read-only `listContactCookieConsents` operation (MCP tool).

### 8.4 Docs

A storefront cookie consent page in `frontlit/docs` (website section)
covering categories, the per-field category, `type="text/plain"` markup,
Consent Mode, the footer link, and what's logged. It links from the code
injection and GDPR pages. Screenshots of the banner and dialog.

## 9. Requirements checklist **(judgement, not legal advice)**

| Requirement | How it's met |
|---|---|
| Nothing non-essential before consent | Gated nodes and embeds load only after their category is accepted; Consent Mode defaults to denied |
| Reject as easy as accept | Reject all on the first layer, equal weight to Accept all |
| No pre-ticked boxes | Optional switches start off |
| Informed and specific | Per-category description, services and privacy policy link |
| Withdraw as easy as give | Cookie settings link from every page; clear and reload on withdrawal |
| No cookie wall | No overlay; site usable without a choice or after rejecting |
| Re-ask on change | Revision bump invalidates older cookies |
| Consent doesn't last forever | 182-day expiry |
| Proof of consent (CourseLit) | Consent log with wording snapshot (§8.3) |

## 10. FrontLit sites integration

- Swap `apps/sites/components/code-injector.tsx` for `InjectedCode` inside
  `ConsentProvider` in `app/sites/[teamId]/(site)/layout.tsx`. The site
  builds the banner's categories and services from the snippets with
  `categoriesInUse` and `servicesByCategory`.

### 10.1 Code snippets

FrontLit's custom code works like Wix's "Custom code": a list of snippets
instead of fixed Head and Body fields.

- Team settings hold `codeSnippets: CodeSnippet[]` (`team_settings.code_snippets`
  jsonb), each `{ id, name, code, location: "head" | "body", category }`.
  List order is injection order.
- **Admin** (Website › Code injection): a Code snippets list (name, a Head
  or Body badge, the category, Edit and Delete with confirmation) and an
  **Add snippet** dialog: Name (required), Code (required), Location
  (Head by default) and Cookie category (required, no preselection, one
  line per option; tracking code must not be Necessary). An Advanced hint
  explains `type="text/plain" data-category` for mixing categories in one
  snippet. Saving the dialog or deleting saves the whole list at once.
- **API and MCP**: `codeSnippets` on `GET/PATCH /settings`,
  `get_team_settings` and `update_team_settings`. An update replaces the
  whole list. Limits: 30 snippets; a name of 1–100 characters (trimmed);
  code that isn't blank, up to 16,384 characters; a location; one of the
  four categories. A snippet sent without an `id` gets a new `snip_…` id,
  and a request that repeats an id is rejected (400). Changing snippets needs the
  team owner (session auth only), like the cookie banner.
- The public settings carry `codeSnippets` for the site.
- **Migration** `0027_cookie_consent` converts each team's non-blank
  `code_injection_head` and `code_injection_body` into snippets named
  "Head code" and "Body code", in their location, category Marketing, then
  drops the two columns. Such a site gets its first banner revision on the
  first public settings read after the migration, so visitors' decisions
  can be logged before the owner saves anything.

### 10.2 Banner text and languages

- **Language.** The banner follows the language of the page being
  rendered: a `/<locale>/…` page in that translation language, any other
  page in the site's default language. The `(site)` layout sits above both
  route trees, so `SiteConsent` reads the language from the URL
  (`pageLocale` in `apps/sites/lib/consent-locale.ts`).
  - Built-in labels (banner, dialog, footer link) exist for en, fr, de, es,
    pt-BR, ja and zh-CN, next to the docs strings, with English as the
    fallback.
  - The owner's title, description and per-category descriptions are per
    language: `cookieConsent` holds the default
    language's text and `cookieConsent.localized[locale]` each
    translation's, modelled on the localized header and footer (`null`
    clears a language). A language without its own text, or a field left
    empty, shows the built-in text in that language; a translation never
    falls back to the default language's custom text. The privacy policy
    link is one value for every language.
  - The public settings carry `cookieConsent: { enabled, revision,
    categories, policyUrl, languages: [{ locale, title, description,
    categories: [{ id, description, services }] }] }`, default language
    first.
  - Services are the snippet names, the same in every language.
  - One `revision` per site. Any change to what the banner shows in any
    language (text, categories, services, policy link, or the site's
    languages) bumps it and stores the new snapshot in `cookie_consent_revisions`.
  - The admin's code injection screen has a banner-language switcher when
    the site has translation languages.
- **Consent log** (ported from CourseLit, §8.3, without learner linking):
  - `cookie_consent_log` stores team, consent ID, revision, accepted
    categories, action (`accept_all`, `reject_all`, `custom`), the banner
    language, the anonymized IP (last 16 bits of IPv4, last 96 bits of
    IPv6), the user agent cut to 512 characters, and the time. Entries
    reference the revision snapshot, so the exact wording shown is known.
  - The site calls `POST /public/:teamId/cookie-consent` from
    `onFirstConsent` and `onChange` with `keepalive`. The server checks the
    revision exists, the categories match the action, and the language was
    one the revision showed; it allows 30 decisions per IP per site in 10
    minutes and returns 204.
  - The hourly maintenance job deletes entries older than 12 months.
    Deleting the team deletes its log and revisions.
  - Only the owner can read it: `GET /settings/cookie-consents?consentId=`
    and the MCP tool `list_cookie_consents`, plus a lookup box on the code
    injection screen. Visitors find their ID in the `site_consent` cookie.
- Classify our own scripts:
  - the chat loader is exempt only if it stores nothing until the visitor
    opens it;
  - the RUM beacon is exempt if it neither stores nor reads anything on the
    device.
  Gate either under the matching category if not.

## 11. Testing

- **Core unit tests:**
  - cookie codec round trip and malformed input
  - revision and expiry checks
  - `type="text/plain"` activation (`data-type`, `data-src`, `!` prefix)
  - untagged gating by tag type
  - category aliases
  - Consent Mode mapping
- **Component tests:**
  - no banner without categories
  - equal-weight buttons
  - switches off by default
  - `#cookie-settings` opens the dialog
  - accepting activates code without a reload
  - withdrawing clears cookies and reloads
  - bots see no banner
- **CourseLit API tests:**
  - revision bump rules and snapshots
  - log endpoint validation, IP anonymization and rate limit
  - sign-in linking claims only matching entries
  - export and erasure coverage
  - retention job
  - MCP descriptions and the high-impact list
- **Browser smoke tests, local and then QA:**
  - a school with a GA4 snippet: no request to Google before consent, and
    Consent Mode `default` then `update` in `dataLayer`
  - accept, reject, manage, withdraw
  - re-ask after changing the wording
  - light and dark theme; phone width

## 12. Rollout

1. **FrontLit, page-builder:** `consent` subpath, labels, Embed placeholder
   (if in v1), tests, changeset; publish page-builder 0.5.0.
2. **FrontLit, sites:** adopt `InjectedCode` and `ConsentProvider`, add
   settings, classify the chat loader and RUM beacon.
3. **CourseLit, upgrade:** move the storefront from page-builder 0.2.0 to
   the latest release on its own, before the consent work.
4. **CourseLit, #956:** settings, storefront gating, footer link, docs.
5. **CourseLit, #957:** consent log, sign-in linking, export, erasure,
   retention, contact-page card. Can merge with step 4.
6. Browser smoke test on local after each step; one QA pass at the end.

## 13. Open decisions

| # | Question | Recommendation |
|---|---|---|
| 1 | Subpath in page-builder, or a separate package? | Subpath |
| 2 | One category per code field plus `type="text/plain"` markup, or a Wix-style list of named snippets? | Category per field plus markup |
| 3 | Embed-block placeholder in v1 or later? | v1.1 (after code injection ships) |
| 4 | Default category for code: gated (Analytics and marketing) or Wix's Essential? | Gated |
| 5 | Consent log fields and retention as in Cookiebot/CookieHub (anonymized IP, user agent, 12 months)? | Yes |
| 6 | On learner erasure: unlink and keep entries, or delete them? | Unlink and keep |
| 7 | Google Consent Mode v2 in v1? | Yes |
| 8 | CourseLit #956 and #957 in one session or two? | Two |
