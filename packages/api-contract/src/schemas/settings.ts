import { z } from "zod";
import { themeReferenceSchema } from "./themes";

/** Media reference shape used across pages/documents `socialImage`/
 * `featuredImage` (architecture.md §9.2) — the branding logo re-uses it. */
const mediaRefSchema = z.record(z.string(), z.unknown());

/** Cookie consent categories (docs/cookie-consent.md §3), as the
 * `@frontlit/page-builder/consent` package names them. */
export const COOKIE_CATEGORIES = [
  "necessary",
  "preferences",
  "analytics",
  "marketing",
] as const;
export const OPTIONAL_COOKIE_CATEGORIES = [
  "preferences",
  "analytics",
  "marketing",
] as const;
export const cookieCategorySchema = z.enum(COOKIE_CATEGORIES);
export const optionalCookieCategorySchema = z.enum(OPTIONAL_COOKIE_CATEGORIES);
export type CookieCategory = z.infer<typeof cookieCategorySchema>;
export type OptionalCookieCategory = z.infer<typeof optionalCookieCategorySchema>;

/** Where a code snippet goes on the page. */
export const CODE_SNIPPET_LOCATIONS = ["head", "body"] as const;
export const codeSnippetLocationSchema = z.enum(CODE_SNIPPET_LOCATIONS);
export type CodeSnippetLocation = z.infer<typeof codeSnippetLocationSchema>;

/** Caps on a site's code snippets, the same as `CODE_SNIPPET_LIMITS` in
 * `@frontlit/page-builder/consent/core` (architecture.md §12.5: arbitrary
 * script is a deliberate trust boundary, not an unbounded one). */
export const CODE_SNIPPET_LIMITS = {
  maxSnippets: 30,
  maxNameLength: 100,
  maxCodeLength: 16_384,
  maxIdLength: 64,
} as const;

/** One piece of custom code on the public site, like Wix's "Custom code":
 * an analytics tag, a chat widget, a pixel. */
export const codeSnippetSchema = z.object({
  id: z.string(),
  /** Shown to the owner and listed to visitors as a service in the banner. */
  name: z.string(),
  code: z.string(),
  location: codeSnippetLocationSchema,
  /** The cookie consent category its untagged code waits for; `necessary`
   * runs at once. */
  category: cookieCategorySchema,
});
export type CodeSnippet = z.infer<typeof codeSnippetSchema>;

/** A snippet as an update sends it. Without an `id` the server assigns one. */
export const codeSnippetInputSchema = z.object({
  id: z
    .string()
    .max(CODE_SNIPPET_LIMITS.maxIdLength)
    .regex(/^[A-Za-z0-9_-]+$/, "Use letters, digits, - and _ in snippet ids.")
    .optional()
    .describe("The snippet's id, to keep it. Omit for a new snippet."),
  name: z
    .string()
    .trim()
    .min(1, "Give the snippet a name.")
    .max(CODE_SNIPPET_LIMITS.maxNameLength)
    .describe(
      'What the code is, e.g. "Google Analytics". The cookie banner lists it as a service under its category.',
    ),
  code: z
    .string()
    .max(CODE_SNIPPET_LIMITS.maxCodeLength)
    .refine((code) => code.trim().length > 0, "Add the snippet's code.")
    .describe("The HTML to add: <script>, <noscript>, <link>, <meta>, <style>, etc."),
  location: codeSnippetLocationSchema.describe(
    "head adds it at the end of <head>; body at the end of <body>.",
  ),
  category: cookieCategorySchema.describe(
    "The cookie consent category its untagged code waits for. Code that tracks visitors or sets non-essential cookies must not be necessary (which runs at once, without asking).",
  ),
});
export type CodeSnippetInput = z.infer<typeof codeSnippetInputSchema>;

export const codeSnippetsInputSchema = z
  .array(codeSnippetInputSchema)
  .max(CODE_SNIPPET_LIMITS.maxSnippets)
  .refine(
    (snippets) => {
      const ids = snippets.flatMap((snippet) => (snippet.id ? [snippet.id] : []));
      return new Set(ids).size === ids.length;
    },
    { message: "Each snippet id may appear once." },
  )
  .describe(
    'Every code snippet of the site, replacing the list, in the order they\'re added to the page. Each id may appear once. Untagged scripts, iframes, images and third-party links in a snippet wait for its category; markup tagged type="text/plain" data-category="..." waits for its own category. An empty list removes all snippets.',
  );

/** A path on the site (`/privacy`) or an http(s) link. Empty clears it. */
export function isCookiePolicyUrl(value: string): boolean {
  const url = value.trim();
  if (!url) return true;
  return /^\/(?!\/)\S*$/.test(url) || /^https?:\/\/\S+$/i.test(url);
}

