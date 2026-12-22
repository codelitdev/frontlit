import { and, asc, desc, eq, ne, notInArray, sql } from "drizzle-orm";
import type { Channel, ChannelOptions, ContentScope } from "@frontlit/api-contract";
import { db } from "../db/client";
import { channelConnections, documentationSettings, type tickets } from "../db/schema";
import { getPublication } from "../documentation/publications";
import { listDocSections } from "../documentation/queries";
import { normalizeInboxText } from "../inbox-ai/normalize";
import { invalidateSiteCache, siteTags } from "../services/site-cache";
import { isUniqueConstraintViolation } from "../utils/slug";
import { channelAdapters } from "./adapter";

export type ChannelConnection = typeof channelConnections.$inferSelect;

export type ChannelPatch = Partial<
  Pick<
    ChannelConnection,
    | "autoReply"
    | "escalateOnVisitorRequest"
    | "escalateWhenUnsure"
    | "escalateTopics"
    | "escalateAfterBotTurns"
    | "contentScope"
  >
> & {
  /** For chat apps only. */
  status?: "active" | "paused";
  listensInIds?: string[];
  staffRoleIds?: string[];
};

/** Every team has one connection to each of these. */
const TEAM_CHANNELS = ["web", "email"] as const satisfies readonly Channel[];
type TeamChannel = (typeof TEAM_CHANNELS)[number];

export class ChannelSettingsError extends Error {
  constructor(
    public readonly code: "invalid_policy" | "invalid_channel",
    message: string,
  ) {
    super(message);
    this.name = "ChannelSettingsError";
  }
}

export function normalizeTopics(topics: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const topic of topics) {
    const normalized = normalizeInboxText(topic);
    if (!normalized) {
      throw new ChannelSettingsError(
        "invalid_policy",
        "escalateTopics cannot contain empty entries.",
      );
    }
    if (normalized.length > 80) {
      throw new ChannelSettingsError(
        "invalid_policy",
        "Each escalateTopics entry must be 1–80 characters after normalization.",
      );
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  if (result.length > 20) {
    throw new ChannelSettingsError(
      "invalid_policy",
      "escalateTopics may contain at most 20 entries.",
    );
  }
  return result;
}

export function validateTurnCap(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new ChannelSettingsError(
      "invalid_policy",
      "escalateAfterBotTurns must be null or an integer from 1 through 100.",
    );
  }
  return value;
}

/** The team's connection to a channel. Web and Email always exist, so the
 * first read creates them, with auto-reply off. */
export async function getTeamChannel(
  teamId: string,
  channel: TeamChannel,
): Promise<ChannelConnection> {
  const where = and(
    eq(channelConnections.teamId, teamId),
    eq(channelConnections.channel, channel),
  );
  const existing = await db.query.channelConnections.findFirst({ where });
  if (existing) return existing;
  await db
    .insert(channelConnections)
    .values({ teamId, channel })
    .onConflictDoNothing({
      target: [channelConnections.teamId, channelConnections.channel],
      where: sql`${channelConnections.channel} in ('web', 'email')`,
    });
  return (await db.query.channelConnections.findFirst({ where }))!;
}

export async function listTeamChannels(teamId: string): Promise<ChannelConnection[]> {
  const [always, connected] = await Promise.all([
    Promise.all(TEAM_CHANNELS.map((channel) => getTeamChannel(teamId, channel))),
    db.query.channelConnections.findMany({
      where: and(
        eq(channelConnections.teamId, teamId),
        notInArray(channelConnections.channel, [...TEAM_CHANNELS]),
        ne(channelConnections.status, "disconnected"),
      ),
      orderBy: asc(channelConnections.createdAt),
    }),
  ]);
  return [...always, ...connected];
}

/** The connection whose settings apply to a ticket. Null once a chat app's
 * connection is gone. */
export async function getTicketConnection(
  ticket: Pick<typeof tickets.$inferSelect, "teamId" | "channel" | "connectionId">,
): Promise<ChannelConnection | null> {
  if (ticket.channel === "web" || ticket.channel === "email")
    return getTeamChannel(ticket.teamId, ticket.channel);
  if (!ticket.connectionId) return null;
  const connection = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, ticket.connectionId),
  });
  return connection ?? null;
}

