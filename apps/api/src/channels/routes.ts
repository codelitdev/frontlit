import { Router } from "express";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import { contract } from "@frontlit/api-contract";
import { requireAuth } from "../auth/middleware";
import { requireTeam } from "../auth/require-team";
import { authorizeHandlers } from "../auth/authorize";
import {
  changeChannel,
  disconnectChannel,
  finishDiscordInstall,
  readChannelOptions,
  readChannels,
  startDiscordInstall,
  type ChannelActor,
  type ChannelUpdateError,
} from "./access";

const router = Router();
router.use("/channels", requireAuth, requireTeam);

function actorOf(req: any): ChannelActor {
  return {
    isOwner: Boolean(req.isOwner),
    permissions: req.effectivePermissions ?? [],
  };
}

function failure({ status, error, description }: ChannelUpdateError) {
  return { status, body: { error, error_description: description } } as any;
}

const s = initServer();
const impl = s.router(
  contract.channels,
  authorizeHandlers(
    {
      list: async ({ req }) => ({
        status: 200,
        body: await readChannels((req as any).teamId, actorOf(req)),
      }),
      update: async ({ params, body, req }) => {
        const result = await changeChannel(
          (req as any).teamId,
          actorOf(req),
          params.connectionId,
          body,
        );
        if ("status" in result) return failure(result);
        return { status: 200, body: result.connection };
      },
      disconnect: async ({ params, req }) => {
        const result = await disconnectChannel(
          (req as any).teamId,
          actorOf(req),
          params.connectionId,
        );
        if ("status" in result) return failure(result);
        return { status: 204, body: undefined };
      },
      options: async ({ params, req }) => {
        const result = await readChannelOptions(
          (req as any).teamId,
          actorOf(req),
          params.connectionId,
        );
        if ("status" in result) return failure(result);
        return { status: 200, body: result.options };
      },
      installDiscord: async ({ req }) => {
        const { teamId, accountId } = req as any;
        const result = startDiscordInstall(teamId, accountId);
        if ("status" in result) return failure(result);
        return { status: 200, body: result };
      },
      connectDiscord: async ({ body, req }) => {
        const { teamId, accountId } = req as any;
        const result = await finishDiscordInstall(teamId, accountId, body);
        if ("status" in result) return failure(result);
        return { status: 200, body: result.connection };
      },
    },
    {
      list: "channels.list",
      update: "channels.update",
      disconnect: "channels.disconnect",
      options: "channels.options",
      installDiscord: "channels.installDiscord",
      connectDiscord: "channels.connectDiscord",
    },
  ),
);

createExpressEndpoints(contract.channels, impl, router);

export default router;