const cookieCategoryTextSchema = z.object({
  /** Null shows the built-in description, in the banner's language. */
  description: z.string().nullable(),
});

/** The owner's banner text in one language; null shows the built-in text
 * in that language. */
const cookieBannerTextSchema = z.object({
  title: z.string().nullable(),
  description: z.string().nullable(),
  categories: z.object({
    preferences: cookieCategoryTextSchema,
    analytics: cookieCategoryTextSchema,
    marketing: cookieCategoryTextSchema,
  }),
});
export type CookieBannerText = z.infer<typeof cookieBannerTextSchema>;

/** The site's cookie banner, as the owner edits it. Top-level text is for
 * the default language; `localized` holds the other site languages, like
 * the per-language header and footer. */
export const cookieConsentSettingsSchema = cookieBannerTextSchema.extend({
  /** Ask visitors before code that needs consent runs. */
  enabled: z.boolean(),
  /** Bumped by the server whenever what the banner shows in any language
   * changes, so visitors are asked again. */
  revision: z.number().int(),
  /** One link for every language. Null links the site's published
   * `/privacy` page, if any. */
  policyUrl: z.string().nullable(),
  /** Every translation language of the site. A language without its own
   * text shows the built-in text in that language, never the default
   * language's custom text. */
  localized: z.record(z.string(), cookieBannerTextSchema),
  /** The categories the banner lists, from the code snippets. */
  categoriesInUse: z.array(optionalCookieCategorySchema),
});
export type CookieConsentSettings = z.infer<typeof cookieConsentSettingsSchema>;

const cookieCategoryTextPatchSchema = z.object({
  description: z.string().max(1000).nullable().optional(),
});

/** A partial update of one language's text; null or an empty string
 * restores a field's built-in text. */
const cookieBannerTextPatchSchema = z.object({
  title: z.string().max(200).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  categories: z
    .object({
      preferences: cookieCategoryTextPatchSchema.optional(),
      analytics: cookieCategoryTextPatchSchema.optional(),
      marketing: cookieCategoryTextPatchSchema.optional(),
    })
    .optional(),
});
export type UpdateCookieBannerText = z.infer<typeof cookieBannerTextPatchSchema>;

/** A partial update of the banner. Top-level text is the default
 * language's; `localized` changes other languages (null removes a
 * language's own text). */
export const updateCookieConsentSettingsSchema = cookieBannerTextPatchSchema.extend({
  enabled: z.boolean().optional(),
  policyUrl: z
    .string()
    .max(2048)
    .refine(
      isCookiePolicyUrl,
      "Use a path on the site (like /privacy) or an http(s) link.",
    )
    .nullable()
    .optional(),
  localized: z
    .record(z.string().max(20), cookieBannerTextPatchSchema.nullable())
    .optional()
    .describe(
      "Text for the site's translation languages, keyed by locale (e.g. fr). Same fields as the default-language text; null removes that language's own text so it shows the built-in text in that language.",
    ),
});
export type UpdateCookieConsentSettings = z.infer<
  typeof updateCookieConsentSettingsSchema
>;

/** The banner text in one language, with the categories in use only. */
const cookieBannerLanguageSchema = z.object({
  locale: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  categories: z.array(
    z.object({
      id: optionalCookieCategorySchema,
      description: z.string().nullable(),
      /** The names of the snippets that wait for the category, e.g.
       * "Google Analytics, PostHog"; null when none. */
      services: z.string().nullable(),
    }),
  ),
});
export type CookieBannerLanguage = z.infer<typeof cookieBannerLanguageSchema>;

/** Exactly what the banner showed at one revision, in every site language,
 * kept as proof of consent. Null text means the built-in text in that
 * language. */
export const cookieConsentSnapshotSchema = z.object({
  defaultLocale: z.string(),
  policyUrl: z.string().nullable(),
  /** The categories in use, in banner order. */
  categories: z.array(optionalCookieCategorySchema),
  /** The default language first. */
  languages: z.array(cookieBannerLanguageSchema),
});
export type CookieConsentSnapshot = z.infer<typeof cookieConsentSnapshotSchema>;

/** What the public site needs to show the banner. `categories` lists only
 * the categories in use; none means no banner. `languages` has the text of
 * every site language: the site picks the one of the page it renders. */
export const publicCookieConsentSchema = z.object({
  enabled: z.boolean(),
  revision: z.number().int(),
  categories: z.array(optionalCookieCategorySchema),
  policyUrl: z.string().nullable(),
  languages: z.array(cookieBannerLanguageSchema),
});
export type PublicCookieConsent = z.infer<typeof publicCookieConsentSchema>;

export const COOKIE_CONSENT_ACTIONS = ["accept_all", "reject_all", "custom"] as const;
export const cookieConsentActionSchema = z.enum(COOKIE_CONSENT_ACTIONS);
export type CookieConsentAction = z.infer<typeof cookieConsentActionSchema>;