export async function getChannelConnection(teamId: string, connectionId: string) {
  return db.query.channelConnections.findFirst({
    where: and(
      eq(channelConnections.teamId, teamId),
      eq(channelConnections.connectionId, connectionId),
    ),
  });
}

export async function updateChannelConnection(
  connection: ChannelConnection,
  patch: ChannelPatch,
): Promise<ChannelConnection> {
  const { status, listensInIds, staffRoleIds, ...rest } = patch;
  const next: Partial<ChannelConnection> = { ...rest };
  if (status || listensInIds || staffRoleIds)
    Object.assign(
      next,
      await chatAppChanges(connection, { status, listensInIds, staffRoleIds }),
    );
  if (patch.escalateTopics) next.escalateTopics = normalizeTopics(patch.escalateTopics);
  if (patch.escalateAfterBotTurns !== undefined)
    next.escalateAfterBotTurns = validateTurnCap(patch.escalateAfterBotTurns);
  if (patch.contentScope)
    next.contentScope = await normalizeContentScope(connection, patch.contentScope);

  const [updated] = await db
    .update(channelConnections)
    .set({ ...next, updatedAt: new Date() })
    .where(eq(channelConnections.id, connection.id))
    .returning();
  // The public widget says whether answers come from AI.
  if (connection.channel === "web" && patch.autoReply !== undefined)
    await invalidateSiteCache(connection.teamId, (publicTeamId) => [
      siteTags.shell(publicTeamId),
    ]);
  return updated;
}

export function isChatApp(channel: Channel): boolean {
  return !(TEAM_CHANNELS as readonly Channel[]).includes(channel);
}

/** What the connected server has to choose from. */
export async function getChannelOptions(
  connection: ChannelConnection,
): Promise<ChannelOptions> {
  const adapter = channelAdapters[connection.channel];
  if (!adapter)
    throw new ChannelSettingsError("invalid_channel", "This isn't a chat app.");
  return adapter.options(connection);
}

async function chatAppChanges(
  connection: ChannelConnection,
  patch: Pick<ChannelPatch, "status" | "listensInIds" | "staffRoleIds">,
): Promise<Partial<ChannelConnection>> {
  if (!isChatApp(connection.channel))
    throw new ChannelSettingsError(
      "invalid_channel",
      "Only chat apps can be paused or listen in chosen channels.",
    );
  const changes: Partial<ChannelConnection> = {};
  if (patch.status && patch.status !== connection.status) {
    if (connection.status !== "active" && connection.status !== "paused")
      throw new ChannelSettingsError(
        "invalid_channel",
        "Reconnect the server before pausing or resuming it.",
      );
    changes.status = patch.status;
  }
  const { config } = connection;
  if (patch.listensInIds) {
    // Deleted channels are dropped. Naming them needs the app, so don't ask
    // it when nothing changed.
    const wanted = new Set(patch.listensInIds);
    const current = config.channels ?? [];
    const same =
      wanted.size === current.length && current.every(({ id }) => wanted.has(id));
    if (!same) {
      const { channels } = await getChannelOptions(connection);
      changes.config = {
        ...config,
        channels: channels
          .filter(({ id }) => wanted.has(id))
          .map(({ id, name }) => ({ id, name })),
      };
    }
  }
  if (patch.staffRoleIds)
    changes.config = {
      ...config,
      ...changes.config,
      staffRoleIds: [...new Set(patch.staffRoleIds)],
    };
  return changes;
}

