import type { REST } from "@discordjs/rest";
import {
  WebSocketManager,
  WebSocketShardEvents,
  WebSocketShardStatus,
} from "@discordjs/ws";
import {
  GatewayDispatchEvents,
  GatewayIntentBits,
  Routes,
  type APIChannel,
  type GatewayDispatchPayload,
  type GatewayMessageCreateDispatchData,
} from "discord-api-types/v10";
import type { PoolClient } from "pg";
import { pool } from "../../db/client";
import { logger } from "../../services/log";
import { incrementCounter } from "../../services/metrics";
import { findActiveConnection, setServerAccess, syncServers } from "../connections";
import { ingestChannelMessage } from "../ingest";
import { isDiscordRefusal } from "./api";
import { isFromPerson, toIncomingMessage, type DiscordPlace } from "./incoming";

const MAX_PLACES = 10_000;

/** Handles Discord's events, apart from the connection they arrive on. */
export function createDiscordEvents(rest: REST, botId: string) {
  /** Channels and threads seen, by ID. Their type and parent never change. */
  const places = new Map<string, DiscordPlace | null>();
  /** The role Discord made for the bot, by server. */
  const botRoles = new Map<string, string>();
  /** The last message being handled in each channel or thread. */
  const queues = new Map<string, Promise<void>>();

  async function findPlace(id: string): Promise<DiscordPlace | null> {
    const known = places.get(id);
    if (known !== undefined) return known;
    let place: DiscordPlace | null = null;
    try {
      const channel = (await rest.get(Routes.channel(id))) as APIChannel;
      place = {
        type: channel.type,
        name: channel.name ?? "",
        parentId: "parent_id" in channel ? (channel.parent_id ?? null) : null,
      };
    } catch (error) {
      // Try again on the next message if Discord couldn't say.
      if (!isDiscordRefusal(error)) throw error;
      return null;
    }
    if (places.size >= MAX_PLACES) places.clear();
    places.set(id, place);
    return place;
  }

  async function onMessage(message: GatewayMessageCreateDispatchData) {
    if (!message.guild_id || !isFromPerson(message)) return;
    const connection = await findActiveConnection("discord", message.guild_id);
    if (!connection?.config.channels?.length) return;
    const place = await findPlace(message.channel_id);
    if (!place) return;
    const incoming = toIncomingMessage({
      message,
      place,
      connection,
      botId,
      botRoleId: botRoles.get(message.guild_id),
    });
    if (!incoming) return;
    const result = await ingestChannelMessage(incoming);
    incrementCounter("channel_messages_total", { channel: "discord", result });
  }

  /** One message at a time per thread, in the order they were written. */
  function enqueueMessage(message: GatewayMessageCreateDispatchData) {
    const key = message.channel_id;
    const next = (queues.get(key) ?? Promise.resolve())
      .then(() => onMessage(message))
      .catch((error) => {
        logger.error(
          { error: error instanceof Error ? error.message : String(error) },
          "Discord message not saved",
        );
      })
      .finally(() => {
        if (queues.get(key) === next) queues.delete(key);
      });
    queues.set(key, next);
    return next;
  }

  return async function onEvent(event: GatewayDispatchPayload): Promise<void> {
    switch (event.t) {
      case GatewayDispatchEvents.MessageCreate:
        return enqueueMessage(event.d);
      case GatewayDispatchEvents.Ready:
        // Servers that removed us while we weren't connected.
        if ((event.d.shard?.[1] ?? 1) === 1)
          await syncServers(
            "discord",
            event.d.guilds.map((guild) => guild.id),
          );
        return;
      case GatewayDispatchEvents.GuildCreate: {
        const role = event.d.roles.find(({ tags }) => tags?.bot_id === botId);
        if (role) botRoles.set(event.d.id, role.id);
        await setServerAccess("discord", event.d.id, true);
        return;
      }
      case GatewayDispatchEvents.GuildDelete:
        // `unavailable` means Discord has an outage, not that we were removed.
        if (!event.d.unavailable) await setServerAccess("discord", event.d.id, false);
        return;
    }
  };
}

