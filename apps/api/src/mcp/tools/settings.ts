import type { McpToolRegistrar } from "../tool-registry";
import { z } from "zod";
import {
  cookieConsentRecordSchema,
  paginated,
  teamSettingsSchema,
  updateTeamSettingsBodySchema,
} from "@frontlit/api-contract";
import { getTeamSettings, updateTeamSettings } from "../../settings/queries";
import { AUTH_ERROR, INTERNAL_ERROR, jsonResult } from "./responses";
import { getTeamId } from "./auth";
import {
  languagesFile,
  SiteLanguagesError,
  updateSiteLanguages,
} from "../../site/languages";
import { toTeamSettingsDto } from "../../settings/dto";
import { CookieConsentSettingsError } from "../../settings/cookie-consent";
import { listCookieConsents } from "../../settings/cookie-consent-log";
import { listPagingInput, listPaging } from "./paging";

export function registerSettingsTools(server: McpToolRegistrar): void {
  server.registerTool(
    "get_team_settings",
    {
      description:
        "Gets the current team's branding (title, subtitle, logo), code-injection settings (each field's code and the cookie consent categories it waits for), the cookie banner (cookieConsent: enabled, revision, the default language's text, localized text per translation language, policy link, per-category text and the categories in use) and site languages (defaultLocale, plus locales: the translation languages pages and docs can use). languagesFile, when set, is the repository file that declares the languages (site.json or _sections.json); change them there.",
      inputSchema: {},
      outputSchema: teamSettingsSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async (_args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        return jsonResult({
          ...toTeamSettingsDto(await getTeamSettings(teamId)),
          languagesFile: await languagesFile(teamId),
        });
      } catch {
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "update_team_settings",
    {
      description:
        'Updates the current team\'s branding, code-injection settings, cookie banner and/or site languages. Removing a language takes its translations off the live site and keeps their drafts. Languages can\'t be changed here while a repository declares them (see languagesFile in get_team_settings). Code injection fields wait for visitor consent to their cookie categories (default analytics and marketing; ["necessary"] runs at once); markup tagged type="text/plain" data-category="..." waits for its own category. The banner lists only the categories in use; its revision goes up automatically when what it shows changes, so visitors are asked again. Turning the banner off (cookieConsent.enabled=false) runs all code without asking. Editing code injection, its categories or the cookie banner requires the caller to hold the team owner role (session auth only) — it\'s arbitrary script on the team\'s own public site.',
      inputSchema: {
        title: z.string().max(200).optional(),
        subtitle: z.string().max(500).optional(),
        logo: z.record(z.any()).nullable().optional(),
        codeInjectionHead: z.string().max(16_384).nullable().optional(),
        codeInjectionBody: z.string().max(16_384).nullable().optional(),
        codeInjectionHeadCategories:
          updateTeamSettingsBodySchema.shape.codeInjectionHeadCategories,
        codeInjectionBodyCategories:
          updateTeamSettingsBodySchema.shape.codeInjectionBodyCategories,
        cookieConsent: updateTeamSettingsBodySchema.shape.cookieConsent.describe(
          "Cookie banner changes: enabled, policyUrl (one link for every language: a site path like /privacy or an http(s) link), and the default language's title, description and categories.{preferences|analytics|marketing}.{description,services}. localized.<locale> takes the same text fields for a translation language (e.g. localized.fr.title); a language without its own text shows the built-in text in that language. Null or empty restores the built-in text; localized.<locale>=null removes that language's own text.",
        ),
        defaultLocale: z
          .string()
          .max(20)
          .optional()
          .describe("The site's default language; fixed once translations exist."),
        locales: z
          .array(z.string().max(20))
          .max(50)
          .optional()
          .describe(
            "Translation languages for pages and docs, replacing the list: en, fr, de, es, pt-BR, ja, zh-CN.",
          ),
      },
      outputSchema: teamSettingsSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        const { defaultLocale, locales, ...rest } = args;
        await updateSiteLanguages(teamId, { defaultLocale, locales });
        return jsonResult({
          ...toTeamSettingsDto(await updateTeamSettings(teamId, rest)),
          languagesFile: await languagesFile(teamId),
        });
      } catch (error) {
        if (
          error instanceof SiteLanguagesError ||
          error instanceof CookieConsentSettingsError
        )
          return {
            ...jsonResult({ error: error.message, code: error.code }),
            isError: true,
          };
        return INTERNAL_ERROR;
      }
    },
  );

  server.registerTool(
    "list_cookie_consents",
    {
      description:
        "Looks up visitors' cookie banner decisions in the site's consent log, newest first, as proof of consent. Each entry has the visitor's consent ID (from their consent cookie), the accepted categories, the action (accept_all, reject_all or custom), the banner language, the anonymized IP address, the browser, the time, and what the banner showed at that revision. Pass consentId to find one visitor's decisions. Entries are kept 12 months. Requires the team owner role.",
      inputSchema: {
        consentId: z
          .string()
          .max(100)
          .optional()
          .describe(
            "The id from the visitor's consent cookie. Omit for the newest decisions.",
          ),
        ...listPagingInput,
      },
      outputSchema: paginated(cookieConsentRecordSchema),
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      try {
        return jsonResult(
          await listCookieConsents({
            teamId,
            consentId: args.consentId,
            ...listPaging(args),
          }),
        );
      } catch {
        return INTERNAL_ERROR;
      }
    },
  );
}
