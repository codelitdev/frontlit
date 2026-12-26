import { and, inArray } from "drizzle-orm";
import { db } from "../db/client";
import { channelConnections, inboxAiRuns, type tickets } from "../db/schema";
import { deliveriesOf } from "../channels/outbox";
import { CHANNEL_RULES } from "../channels/rules";
import { TICKET_PROVIDER_RETRIES } from "../inbox-ai/config";
import { omitInternal, serializeDates } from "../utils/public";
import { getTicketMessages } from "./queries";

type TicketRow = typeof tickets.$inferSelect;

/** The columns of a ticket that no API returns. MCP clients fail the whole
 * call on a field its schema doesn't declare. */
export const INTERNAL_TICKET_COLUMNS = [
  "teamId",
  "accessTokenHash",
  "aiGeneration",
  "aiTriggerMessageId",
  "aiStopReason",
  "aiStoppedAt",
  "connectionId",
  "audience",
  "externalConversationId",
  "externalChannelId",
  "externalUrl",
] as const;

/** Tickets whose newest question AI skipped, or failed for good. */
async function unansweredByAi(rows: TicketRow[]) {
  const triggers = rows.flatMap((row) => row.aiTriggerMessageId ?? []);
  if (triggers.length === 0) return new Set<string>();
  const runs = await db.query.inboxAiRuns.findMany({
    columns: { ticketId: true, channel: true, status: true, attempts: true },
    // The index starts with the ticket: without it, Postgres reads every run.
    where: and(
      inArray(
        inboxAiRuns.ticketId,
        rows.map((row) => row.id),
      ),
      inArray(inboxAiRuns.triggerMessageId, triggers),
    ),
  });
  return new Set(
    runs
      .filter(
        ({ channel, status, attempts }) =>
          status === "skipped" ||
          (status === "failed" &&
            (CHANNEL_RULES[channel].aiReply !== "queued" ||
              attempts > TICKET_PROVIDER_RETRIES)),
      )
      .map(({ ticketId }) => ticketId),
  );
}

/** Tickets as teammates see them, over REST and MCP. */
export async function toPublicTickets<T extends TicketRow>(rows: T[]) {
  const ids = [...new Set(rows.flatMap((row) => row.connectionId ?? []))];
  const [connections, unanswered] = await Promise.all([
    ids.length
      ? db.query.channelConnections.findMany({
          where: inArray(channelConnections.id, ids),
        })
      : [],
    unansweredByAi(rows),
  ]);
  return rows.map((row) => {
    const connection = connections.find(({ id }) => id === row.connectionId);
    return {
      ...serializeDates(omitInternal(row, ...INTERNAL_TICKET_COLUMNS)),
      aiUnanswered: unanswered.has(row.id),
      thread: connection
        ? {
            connectionId: connection.connectionId,
            status: connection.status,
            server: connection.name,
            channel:
              connection.config.channels?.find(({ id }) => id === row.externalChannelId)
                ?.name ?? null,
            url: row.externalUrl,
            audience: row.audience,
          }
        : null,
    };
  });
}

export async function toPublicTicket<T extends TicketRow>(row: T) {
  return (await toPublicTickets([row]))[0];
}

export function toPublicMessage<T extends Record<string, unknown>>(message: T) {
  return serializeDates(
    omitInternal(
      message,
      "teamId",
      "ticketId",
      "externalMessageId",
      "externalAuthorId",
    ),
  );
}

/** A ticket's messages as teammates see them. `row` has the internal
 * columns, for joining more onto them. */
export async function publicMessagesOf(ticket: TicketRow) {
  const [messages, deliveries] = await Promise.all([
    getTicketMessages(ticket.id),
    ticket.connectionId ? deliveriesOf(ticket.id) : new Map(),
  ]);
  return messages.map((message) => ({
    row: message,
    message: {
      ...toPublicMessage(message),
      delivery: deliveries.get(message.id) ?? null,
    },
  }));
}

/** Why the team can't write in a ticket's thread right now, or null. */
export async function replyBlockedReason(ticket: TicketRow): Promise<string | null> {
  const { thread, channel } = await toPublicTicket(ticket);
  if (channel === "web" || channel === "email" || thread?.status === "active")
    return null;
  return thread?.status === "paused"
    ? "This channel is paused. Resume it to reply."
    : "This channel isn't connected any more, so replies can't be delivered.";
}