const LOCK_KEY = "frontlit:discord-gateway";
const CHECK_INTERVAL_MS = 5_000;
/** Time to connect before starting over. It doubles each time, because
 * Discord resets the token of a bot that logs in 1,000 times a day. */
const CONNECT_TIMEOUT_MS = 60_000;
const MAX_CONNECT_TIMEOUT_MS = 3_600_000;

/**
 * Listens to Discord from one API instance at a time: the one holding a
 * Postgres lock, which is free again as soon as that instance is gone
 * (docs/support-channels.md §8.1).
 */
export function startDiscordGateway(rest: REST, token: string, botId: string) {
  const onEvent = createDiscordEvents(rest, botId);
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let lock: PoolClient | null = null;
  let gateway: WebSocketManager | null = null;
  let deadline = 0;
  let timeoutMs = CONNECT_TIMEOUT_MS;

  async function takeLock(): Promise<boolean> {
    const client = await pool.connect();
    try {
      const { rows } = await client.query(
        "select pg_try_advisory_lock(hashtext($1)) as locked",
        [LOCK_KEY],
      );
      if (!rows[0].locked) {
        client.release();
        return false;
      }
    } catch (error) {
      client.release(true);
      throw error;
    }
    client.on("error", () => {});
    lock = client;
    return true;
  }

  async function disconnect() {
    const current = gateway;
    gateway = null;
    await current?.destroy({ reason: "Stopping" });
  }

  function connect() {
    const manager = new WebSocketManager({
      token,
      rest,
      intents:
        GatewayIntentBits.Guilds |
        GatewayIntentBits.GuildMessages |
        GatewayIntentBits.MessageContent,
    });
    manager.on(WebSocketShardEvents.Dispatch, (payload) => {
      onEvent(payload).catch((error) => logFailure("Discord event failed", error));
    });
    manager.on(WebSocketShardEvents.Ready, () => logger.info("Discord connected"));
    manager.on(WebSocketShardEvents.Error, (error) =>
      logFailure("Discord connection error", error),
    );
    manager.on(WebSocketShardEvents.SocketError, (error) =>
      logFailure("Discord connection error", error),
    );
    gateway = manager;
    deadline = Date.now() + timeoutMs;
    manager.connect().catch((error) => logFailure("Discord didn't connect", error));
  }

  async function check() {
    if (!lock) {
      if (!(await takeLock()) || stopped) return;
      connect();
      return;
    }
    try {
      await lock.query("select 1");
    } catch (error) {
      // The lock went with its connection, so another instance may have it.
      lock.release(true);
      lock = null;
      await disconnect();
      throw error;
    }
    const states = [...((await gateway?.fetchStatus())?.values() ?? [])];
    if (states.length && states.every((s) => s === WebSocketShardStatus.Ready)) {
      timeoutMs = CONNECT_TIMEOUT_MS;
      deadline = Date.now() + timeoutMs;
    } else if (Date.now() > deadline) {
      timeoutMs = Math.min(timeoutMs * 2, MAX_CONNECT_TIMEOUT_MS);
      await disconnect();
      connect();
    }
  }

  async function tick() {
    await check().catch((error) =>
      logFailure("Discord connection check failed", error),
    );
    if (!stopped) timer = setTimeout(tick, CHECK_INTERVAL_MS);
  }
  const running = tick();

  /** Lets another instance take over straight away. */
  return async function stop() {
    stopped = true;
    clearTimeout(timer);
    await running;
    await disconnect();
    lock?.release(true);
    lock = null;
  };
}

function logFailure(message: string, error: unknown) {
  logger.warn(
    { error: error instanceof Error ? error.message : String(error) },
    message,
  );
}
