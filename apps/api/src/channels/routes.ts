import { Router } from "express";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import { contract } from "@frontlit/api-contract";
import { requireAuth } from "../auth/middleware";
import { requireTeam } from "../auth/require-team";
import { authorizeHandlers } from "../auth/authorize";
import {
  changeChannel,
  disconnectChannel,
  findWritable,
  finishDiscordInstall,
  readChannelOptions,
  readChannels,
  startDiscordInstall,
  type ChannelActor,
  type ChannelUpdateError,
} from "./access";
import type { ChannelConnection } from "./connections";
import {
  listChannelTools,
  removeChannelTool,
  saveChannelTool,
  testChannelTool,
} from "../mcp-connections/channel-tools";
import { respond } from "../mcp-connections/respond";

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

/** Runs the action on a channel that the person may change. */
async function withChannel<S extends number, T>(
  req: any,
  connectionId: string,
  status: S,
  action: (channel: ChannelConnection) => Promise<T>,
) {
  const found = await findWritable(req.teamId, actorOf(req), connectionId);
  if (!("connection" in found)) return failure(found);
  return respond(status, () => action(found.connection));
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
      tools: ({ params, req }) =>
        withChannel(req, params.connectionId, 200, listChannelTools),
      saveTool: ({ params, body, req }) =>
        withChannel(req, params.connectionId, 200, (channel) =>
          saveChannelTool(channel, body),
        ),
      removeTool: ({ params, req }) =>
        withChannel(req, params.connectionId, 204, (channel) =>
          removeChannelTool(channel, params.toolId),
        ),
      testTool: ({ params, body, req }) =>
        withChannel(req, params.connectionId, 200, (channel) =>
          testChannelTool(channel, body),
        ),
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
      tools: "channels.tools",
      saveTool: "channels.saveTool",
      removeTool: "channels.removeTool",
      testTool: "channels.testTool",
      installDiscord: "channels.installDiscord",
      connectDiscord: "channels.connectDiscord",
    },
  ),
);

createExpressEndpoints(contract.channels, impl, router);

export default router;
