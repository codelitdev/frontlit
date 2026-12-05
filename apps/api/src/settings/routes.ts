import { Router } from "express";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import { contract } from "@frontlit/api-contract";
import { requireAuth } from "../auth/middleware";
import { requireTeam } from "../auth/require-team";
import { authorizeHandlers } from "../auth/authorize";
import { settingsUpdateOperation } from "../auth/operation-policy";
import {
  getTeamSettings,
  InvalidSiteThemeReferenceError,
  updateTeamSettings,
} from "./queries";
import {
  languagesFile,
  SiteLanguagesError,
  updateSiteLanguages,
} from "../site/languages";
import { omitInternal, serializeDates } from "../utils/public";
import {
  deleteEspConfig,
  getEspConfig,
  testEspConfig,
  upsertEspConfig,
} from "../email/sendlit-client";
import { withSendlitKey } from "../email/proxy";

const router = Router();
router.use("/settings", requireAuth, requireTeam);

const s = initServer();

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

const teamSettingsContract = {
  get: contract.settings.get,
  update: contract.settings.update,
};

const impl = s.router(
  teamSettingsContract,
  authorizeHandlers(
    {
      get: async ({ req }) => {
        const teamId = (req as any).teamId;
        const settings = await getTeamSettings(teamId);
        return {
          status: 200,
          body: {
            ...toPublicSettings(settings),
            languagesFile: await languagesFile(teamId),
          },
        };
      },
      update: async ({ body, req }) => {
        try {
          const { defaultLocale, locales, ...rest } = body;
          const teamId = (req as any).teamId;
          await updateSiteLanguages(teamId, { defaultLocale, locales });
          const settings = await updateTeamSettings(teamId, rest);
          return {
            status: 200,
            body: {
              ...toPublicSettings(settings),
              languagesFile: await languagesFile(teamId),
            },
          };
        } catch (error) {
          if (error instanceof SiteLanguagesError) {
            return {
              status: 400,
              body: { error: error.message, code: error.code },
            };
          }
          if (error instanceof InvalidSiteThemeReferenceError) {
            return { status: 400, body: { error: error.message } };
          }
          throw error;
        }
      },
    },
    {
      get: "settings.get",
      update: (args) => settingsUpdateOperation(args.body),
    },
  ),
);

const espImpl = s.router(
  contract.settings.esp,
  authorizeHandlers(
    {
      get: async ({ req }) => withSendlitKey((req as any).teamId, getEspConfig) as any,
      upsert: async ({ body, req }) =>
        withSendlitKey((req as any).teamId, (apiKey) =>
          upsertEspConfig(apiKey, body),
        ) as any,
      remove: async ({ req }) => {
        const result = await withSendlitKey((req as any).teamId, deleteEspConfig);
        return (
          result.status === 200 ? { status: 204, body: undefined } : result
        ) as any;
      },
      test: async ({ body, req }) =>
        withSendlitKey((req as any).teamId, (apiKey) =>
          testEspConfig(apiKey, body.to),
        ) as any,
    },
    {
      get: "settings.esp.get",
      upsert: "settings.esp.upsert",
      remove: "settings.esp.remove",
      test: "settings.esp.test",
    },
  ),
);

createExpressEndpoints(teamSettingsContract, impl, router);
createExpressEndpoints(contract.settings.esp, espImpl, router);

export default router;
