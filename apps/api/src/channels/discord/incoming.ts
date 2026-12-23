import {
  ChannelType,
  MessageType,
  type GatewayMessageCreateDispatchData,
} from "discord-api-types/v10";
import type { IncomingMessage } from "../ingest";

/** The parts of a Discord channel or thread that matter here. */
export type DiscordPlace = {
  type: ChannelType;
  name: string;
  /** The channel a thread is in. */
  parentId: string | null;
};

type DiscordMessage = Pick<
  GatewayMessageCreateDispatchData,
  "content" | "mentions" | "attachments"
>;

/** A message as people read it: names instead of IDs. */
function readableText(message: DiscordMessage, botId: string, botRoleId?: string) {
  let text = message.content
    .replaceAll(new RegExp(`<@!?${botId}>`, "g"), "")
    .replaceAll(/<a?(:\w+:)\d+>/g, "$1");
  if (botRoleId) text = text.replaceAll(`<@&${botRoleId}>`, "");
  for (const user of message.mentions)
    text = text.replaceAll(
      new RegExp(`<@!?${user.id}>`, "g"),
      () => `@${user.global_name ?? user.username}`,
    );
  // Files stay in Discord; their links stop working after a day.
  const files = message.attachments.map((file) => `[File: ${file.filename}]`);
  return [text.trim(), ...files].filter(Boolean).join("\n");
}

/** Whether a message, as `readableText` wrote it, came with a file. */
export function mentionsFile(text: string): boolean {
  return /^\[File: .+\]$/m.test(text);
}

/**
 * Turns a Discord message into the shape every chat app shares, or null if
 * it can't matter to support: written by a bot, a notice such as "Sam pinned
 * a message", or talk in a channel that doesn't mention us.
 */
export function toIncomingMessage(input: {
  message: GatewayMessageCreateDispatchData;
  place: DiscordPlace;
  connection: { id: string; config: { staffRoleIds?: string[] } };
  botId: string;
  /** The role Discord makes for the bot. People often pick it instead of the
   * bot itself, because both have the same name. */
  botRoleId?: string;
}): IncomingMessage | null {
  const { message, place, connection, botId, botRoleId } = input;
  if (!isFromPerson(message)) return null;

  const mentionsBot =
    message.mentions.some((user) => user.id === botId) ||
    (!!botRoleId && message.mention_roles.includes(botRoleId));
  const inThread = place.type === ChannelType.PublicThread;
  if (!inThread && !(place.type === ChannelType.GuildText && mentionsBot)) return null;

  // A forum post's first message has the post's ID.
  const startsConversation = inThread && message.id === message.channel_id;
  const text = readableText(message, botId, botRoleId);
  // A mention becomes a thread with the message's ID.
  const conversationId = inThread ? message.channel_id : message.id;
  const quoted = message.referenced_message;
  return {
    connectionId: connection.id,
    conversationId,
    channelId: inThread ? (place.parentId ?? undefined) : message.channel_id,
    externalMessageId: message.id,
    author: {
      id: message.author.id,
      name:
        message.member?.nick ?? message.author.global_name ?? message.author.username,
      isStaff: (message.member?.roles ?? []).some((role) =>
        connection.config.staffRoleIds?.includes(role),
      ),
    },
    // The title is often the question.
    text: startsConversation ? `${place.name}\n\n${text}`.trim() : text,
    quoted: quoted
      ? {
          externalMessageId: quoted.id,
          text: readableText(quoted, botId, botRoleId),
        }
      : undefined,
    mentionsBot,
    startsConversation,
    audience: "public",
    url: `https://discord.com/channels/${message.guild_id}/${conversationId}`,
  };
}

/** False for bots, webhooks and Discord's own notices. */
export function isFromPerson(message: GatewayMessageCreateDispatchData): boolean {
  return (
    !message.author.bot &&
    !message.webhook_id &&
    (message.type === MessageType.Default || message.type === MessageType.Reply)
  );
}
