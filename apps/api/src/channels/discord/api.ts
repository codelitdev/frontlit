import { DiscordAPIError, REST, RateLimitError } from "@discordjs/rest";
import { ChannelSendError } from "../adapter";

export type DiscordConfig = {
  botToken: string;
  clientId: string;
  clientSecret: string;
};

/** Null when this server has no Discord app (docs/support-channels.md §8.1). */
export function getDiscordConfig(env = process.env): DiscordConfig | null {
  const botToken = env.DISCORD_BOT_TOKEN;
  const clientId = env.DISCORD_CLIENT_ID;
  const clientSecret = env.DISCORD_CLIENT_SECRET;
  return botToken && clientId && clientSecret
    ? { botToken, clientId, clientSecret }
    : null;
}

export function createDiscordRest(botToken: string): REST {
  return new REST({
    version: "10",
    timeout: 15_000,
    // The outbox waits and retries, so that one busy thread doesn't hold up
    // the others.
    retries: 0,
    rejectOnRateLimit: () => true,
  }).setToken(botToken);
}

/** Discord's error codes: https://discord.com/developers/docs/topics/opcodes-and-status-codes */
export const DISCORD_ERRORS = {
  unknownChannel: 10003,
  unknownGuild: 10004,
  threadExists: 160004,
} as const;

export function isDiscordError(error: unknown, code: number): boolean {
  return error instanceof DiscordAPIError && error.code === code;
}

/** Whether Discord says the bot isn't in the server or channel. */
export function isDiscordRefusal(error: unknown): boolean {
  return (
    error instanceof DiscordAPIError && (error.status === 403 || error.status === 404)
  );
}

export function toSendError(error: unknown): ChannelSendError {
  if (error instanceof ChannelSendError) return error;
  if (error instanceof RateLimitError)
    return new ChannelSendError("Discord rate limit", "retry", error.retryAfter);
  if (error instanceof DiscordAPIError) {
    // 401 means our own bot token is wrong, which isn't the team's doing.
    const temporary = error.status === 401 || error.status === 429;
    return new ChannelSendError(
      error.status === 403
        ? "The bot isn't allowed to post there. Its page in Settings → Channels shows what to change."
        : `Discord: ${error.message}`,
      temporary || error.status >= 500 ? "retry" : "rejected",
    );
  }
  return new ChannelSendError(
    error instanceof Error ? error.message : String(error),
    "retry",
  );
}
