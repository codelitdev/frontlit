import type { McpToolRegistrar } from "../tool-registry";
import {
  channelConnectionSchema,
  channelsSchema,
  updateChannelBodySchema,
} from "@frontlit/api-contract";
import { z } from "zod";
import { AUTH_ERROR, jsonResult } from "./responses";
import { getTeamId } from "./auth";
import { getFrontLitMcpAuthInfo } from "../auth-context";
import {
  changeChannel,
  disconnectChannel,
  readChannels,
  type ChannelActor,
} from "../../channels/access";

function actorOf(extra: any): ChannelActor {
  const auth = getFrontLitMcpAuthInfo(extra);
  return {
    // An API key acts for the whole team.
    isOwner: auth?.extra.isOwner === true || auth?.extra.authKind === "api_key",
    permissions: auth?.extra.permissions ?? [],
    scopes: auth?.extra.authKind === "oauth" ? auth.scopes : undefined,
  };
}

export function registerChannelTools(server: McpToolRegistrar): void {
  server.registerTool(
    "list_channels",
    {
      description:
        "Lists the team's support channels (`web` is the chat widget, `email` is the support form, email and API tickets, `discord` is a connected Discord server) with their AI reply settings and the published content each answers from. A null contentScope means everything published.",
      inputSchema: {},
      outputSchema: channelsSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async (_args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      return jsonResult(await readChannels(teamId, actorOf(extra)));
    },
  );

  server.registerTool(
    "update_channel",
    {
      description:
        "Updates one support channel's AI reply settings and the published content it answers from. Get connectionId and docSections from list_channels. Only the supplied fields change. status, listensInIds and staffRoleIds are for chat apps only. contentScope is replaced whole, and null means everything published.",
      inputSchema: {
        connectionId: z.string(),
        ...updateChannelBodySchema.shape,
      },
      outputSchema: channelConnectionSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      const { connectionId, ...input } = args;
      const patch = updateChannelBodySchema.parse(input);
      const result = await changeChannel(teamId, actorOf(extra), connectionId, patch);
      if ("status" in result)
        return {
          isError: true,
          content: [{ type: "text", text: `${result.error}: ${result.description}` }],
        };
      return jsonResult(result.connection);
    },
  );

  server.registerTool(
    "disconnect_channel",
    {
      description:
        "Disconnects a chat app such as a Discord server: the bot leaves it and stops answering. Its tickets stay in the inbox. Connecting again takes a person, in the dashboard.",
      inputSchema: { connectionId: z.string() },
      outputSchema: { ok: z.boolean() },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    async (args: any, extra: any) => {
      const teamId = getTeamId(extra);
      if (!teamId) return AUTH_ERROR;
      const result = await disconnectChannel(teamId, actorOf(extra), args.connectionId);
      if ("status" in result)
        return {
          isError: true,
          content: [{ type: "text", text: `${result.error}: ${result.description}` }],
        };
      return jsonResult(result);
    },
  );
}
