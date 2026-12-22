import {
  and,
  asc,
  eq,
  inArray,
  lte,
  notExists,
  or,
  sql,
  isNull,
  lt,
  ne,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db/client";
import {
  channelConnections,
  channelOutbox,
  ticketMessages,
  tickets,
} from "../db/schema";
import { documentationEvidenceAllowed } from "../documentation/publications";
import { logger } from "../services/log";
import { incrementCounter } from "../services/metrics";
import { publishInboxUpdate } from "../tickets/live";
import { siteOriginForTeam } from "../utils/site-url";
import { ChannelSendError, channelAdapters } from "./adapter";
import { chatMarkdown, splitMessage } from "./format";

type OutboxRow = typeof channelOutbox.$inferSelect;

const MAX_ATTEMPTS = 8;
/** How long a send may take before another worker tries it. */
const LEASE_MS = 60_000;

export async function enqueueChannelMessage(input: {
  teamId: string;
  ticketDbId: string;
  messageDbId: string;
}) {
  await db.insert(channelOutbox).values({
    teamId: input.teamId,
    ticketId: input.ticketDbId,
    messageId: input.messageDbId,
    nextAttemptAt: new Date(),
  });
}

/** Whether each reply reached the chat app, by internal message ID. */
export async function deliveriesOf(ticketDbId: string) {
  const rows = await db.query.channelOutbox.findMany({
    where: eq(channelOutbox.ticketId, ticketDbId),
  });
  return new Map(
    rows.map((row) => [
      row.messageId,
      { status: row.status, error: row.status === "failed" ? row.lastError : null },
    ]),
  );
}

/** Tries a message that wasn't delivered again. False if it isn't one. */
export async function retryChannelMessage(ticketDbId: string, messageId: string) {
  const updated = await db
    .update(channelOutbox)
    .set({
      status: "pending",
      attempts: 0,
      lastError: null,
      nextAttemptAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(channelOutbox.ticketId, ticketDbId),
        eq(channelOutbox.status, "failed"),
        inArray(
          channelOutbox.messageId,
          db
            .select({ id: ticketMessages.id })
            .from(ticketMessages)
            .where(eq(ticketMessages.messageId, messageId)),
        ),
      ),
    )
    .returning({ id: channelOutbox.id });
  return updated.length > 0;
}

/** The next message to send. A ticket's messages go out in order, so one
 * waits for those before it. A paused connection keeps its messages. */
export async function claimNextChannelMessage(): Promise<OutboxRow | null> {
  const earlier = alias(channelOutbox, "earlier");
  const now = new Date();
  const due = and(
    eq(channelOutbox.status, "pending"),
    lte(channelOutbox.nextAttemptAt, now),
  );
  const [next] = await db
    .select({ id: channelOutbox.id })
    .from(channelOutbox)
    .innerJoin(tickets, eq(tickets.id, channelOutbox.ticketId))
    .leftJoin(channelConnections, eq(channelConnections.id, tickets.connectionId))
    .where(
      and(
        due,
        or(isNull(channelConnections.id), ne(channelConnections.status, "paused")),
        notExists(
          db
            .select({ one: sql`1` })
            .from(earlier)
            .where(
              and(
                eq(earlier.ticketId, channelOutbox.ticketId),
                eq(earlier.status, "pending"),
                lt(earlier.sequence, channelOutbox.sequence),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(channelOutbox.nextAttemptAt))
    .limit(1);
  if (!next) return null;
  const [claimed] = await db
    .update(channelOutbox)
    .set({
      nextAttemptAt: new Date(now.getTime() + LEASE_MS),
      attempts: sql`${channelOutbox.attempts} + 1`,
      updatedAt: now,
    })
    .where(and(eq(channelOutbox.id, next.id), due))
    .returning();
  return claimed ?? null;
}

export async function deliverChannelMessage(job: OutboxRow) {
  const [row] = await db
    .select({
      ticket: tickets,
      message: ticketMessages,
      connection: channelConnections,
    })
    .from(ticketMessages)
    .innerJoin(tickets, eq(tickets.id, ticketMessages.ticketId))
    .leftJoin(channelConnections, eq(channelConnections.id, tickets.connectionId))
    .where(eq(ticketMessages.id, job.messageId));
  if (!row) return;
  const { ticket, message, connection } = row;

  try {
    const adapter = channelAdapters[ticket.channel];
    if (!adapter || !connection || !ticket.externalConversationId)
      throw new ChannelSendError("Not connected", "rejected");
    if (connection.status !== "active" && connection.status !== "paused")
      throw new ChannelSendError(`Connection is ${connection.status}`, "rejected");
    if (!(await documentationEvidenceAllowed(ticket.teamId, message.sources)))
      throw new ChannelSendError("The documentation changed", "rejected");

    const parts = splitMessage(
      chatMarkdown(
        message.content,
        message.sources,
        await siteOriginForTeam(ticket.teamId),
      ),
      adapter.maxLength,
    );
    for (let index = job.sentParts; index < parts.length; index++) {
      const { externalMessageId } = await adapter.send({
        connection,
        channelId: ticket.externalChannelId,
        conversationId: ticket.externalConversationId,
        subject: ticket.subject,
        text: parts[index],
        nonce: `${job.id}:${index}`,
      });
      if (index === 0)
        await db
          .update(ticketMessages)
          .set({ externalMessageId })
          .where(eq(ticketMessages.id, message.id));
      await updateJob(job, {
        sentParts: index + 1,
        nextAttemptAt: new Date(Date.now() + LEASE_MS),
      });
    }
    await updateJob(job, { status: "sent", lastError: null });
  } catch (error) {
    await failJob(job, error);
    if (
      connection &&
      error instanceof ChannelSendError &&
      error.kind === "access_lost"
    ) {
      await db
        .update(channelConnections)
        .set({ status: "error", updatedAt: new Date() })
        .where(
          and(
            eq(channelConnections.id, connection.id),
            ne(channelConnections.status, "disconnected"),
          ),
        );
    }
  }
  publishInboxUpdate(ticket.teamId, ticket.ticketId);
}

async function failJob(job: OutboxRow, error: unknown) {
  const refusal = error instanceof ChannelSendError ? error : null;
  const waitMs = refusal?.retryAfterMs;
  const retry = (refusal?.kind ?? "retry") === "retry" && job.attempts < MAX_ATTEMPTS;
  const message = error instanceof Error ? error.message : String(error);
  await updateJob(job, {
    status: retry ? "pending" : "failed",
    lastError: message.slice(0, 500),
    nextAttemptAt: new Date(
      Date.now() + (waitMs ?? Math.min(1000 * 2 ** job.attempts, 3_600_000)),
    ),
  });
  incrementCounter("channel_send_failures_total", { exhausted: String(!retry) });
  logger.warn({ jobId: job.id, error: message }, "Chat app message not sent");
}

async function updateJob(job: OutboxRow, patch: Partial<OutboxRow>) {
  await db
    .update(channelOutbox)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(channelOutbox.id, job.id));
}
