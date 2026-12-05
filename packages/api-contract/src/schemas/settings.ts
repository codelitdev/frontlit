import { z } from "zod";
import { themeReferenceSchema } from "./themes";

/** Media reference shape used across pages/documents `socialImage`/
 * `featuredImage` (architecture.md §9.2) — the branding logo re-uses it. */
const mediaRefSchema = z.record(z.string(), z.unknown());

export const teamSettingsSchema = z.object({
  title: z.string().nullable(),
  subtitle: z.string().nullable(),
  logo: mediaRefSchema.nullable(),
  themeId: themeReferenceSchema.nullable(),
  codeInjectionHead: z.string().nullable(),
  codeInjectionBody: z.string().nullable(),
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
  // Size-capped per slot (architecture.md §12.5): arbitrary script is a
  // deliberate trust boundary, not an unbounded one.
  codeInjectionHead: z.string().max(16_384).nullable().optional(),
  codeInjectionBody: z.string().max(16_384).nullable().optional(),
  /** Changing the default language needs a site without translations. */
  defaultLocale: z.string().max(20).optional(),
  locales: z.array(z.string().max(20)).max(50).optional(),
});

/** What `apps/sites` reads for a tenant's site shell — branding and
 * injection snippets are public by nature (they ship in the page HTML),
 * nothing else (architecture.md §12.5). */
export const publicTeamSettingsSchema = z.object({
  title: z.string().nullable(),
  subtitle: z.string().nullable(),
  logo: mediaRefSchema.nullable(),
  themeId: themeReferenceSchema.nullable(),
  theme: z.record(z.any()).nullable(),
  codeInjectionHead: z.string().nullable(),
  codeInjectionBody: z.string().nullable(),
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
