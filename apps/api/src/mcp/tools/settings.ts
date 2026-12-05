import type { McpToolRegistrar } from "../tool-registry";
import { z } from "zod";
import { teamSettingsSchema } from "@frontlit/api-contract";
import { getTeamSettings, updateTeamSettings } from "../../settings/queries";
import { AUTH_ERROR, INTERNAL_ERROR, jsonResult } from "./responses";
import { getTeamId } from "./auth";
import {
  languagesFile,
  SiteLanguagesError,
  updateSiteLanguages,
} from "../../site/languages";
import { omitInternal, serializeDates } from "../../utils/public";

function toPublicSettings<T extends Record<string, unknown>>(settings: T) {
  return serializeDates(
    omitInternal(
      settings,
      "teamId",
      "draftSharedWidgets",
      "draftLocalizedWidgets",
      "activeReleaseId",
    ),
  );
}

export function registerSettingsTools(server: McpToolRegistrar): void {
  server.registerTool(
    "get_team_settings",
    {
      description:
        "Gets the current team's branding (title, subtitle, logo), code-injection settings and site languages (defaultLocale, plus locales: the translation languages pages and docs can use). languagesFile, when set, is the repository file that declares the languages (site.json or _sections.json); change them there.",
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
          ...toPublicSettings(await getTeamSettings(teamId)),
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
        "Updates the current team's branding, code-injection settings and/or site languages. Removing a language takes its translations off the live site and keeps their drafts. Languages can't be changed here while a repository declares them (see languagesFile in get_team_settings). Editing code injection requires the caller to hold the team owner role (session auth only) — it's arbitrary script on the team's own public site.",
      inputSchema: {
        title: z.string().max(200).optional(),
        subtitle: z.string().max(500).optional(),
        logo: z.record(z.any()).nullable().optional(),
        codeInjectionHead: z.string().max(16_384).nullable().optional(),
        codeInjectionBody: z.string().max(16_384).nullable().optional(),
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
          ...toPublicSettings(await updateTeamSettings(teamId, rest)),
          languagesFile: await languagesFile(teamId),
        });
      } catch (error) {
        if (error instanceof SiteLanguagesError)
          return {
            ...jsonResult({ error: error.message, code: error.code }),
            isError: true,
          };
        return INTERNAL_ERROR;
      }
    },
  );
}
