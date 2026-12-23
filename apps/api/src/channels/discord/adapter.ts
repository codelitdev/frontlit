import { createHash } from "node:crypto";
import type { REST } from "@discordjs/rest";
import {
  ChannelType,
  MessageFlags,
  Routes,
  type APIChannel,
  type APIGuildCategoryChannel,
  type APIGuildForumChannel,
  type APIGuildMember,
  type APIMessage,
  type APIRole,
  type APITextChannel,
} from "discord-api-types/v10";
import { ChannelSendError, type ChannelAdapter } from "../adapter";
import { DISCORD_ERRORS, isDiscordError, isDiscordRefusal, toSendError } from "./api";
import { missingPermissions } from "./permissions";

/** Discord allows 25 characters. */
const shortNonce = (nonce: string) =>
  createHash("sha256").update(nonce).digest("base64url").slice(0, 25);

export function createDiscordAdapter(rest: REST, botId: string): ChannelAdapter {
  async function post(threadId: string, text: string, nonce: string) {
    const message = (await rest.post(Routes.channelMessages(threadId), {
      body: {
        content: text,
        nonce: shortNonce(nonce),
        enforce_nonce: true,
        allowed_mentions: { parse: [] },
        // The sources would each get a large preview.
        flags: MessageFlags.SuppressEmbeds,
      },
    })) as APIMessage;
    return { externalMessageId: message.id };
  }

  /** Opens the thread for a mention. It gets the mentioning message's ID. */
  async function openThread(channelId: string, messageId: string, subject: string) {
    try {
      await rest.post(Routes.threads(channelId, messageId), {
        body: { name: subject.slice(0, 100) || "Question" },
      });
    } catch (error) {
      if (!isDiscordError(error, DISCORD_ERRORS.threadExists)) throw error;
    }
  }

  /** Runs `action` in the thread, opening it first if it isn't there yet. */
  async function inThread<T>(
    thread: { channelId: string | null; conversationId: string; subject: string },
    action: () => Promise<T>,
  ): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (!thread.channelId || !isDiscordError(error, DISCORD_ERRORS.unknownChannel))
        throw error;
      await openThread(thread.channelId, thread.conversationId, thread.subject);
      return await action();
    }
  }

  return {
    maxLength: 2000,

    async send({ connection, channelId, conversationId, subject, text, nonce }) {
      try {
        return await inThread({ channelId, conversationId, subject }, () =>
          post(conversationId, text, nonce),
        );
      } catch (error) {
        // Not allowed in this thread, or not in the server at all?
        if (isDiscordRefusal(error) && !(await isMember(connection.externalId!)))
          throw new ChannelSendError(
            "The bot was removed from the Discord server",
            "access_lost",
          );
        throw toSendError(error);
      }
    },

    async showTyping(thread) {
      await inThread(thread, () =>
        rest.post(Routes.channelTyping(thread.conversationId)),
      );
    },

    async options(connection) {
      const guildId = connection.externalId!;
      const [channels, roles, me] = (await Promise.all([
        rest.get(Routes.guildChannels(guildId)),
        rest.get(Routes.guildRoles(guildId)),
        rest.get(Routes.guildMember(guildId, botId)),
      ])) as [APIChannel[], APIRole[], APIGuildMember];
      const groups = new Map(
        channels
          .filter(
            (channel): channel is APIGuildCategoryChannel =>
              channel.type === ChannelType.GuildCategory,
          )
          .map((group) => [group.id, group]),
      );
      const position = (channel: APITextChannel | APIGuildForumChannel) =>
        (groups.get(channel.parent_id ?? "")?.position ?? -1) * 1000 + channel.position;
      return {
        channels: channels
          .filter(
            (channel): channel is APITextChannel | APIGuildForumChannel =>
              channel.type === ChannelType.GuildText ||
              channel.type === ChannelType.GuildForum,
          )
          .sort((a, b) => position(a) - position(b))
          .map((channel) => ({
            id: channel.id,
            name: channel.name,
            kind:
              channel.type === ChannelType.GuildForum
                ? ("forum" as const)
                : ("text" as const),
            group: groups.get(channel.parent_id ?? "")?.name ?? null,
            missingPermissions: missingPermissions({
              guildId,
              botId,
              botRoleIds: me.roles,
              roles,
              overwrites: channel.permission_overwrites ?? [],
            }),
          })),
        // Bots' own roles and @everyone can't mark a teammate.
        roles: roles
          .filter((role) => !role.managed && role.id !== guildId)
          .sort((a, b) => b.position - a.position)
          .map(({ id, name }) => ({ id, name })),
      };
    },

    async leave(connection) {
      await rest.delete(Routes.userGuild(connection.externalId!));
    },
  };

  async function isMember(guildId: string): Promise<boolean> {
    try {
      await rest.get(Routes.guild(guildId));
      return true;
    } catch (error) {
      // Anything else, like an outage, doesn't say we were removed.
      return !isDiscordRefusal(error);
    }
  }
}