/** Null if another team has connected the server. */
export async function connectServer(input: {
  teamId: string;
  channel: Channel;
  externalId: string;
  name: string;
}): Promise<ChannelConnection | null> {
  const { teamId, channel, externalId, name } = input;
  // Connecting again brings back the settings and conversations it had.
  const previous = await db.query.channelConnections.findFirst({
    where: and(
      eq(channelConnections.teamId, teamId),
      eq(channelConnections.channel, channel),
      eq(channelConnections.externalId, externalId),
    ),
    orderBy: desc(channelConnections.createdAt),
  });
  try {
    const [connection] = previous
      ? await db
          .update(channelConnections)
          .set({ name, status: "active", updatedAt: new Date() })
          .where(eq(channelConnections.id, previous.id))
          .returning()
      : await db
          .insert(channelConnections)
          .values({ teamId, channel, externalId, name })
          .returning();
    return connection;
  } catch (error) {
    if (isUniqueConstraintViolation(error)) return null;
    throw error;
  }
}

/** Stops listening and leaves the server. The row stays for its tickets. */
export async function disconnectServer(connection: ChannelConnection) {
  if (!isChatApp(connection.channel))
    throw new ChannelSettingsError(
      "invalid_channel",
      "Only chat apps can be disconnected.",
    );
  await db
    .update(channelConnections)
    .set({ status: "disconnected", updatedAt: new Date() })
    .where(eq(channelConnections.id, connection.id));
  await channelAdapters[connection.channel]?.leave(connection).catch(() => {});
}

function serverIs(channel: Channel, externalId: string) {
  return and(
    eq(channelConnections.channel, channel),
    eq(channelConnections.externalId, externalId),
  );
}

export async function findActiveConnection(channel: Channel, externalId: string) {
  return db.query.channelConnections.findFirst({
    where: and(serverIs(channel, externalId), eq(channelConnections.status, "active")),
  });
}

/** Records that the bot is in a server again, or was removed from it. */
export async function setServerAccess(
  channel: Channel,
  externalId: string,
  hasAccess: boolean,
) {
  await db
    .update(channelConnections)
    .set({ status: hasAccess ? "active" : "error", updatedAt: new Date() })
    .where(
      and(
        serverIs(channel, externalId),
        hasAccess
          ? eq(channelConnections.status, "error")
          : ne(channelConnections.status, "disconnected"),
      ),
    );
}

/** Marks the servers that the bot is no longer in. */
export async function syncServers(channel: Channel, externalIds: string[]) {
  await db
    .update(channelConnections)
    .set({ status: "error", updatedAt: new Date() })
    .where(
      and(
        eq(channelConnections.channel, channel),
        ne(channelConnections.status, "disconnected"),
        externalIds.length
          ? notInArray(channelConnections.externalId, externalIds)
          : undefined,
      ),
    );
}

/** The docs sections a channel can answer from. A deleted section stays live,
 * and searchable, until the deletion is published. */
export async function listChoosableSections(teamId: string) {
  const [sections, settings] = await Promise.all([
    listDocSections(teamId),
    db.query.documentationSettings.findFirst({
      where: eq(documentationSettings.teamId, teamId),
    }),
  ]);
  const publication = settings?.activePublicationId
    ? await getPublication(teamId, settings.activePublicationId)
    : null;
  const current = new Set(sections.map((section) => section.sectionId));
  return [
    ...sections,
    ...(publication?.navigation ?? []).filter(
      (section) => !current.has(section.sectionId),
    ),
  ].map(({ sectionId, name }) => ({ sectionId, name }));
}

/** Rejects sections that don't exist, so a typo doesn't silently leave the
 * AI with nothing to answer from. Already chosen ones may have been deleted
 * since, and must not block other changes. */
async function normalizeContentScope(
  connection: ChannelConnection,
  scope: ContentScope,
): Promise<ContentScope> {
  const docSectionIds = [...new Set(scope.docSectionIds)];
  const known = new Set([
    ...(connection.contentScope?.docSectionIds ?? []),
    ...(await listChoosableSections(connection.teamId)).map(
      (section) => section.sectionId,
    ),
  ]);
  const unknown = docSectionIds.filter((id) => !known.has(id));
  if (unknown.length)
    throw new ChannelSettingsError(
      "invalid_policy",
      `contentScope has unknown documentation sections: ${unknown.join(", ")}.`,
    );
  return {
    docSectionIds,
    unsectionedDocs: scope.unsectionedDocs,
    kinds: [...new Set(scope.kinds)],
  };
}