/** A visitor's banner decision, posted by the public site. */
export const recordCookieConsentBodySchema = z
  .object({
    /** The random id in the visitor's consent cookie. */
    consentId: z.string().uuid(),
    revision: z.number().int().min(1),
    /** The accepted categories; `necessary` is implied. */
    categories: z.array(cookieCategorySchema).max(COOKIE_CATEGORIES.length),
    action: cookieConsentActionSchema,
    /** The language of the page the visitor decided on. */
    locale: z.string().max(20).optional(),
  })
  .strict();
export type RecordCookieConsentBody = z.infer<typeof recordCookieConsentBodySchema>;

/** One decision in the site's consent log. */
export const cookieConsentRecordSchema = z.object({
  id: z.string(),
  consentId: z.string(),
  revision: z.number().int(),
  /** Accepted categories, always including `necessary`. */
  categories: z.array(cookieCategorySchema),
  action: cookieConsentActionSchema,
  /** The language the banner was shown in. */
  locale: z.string().nullable(),
  /** The visitor's address with its last part removed. */
  anonymizedIp: z.string().nullable(),
  userAgent: z.string().nullable(),
  recordedAt: z.string(),
  /** What the banner showed at that revision. */
  shown: cookieConsentSnapshotSchema.nullable(),
});
export type CookieConsentRecord = z.infer<typeof cookieConsentRecordSchema>;

export const listCookieConsentsQuerySchema = z.object({
  /** The id from a visitor's consent cookie; omit for the newest decisions. */
  consentId: z.string().max(100).optional(),
  /** 1-based page number. */
  offset: z.coerce.number().int().min(1).optional(),
  itemsPerPage: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListCookieConsentsQuery = z.infer<typeof listCookieConsentsQuerySchema>;

export const teamSettingsSchema = z.object({
  title: z.string().nullable(),
  subtitle: z.string().nullable(),
  logo: mediaRefSchema.nullable(),
  themeId: themeReferenceSchema.nullable(),
  /** Custom code on the public site, in injection order. */
  codeSnippets: z.array(codeSnippetSchema),
  cookieConsent: cookieConsentSettingsSchema,
  /** The site's default language (pages i18n PRD P1). Docs share it. */
  defaultLocale: z.string(),
  /** Translation languages, without the default one. */
  locales: z.array(z.string()),
  /** The repository file that declares the languages (`site.json` or docs'
   * `_sections.json`); null while they're managed here. */
  languagesFile: z.string().nullable().optional(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const updateTeamSettingsBodySchema = z.object({
  title: z.string().max(200).nullable().optional(),
  subtitle: z.string().max(500).nullable().optional(),
  logo: mediaRefSchema.nullable().optional(),
  themeId: themeReferenceSchema.nullable().optional(),
  /** Owner-only: arbitrary script on the team's public site. */
  codeSnippets: codeSnippetsInputSchema.optional(),
  /** Like code snippets, owner-only: it changes what runs for visitors. */
  cookieConsent: updateCookieConsentSettingsSchema.optional(),
  /** Changing the default language needs a site without translations. */
  defaultLocale: z.string().max(20).optional(),
  locales: z.array(z.string().max(20)).max(50).optional(),
});

/** What `apps/sites` reads for a tenant's site shell — branding and
 * code snippets are public by nature (they ship in the page HTML),
 * nothing else (architecture.md §12.5). */
export const publicTeamSettingsSchema = z.object({
  title: z.string().nullable(),
  subtitle: z.string().nullable(),
  logo: mediaRefSchema.nullable(),
  themeId: themeReferenceSchema.nullable(),
  theme: z.record(z.any()).nullable(),
  codeSnippets: z.array(codeSnippetSchema),
  cookieConsent: publicCookieConsentSchema,
  /** From the live release's site.json; applied when no page matches. */
  redirects: z
    .array(
      z.object({ from: z.string(), to: z.string(), permanent: z.boolean().optional() }),
    )
    .optional(),
  /** From the live release's site.json: Markdown for AI agents, shown in
   * the site's `/llms.txt`. */
  agentInstructions: z.string().nullable().optional(),
  /** Host the site's links, canonical URLs and feeds point at; null while
   * the site has no public host. */
  canonicalHost: z.string().nullable(),
  /** The site's languages (pages i18n PRD P1): the default one and the
   * translation languages, in canonical codes. */
  defaultLocale: z.string().optional(),
  locales: z.array(z.string()).optional(),
  /** Pre-launch: robots disallow everything and pages are noindex. */
  hideFromSearch: z.boolean(),
  /** robots.txt disallows AI training crawlers. */
  blockAiTraining: z.boolean(),
});
