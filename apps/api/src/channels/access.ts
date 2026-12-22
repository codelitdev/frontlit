import type { Channel, TeamPermission } from "@frontlit/api-contract";
import { getResolvedAiConfig } from "../ai/queries";
import { getLanguageModel } from "../ai/provider";
import { serializeDates } from "../utils/public";
import {
  ChannelSettingsError,
  getChannelConnection,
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
  status,
  name,
  externalId,
  config,
  ...connection
}: ChannelConnection) {
  return serializeDates(connection);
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
    docSections,
  };
}

export type ChannelUpdateError = {
  status: 400 | 403 | 404 | 409;
  error: string;
  description: string;
};

export async function changeChannel(
  teamId: string,
  actor: ChannelActor,
  connectionId: string,
  patch: ChannelPatch,
): Promise<{ connection: ReturnType<typeof toPublic> } | ChannelUpdateError> {
  const connection = await getChannelConnection(teamId, connectionId);
  if (
    !connection ||
    !(can(actor, connection.channel, "read") || can(actor, connection.channel, "write"))
  )
    return { status: 404, error: "not_found", description: "Channel not found." };
  if (!can(actor, connection.channel, "write"))
    return {
      status: 403,
      error: "insufficient_permission",
      description: `${permissionFor(connection.channel, "write")} is required to change this channel.`,
    };
  if (patch.autoReply && !(await isAiConfigured(teamId)))
    return {
      status: 409,
      error: "ai_required",
      description: "Configure AI before enabling auto-reply.",
    };
  try {
    return { connection: toPublic(await updateChannelConnection(connection, patch)) };
  } catch (error) {
    if (error instanceof ChannelSettingsError)
      return { status: 400, error: error.code, description: error.message };
    throw error;
  }
}
