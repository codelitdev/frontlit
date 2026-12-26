import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  lte,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db/client";
import { withDbTransaction } from "../db/transaction";
import { channels, inboxAiRuns, ticketMessages, tickets } from "../db/schema";
import { claimNextChannelMessage, deliverChannelMessage } from "../channels/outbox";
import { ACKNOWLEDGEMENT_COPY, CHANNEL_RULES } from "../channels/rules";
import { logger } from "../services/log";
import { incrementCounter } from "../services/metrics";
import { TICKET_PROVIDER_RETRIES, TICKET_TIMEOUT_WITH_TOOLS_MS } from "./config";
import { needsHuman, runInboxAi } from "./generate";
import {
  addTicketMessage,
  notifyUnanswered,
  textTicketMessage,
  ticketMessageText,
} from "../tickets/queries";
import { claimNextTicketMail, failTicketMailJob, processTicketMailJob } from "./mail";

/** Other channels answer in the request that brought the message. */
const QUEUED_CHANNELS = channels.filter(
  (channel) => CHANNEL_RULES[channel].aiReply === "queued",
);

/** AI runs at once, so a slow one doesn't hold up other teams. */
const AI_RUNS_AT_ONCE = 5;
/** Long enough for an answer and the one correction a run may ask for. */
const JOB_LEASE_MS = 2 * TICKET_TIMEOUT_WITH_TOOLS_MS + 15_000;
const POLL_INTERVAL_MS = 2000;
/** Failed runs are kept for good, so each poll looks only at recent ones. */
const RETRY_WINDOW_MS = 7 * 24 * 60 * 60_000;

/** Takes the next run whose ticket has none in progress. */
export async function claimNextAiJob() {
  return withDbTransaction(async (tx) => {
    // One claim at a time, across every worker: otherwise two could take
    // different runs of the same ticket.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('frontlit:inbox-ai-claim'))`,
    );
    const now = new Date();
    const other = alias(inboxAiRuns, "other");
    const [next] = await tx
      .select({ id: inboxAiRuns.id, status: inboxAiRuns.status })
      .from(inboxAiRuns)
      .where(
        and(
          inArray(inboxAiRuns.channel, QUEUED_CHANNELS),
          lte(inboxAiRuns.runAfter, now),
          or(
            eq(inboxAiRuns.status, "queued"),
            and(
              eq(inboxAiRuns.status, "generating"),
              lte(inboxAiRuns.leaseExpiresAt, now),
            ),
            and(
              eq(inboxAiRuns.status, "failed"),
              lte(inboxAiRuns.attempts, TICKET_PROVIDER_RETRIES),
              gt(inboxAiRuns.runAfter, new Date(now.getTime() - RETRY_WINDOW_MS)),
            ),
          ),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(other)
              .where(
                and(
                  eq(other.ticketId, inboxAiRuns.ticketId),
                  ne(other.id, inboxAiRuns.id),
                  eq(other.status, "generating"),
                  gt(other.leaseExpiresAt, now),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(inboxAiRuns.runAfter))
      .limit(1);
    if (!next) return null;
    if (next.status === "generating")
      incrementCounter("inbox_ai_jobs_total", { event: "lease_reclaimed" });
    const [claimed] = await tx
      .update(inboxAiRuns)
      .set({
        status: "generating",
        attempts: sql`${inboxAiRuns.attempts} + 1`,
        startedAt: now,
        leaseExpiresAt: new Date(now.getTime() + JOB_LEASE_MS),
        updatedAt: now,
      })
      .where(eq(inboxAiRuns.id, next.id))
      .returning();
    return claimed;
  });
}

/** Tells a chat app thread that a teammate will reply, once: not again until
 * someone else has written there, and not once a person has it. */
async function acknowledge(ticketDbId: string) {
  const ticket = await db.query.tickets.findFirst({
    where: eq(tickets.id, ticketDbId),
  });
  if (!ticket || !CHANNEL_RULES[ticket.channel].acknowledges) return;
  if (ticket.status === "closed") return;
  if (ticket.aiState === "escalated" || ticket.aiState === "taken_over") return;
  const lastReply = await db.query.ticketMessages.findFirst({
    where: and(
      eq(ticketMessages.ticketId, ticket.id),
      ne(ticketMessages.author, "requester"),
    ),
    orderBy: desc(ticketMessages.createdAt),
  });
  if (lastReply && ticketMessageText(lastReply.content) === ACKNOWLEDGEMENT_COPY)
    return;
  await addTicketMessage({
    teamId: ticket.teamId,
    ticketDbId: ticket.id,
    author: "system",
    content: textTicketMessage(ACKNOWLEDGEMENT_COPY),
  });
}

async function willRetry(runId: string) {
  const run = await db.query.inboxAiRuns.findFirst({
    where: eq(inboxAiRuns.id, runId),
  });
  return run?.status === "failed" && run.attempts <= TICKET_PROVIDER_RETRIES;
}

export async function processOneAiJob(): Promise<boolean> {
  const job = await claimNextAiJob();
  if (!job) return false;
  incrementCounter("inbox_ai_jobs_total", { event: "claimed" });
  const result = await runInboxAi({
    teamId: job.teamId,
    ticketDbId: job.ticketId,
    triggerMessageId: job.triggerMessageId,
    mode: "job",
    runId: job.id,
  });
  if (needsHuman(result) && !(await willRetry(job.id))) {
    if (result.outcome === "human_only") await acknowledge(job.ticketId);
    await notifyUnanswered(job.teamId, job.ticketId, job.triggerMessageId);
  }
  incrementCounter("inbox_ai_jobs_total", {
    event: result.outcome === "human_only" ? "skipped" : result.outcome,
  });
  return true;
}

async function processOneMailJob(): Promise<boolean> {
  const job = await claimNextTicketMail();
  if (!job) return false;
  try {
    await processTicketMailJob(job);
  } catch (error) {
    await failTicketMailJob(
      job,
      error instanceof Error ? error.message : String(error),
    );
  }
  return true;
}

export async function processOneChannelMessage(): Promise<boolean> {
  const job = await claimNextChannelMessage();
  if (!job) return false;
  await deliverChannelMessage(job);
  return true;
}

/** Runs jobs one after another, then checks for more every two seconds. */
export function startLoop(name: string, processOne: () => Promise<boolean>) {
  let stopped = false;
  async function tick() {
    try {
      while (!stopped && (await processOne())) {
        // Keep going while there is work.
      }
    } catch (error) {
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        `${name} worker tick failed`,
      );
    }
    if (!stopped) setTimeout(tick, POLL_INTERVAL_MS);
  }
  setTimeout(tick, POLL_INTERVAL_MS);
  return () => {
    stopped = true;
  };
}

export function stopAll(stops: (() => void)[]) {
  return () => {
    for (const stop of stops) stop();
  };
}

export function startInboxAiWorker(): () => void {
  return stopAll(
    Array.from({ length: AI_RUNS_AT_ONCE }, () =>
      startLoop("Inbox AI", processOneAiJob),
    ),
  );
}

/** Sends replies, apart from the AI runs so that they never wait for one. */
export function startDeliveryWorker(): () => void {
  return stopAll([
    startLoop("Ticket mail", processOneMailJob),
    startLoop("Chat app message", processOneChannelMessage),
  ]);
}
