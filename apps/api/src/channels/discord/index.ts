import { channelAdapters } from "../adapter";
import { createDiscordAdapter } from "./adapter";
import { createDiscordRest, getDiscordConfig } from "./api";
import { startDiscordGateway } from "./gateway";

/** Starts the Discord bot, if this server has one. */
export function startDiscord(): () => Promise<void> {
  const config = getDiscordConfig();
  if (!config) return async () => {};
  const rest = createDiscordRest(config.botToken);
  // An application and its bot have the same ID.
  channelAdapters.discord = createDiscordAdapter(rest, config.clientId);
  return startDiscordGateway(rest, config.botToken, config.clientId);
}
