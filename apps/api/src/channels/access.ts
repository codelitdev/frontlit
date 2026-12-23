import type { Channel, ChannelOptions, TeamPermission } from "@frontlit/api-contract";
import { getResolvedAiConfig } from "../ai/queries";
import { getLanguageModel } from "../ai/provider";
import { serializeDates } from "../utils/public";
import { logger } from "../services/log";
import { getDiscordConfig } from "./discord/api";
import {
  discordInstallUrl,
  exchangeDiscordCode,
  isValidState,
} from "./discord/install";
import {
  ChannelSettingsError,
  connectServer,
  disconnectServer,
  getChannelConnection,
  getChannelOptions,
  listChoosableSections,
  listTeamChannels,
  updateChannelConnection,
  type ChannelConnection,
  type ChannelPatch,
} from "./connections";

/** Who is asking, from REST or MCP. */
export type ChannelActor = {
  isOwner: boolean;
  permissions: readonly string[];
  /** What an OAuth app was granted; it limits even the team owner. */
  scopes?: readonly string[];
};

function permissionFor(channel: Channel, action: "read" | "write"): TeamPermission {
  return channel === "web" ? `chatbot:${action}` : `helpdesk:${action}`;
}

function can(actor: ChannelActor, channel: Channel, action: "read" | "write") {
  const permission = permissionFor(channel, action);
  if (actor.scopes && !actor.scopes.includes(permission)) return false;
  return actor.isOwner || actor.permissions.includes(permission);
}

function toPublic({
  id,
  teamId,
  externalId,
  config,
  ...connection
}: ChannelConnection) {
  return {
    ...serializeDates(connection),
    listensIn: config.channels ?? [],
    staffRoleIds: config.staffRoleIds ?? [],
  };
}

export async function isAiConfigured(teamId: string): Promise<boolean> {
  return Boolean(await getLanguageModel(await getResolvedAiConfig(teamId), "chatbot"));
}

/** The channels the actor may read, with what their settings page needs. */
export async function readChannels(teamId: string, actor: ChannelActor) {
  const [aiConfigured, connections, docSections] = await Promise.all([
    isAiConfigured(teamId),
    listTeamChannels(teamId),
    listChoosableSections(teamId),
  ]);
  return {
    aiConfigured,
    items: connections
      .filter((connection) => can(actor, connection.channel, "read"))
      .map(toPublic),
    connectable: getDiscordConfig() ? (["discord"] as Channel[]) : [],
    docSections,
  };
}

export type ChannelUpdateError = {
  status: 400 | 403 | 404 | 409 | 502;
  error: string;
  description: string;
};

/** The connection, if the actor may change it. */
export async function findWritable(
  teamId: string,
  actor: ChannelActor,
  connectionId: string,
): Promise<{ connection: ChannelConnection } | ChannelUpdateError> {
  const connection = await getChannelConnection(teamId, connectionId);
  if (
    !connection ||
    connection.status === "disconnected" ||
    !(can(actor, connection.channel, "read") || can(actor, connection.channel, "write"))
  )
    return { status: 404, error: "not_found", description: "Channel not found." };
  if (!can(actor, connection.channel, "write"))
    return {
      status: 403,
      error: "insufficient_permission",
      description: `${permissionFor(connection.channel, "write")} is required to change this channel.`,
    };
  return { connection };
}

function refusal(error: unknown): ChannelUpdateError {
  if (error instanceof ChannelSettingsError)
    return { status: 400, error: error.code, description: error.message };
  throw error;
}

export async function changeChannel(
  teamId: string,
  actor: ChannelActor,
  connectionId: string,
  patch: ChannelPatch,
): Promise<{ connection: ReturnType<typeof toPublic> } | ChannelUpdateError> {
  const found = await findWritable(teamId, actor, connectionId);
  if (!("connection" in found)) return found;
  if (patch.autoReply && !(await isAiConfigured(teamId)))
    return {
      status: 409,
      error: "ai_required",
      description: "Configure AI before enabling auto-reply.",
    };
  try {
    return {
      connection: toPublic(await updateChannelConnection(found.connection, patch)),
    };
  } catch (error) {
    return refusal(error);
  }
}

export async function disconnectChannel(
  teamId: string,
  actor: ChannelActor,
  connectionId: string,
): Promise<{ ok: true } | ChannelUpdateError> {
  const found = await findWritable(teamId, actor, connectionId);
  if (!("connection" in found)) return found;
  try {
    await disconnectServer(found.connection);
    return { ok: true };
  } catch (error) {
    return refusal(error);
  }
}

export async function readChannelOptions(
  teamId: string,
  actor: ChannelActor,
  connectionId: string,
): Promise<{ options: ChannelOptions } | ChannelUpdateError> {
  const found = await findWritable(teamId, actor, connectionId);
  if (!("connection" in found)) return found;
  try {
    return { options: await getChannelOptions(found.connection) };
  } catch (error) {
    if (error instanceof ChannelSettingsError) return refusal(error);
    logger.warn({ error: String(error) }, "Chat app options not loaded");
    return {
      status: 502,
      error: "chat_app_unavailable",
      description: "Couldn't load the server's channels. Try again in a moment.",
    };
  }
}

const NO_DISCORD: ChannelUpdateError = {
  status: 404,
  error: "not_configured",
  description: "Discord isn't set up on this FrontLit server.",
};

/** The link that adds the bot to a server. */
export function startDiscordInstall(
  teamId: string,
  accountId: string,
): { url: string } | ChannelUpdateError {
  const config = getDiscordConfig();
  return config
    ? { url: discordInstallUrl(config, { teamId, accountId }) }
    : NO_DISCORD;
}

export async function finishDiscordInstall(
  teamId: string,
  accountId: string,
  input: { code: string; state: string },
): Promise<{ connection: ReturnType<typeof toPublic> } | ChannelUpdateError> {
  const config = getDiscordConfig();
  if (!config) return NO_DISCORD;
  const guild = isValidState(input.state, { teamId, accountId })
    ? await exchangeDiscordCode(config, input.code)
    : null;
  if (!guild)
    return {
      status: 400,
      error: "install_expired",
      description: "This link has expired. Connect Discord again.",
    };
  const connection = await connectServer({
    teamId,
    channel: "discord",
    externalId: guild.id,
    name: guild.name,
  });
  if (!connection)
    return {
      status: 409,
      error: "server_taken",
      description: `${guild.name} is already connected to another FrontLit workspace. Disconnect it there first.`,
    };
  return { connection: toPublic(connection) };
}
