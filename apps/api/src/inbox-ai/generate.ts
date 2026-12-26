import { recordDocumentationEvidence } from "../documentation/improvements";
import { documentationEvidenceAllowed } from "../documentation/publications";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client";
import {
  inboxAiRuns,
  ticketMessages,
  tickets,
  type InboxAiRetrievalHit,
} from "../db/schema";
import { getResolvedAiConfig } from "../ai/queries";
import { getLanguageModel } from "../ai/provider";
import { getTeamSettings } from "../settings/queries";
import { findTeamById } from "../team/queries";
import {
  addTicketMessage,
  getTicketMessages,
  markdownTicketMessage,
  textTicketMessage,
  ticketMessageText,
} from "../tickets/queries";
import { publishInboxUpdate } from "../tickets/live";
import { logger } from "../services/log";
import { incrementCounter } from "../services/metrics";
import {
  CHAT_PROVIDER_TIMEOUT_MS,
  CHAT_TIMEOUT_WITH_TOOLS_MS,
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_CHARS,
  MAX_LOOKUPS,
  MAX_OUTPUT_TOKENS,
  MAX_OWN_ACTIONS,
  OWN_ACTIONS_PER_CHANNEL,
  REPLIES_PER_CONNECTION,
  REPLIES_PER_PERSON,
  MODEL_STEPS_WITH_TOOLS,
  RETRY_DELAY_MS,
  TICKET_PROVIDER_RETRIES,
  TICKET_PROVIDER_TIMEOUT_MS,
  TICKET_TIMEOUT_WITH_TOOLS_MS,
  estimateTokens,
  inboxAiEnabled,
} from "./config";
import type { Channel } from "@frontlit/api-contract";
import { getTicketConnection } from "../channels/connections";
import { CHANNEL_RULES, handoffCopy } from "../channels/rules";
import { typingDuring } from "../channels/typing";
import { listAttachmentsForTicket } from "../tickets/attachments";
import { mentionsFile } from "../channels/discord/incoming";
import { ownActions, recordToolCall, runActionOnce } from "../mcp-connections/calls";
import { isOwnAction, toolsForTicket } from "../mcp-connections/channel-tools";
import { raiseTicketEvent } from "../mcp-connections/events";
import { withDbTransaction, type DbExecutor } from "../db/transaction";
import { hit } from "./rate-limit";
import { chargeReservation, releaseReservation, reserveTokens } from "./usage";
import {
  InboxAiProviderError,
  citationsFromModel,
  contextHasError,
  generateInboxAnswer,
} from "./completion";
import { enqueueTicketMail } from "./mail";
import { mintAccessGrant } from "./grants";
import { enqueueInboxAiRun } from "./schedule";

export type InboxAiOutcome = "answered" | "human_only" | "escalated";

export type InboxAiResult = {
  outcome: InboxAiOutcome;
  answer: string | null;
  sources: Array<{
    documentId: string;
    slug: string;
    title: string | null;
    anchor: string | null;
    kind?: "blog" | "doc" | "changelog" | "page" | "api-operation";
    revisionId?: string;
    publicationId?: string | null;
    policyEpoch?: number;
    evidenceId?: string;
    url?: string;
  }>;
  skipReason?: string;
};

type TicketRow = typeof tickets.$inferSelect;

function logSkip(reason: string, extra: Record<string, string> = {}) {
  incrementCounter("inbox_ai_skipped_total", { reason, ...extra });
}

function logEscalated(reason: string, channel: Channel) {
  incrementCounter("inbox_ai_escalated_total", { reason, channel });
}

function hardStopReason(ticket: TicketRow): string | null {
  if (!inboxAiEnabled()) return "global_disabled";
  if (ticket.status === "closed") return "closed";
  if (ticket.aiState === "escalated") return "already_escalated";
  if (ticket.aiState === "taken_over") return "takeover";
  return null;
}

function toRetrieval(
  chunks: {
    documentId: string;
    slug: string;
    title: string | null;
    heading: string | null;
    anchor: string | null;
    similarity: number;
    kind?: "blog" | "doc" | "changelog" | "page" | "api-operation";
    revisionId?: string;
    publicationId?: string | null;
    policyEpoch?: number;
    evidenceId?: string;
  }[],
): InboxAiRetrievalHit[] {
  return chunks.map((chunk) => ({
    documentId: chunk.documentId,
    slug: chunk.slug,
    title: chunk.title,
    heading: chunk.heading,
    anchor: chunk.anchor,
    similarity: Math.round(chunk.similarity * 1000) / 1000,
    kind: chunk.kind,
    revisionId: chunk.revisionId,
    publicationId: chunk.publicationId,
    policyEpoch: chunk.policyEpoch,
    evidenceId: chunk.evidenceId,
  }));
}

async function markRun(
  runId: string,
  status: "succeeded" | "skipped" | "failed",
  extra: {
    skipReason?: string;
    stopReason?: string | null;
    lastError?: string;
    retrieval?: InboxAiRetrievalHit[];
  } = {},
) {
  await db
    .update(inboxAiRuns)
    .set({
      status,
      skipReason: extra.skipReason,
      stopReason: extra.stopReason ?? null,
      lastError: extra.lastError?.slice(0, 500),
      retrieval: extra.retrieval ?? [],
      ...(status === "failed"
        ? { runAfter: new Date(Date.now() + RETRY_DELAY_MS) }
        : {}),
      finishedAt: new Date(),
      leaseExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(eq(inboxAiRuns.id, runId));
}

export async function ticketHasActiveLease(ticketDbId: string, exceptRunId?: string) {
  const now = new Date();
  const runs = await db.query.inboxAiRuns.findMany({
    where: and(
      eq(inboxAiRuns.ticketId, ticketDbId),
      eq(inboxAiRuns.status, "generating"),
    ),
  });
  return runs.some(
    (run) => run.id !== exceptRunId && run.leaseExpiresAt && run.leaseExpiresAt > now,
  );
}

export async function claimInboxAiRun(runId: string, leaseMs: number) {
  const [claimed] = await db
    .update(inboxAiRuns)
    .set({
      status: "generating",
      attempts: sql`${inboxAiRuns.attempts} + 1`,
      startedAt: new Date(),
      leaseExpiresAt: new Date(Date.now() + leaseMs),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(inboxAiRuns.id, runId),
        sql`${inboxAiRuns.status} IN ('queued', 'generating')`,
      ),
    )
    .returning();
  return claimed ?? null;
}

async function claimTicketGeneration(
  ticket: TicketRow,
  triggerMessageId: string,
): Promise<number | null> {
  const [updated] = await db
    .update(tickets)
    .set({
      aiState: "generating",
      aiGeneration: sql`${tickets.aiGeneration} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tickets.id, ticket.id),
        eq(tickets.aiTriggerMessageId, triggerMessageId),
        sql`${tickets.aiState} NOT IN ('escalated', 'taken_over')`,
        sql`${tickets.status} <> 'closed'`,
      ),
    )
    .returning();
  return updated?.aiGeneration ?? null;
}

async function finalizeTicket(input: {
  ticket: TicketRow;
  claim: number;
  triggerMessageId: string;
  next: {
    status: "open" | "pending";
    aiState: "waiting" | "escalated" | "idle";
    aiStopReason?: TicketRow["aiStopReason"];
  };
  executor?: DbExecutor;
}): Promise<TicketRow | undefined> {
  const [updated] = await (input.executor ?? db)
    .update(tickets)
    .set({
      status: input.next.status,
      aiState: input.next.aiState,
      aiStopReason: input.next.aiStopReason ?? input.ticket.aiStopReason,
      aiStoppedAt:
        input.next.aiState === "escalated" ? new Date() : input.ticket.aiStoppedAt,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tickets.id, input.ticket.id),
        eq(tickets.aiGeneration, input.claim),
        eq(tickets.aiTriggerMessageId, input.triggerMessageId),
        sql`${tickets.aiState} NOT IN ('escalated', 'taken_over')`,
        sql`${tickets.status} <> 'closed'`,
      ),
    )
    .returning();
  return updated;
}

type MessageRow = typeof ticketMessages.$inferSelect;

/** The message's text, after its author's name if it came from a chat app,
 * where several people can write in one thread. */
function messageForModel(message: MessageRow) {
  const text = ticketMessageText(message.content);
  return (
    message.externalAuthorName ? `${message.externalAuthorName}: ${text}` : text
  ).slice(0, MAX_MESSAGE_CHARS);
}

function historyFromMessages(messages: MessageRow[], triggerId: string) {
  return messages
    .filter((message) => message.id !== triggerId && message.author !== "system")
    .slice(-MAX_HISTORY_MESSAGES)
    .map((message) => ({
      role: message.author === "requester" ? ("user" as const) : ("assistant" as const),
      content: messageForModel(message),
    }));
}

async function persistHandoff(
  ticket: TicketRow,
  reason: NonNullable<TicketRow["aiStopReason"]>,
  claim: number,
  triggerMessageId: string,
): Promise<boolean> {
  const committed = await withDbTransaction(async (tx) => {
    const escalated = await finalizeTicket({
      ticket,
      claim,
      triggerMessageId,
      next: {
        status: "open",
        aiState: "escalated",
        aiStopReason: reason,
      },
      executor: tx,
    });
    if (escalated) await raiseTicketEvent("ticket.escalated", escalated, tx);
    return Boolean(escalated);
  });
  if (!committed) return false;
  await addTicketMessage({
    teamId: ticket.teamId,
    ticketDbId: ticket.id,
    author: "bot",
    content: textTicketMessage(handoffCopy(ticket.channel, reason)),
  });
  return true;
}

async function persistAnswer(
  ticket: TicketRow,
  answer: string,
  claim: number,
  triggerMessageId: string,
  sources: InboxAiResult["sources"],
): Promise<boolean> {
  const committed = await finalizeTicket({
    ticket,
    claim,
    triggerMessageId,
    next: { status: "pending", aiState: "waiting" },
  });
  if (!committed) return false;
  await addTicketMessage({
    teamId: ticket.teamId,
    ticketDbId: ticket.id,
    author: "bot",
    content: markdownTicketMessage(answer),
    sources,
  });
  return true;
}

async function emailReply(
  ticket: TicketRow,
  replyText: string,
  sources: InboxAiResult["sources"] = [],
) {
  if (
    CHANNEL_RULES[ticket.channel].replyEmail !== "immediate" ||
    !ticket.requesterEmail
  )
    return;
  const token = await mintAccessGrant(ticket.teamId, ticket.id);
  await enqueueTicketMail({
    teamId: ticket.teamId,
    ticketDbId: ticket.id,
    kind: "reply",
    payload: {
      token,
      replyText,
      sources: sources.map((source) => ({
        documentId: source.documentId,
        kind: source.kind,
        revisionId: source.revisionId,
        publicationId: source.publicationId,
        policyEpoch: source.policyEpoch,
        evidenceId: source.evidenceId,
        url: source.url,
        slug: source.slug,
        title: source.title,
        anchor: source.anchor,
      })),
    },
  });
}

function timeoutFor(mode: "sync" | "job", withTools: boolean) {
  if (mode === "sync")
    return withTools ? CHAT_TIMEOUT_WITH_TOOLS_MS : CHAT_PROVIDER_TIMEOUT_MS;
  return withTools ? TICKET_TIMEOUT_WITH_TOOLS_MS : TICKET_PROVIDER_TIMEOUT_MS;
}

/** Skips where another run (or a newer message) decides instead. */
const DEFERRED_SKIPS = new Set([
  "missing_ticket",
  "already_done",
  "lease_held",
  "lease_wait",
  "stale",
  "stale_trigger",
  "claim_failed",
]);

/** The run is final and the AI did not answer: a human has to. */
export function needsHuman(result: InboxAiResult): boolean {
  if (result.outcome === "answered") return false;
  return !result.skipReason || !DEFERRED_SKIPS.has(result.skipReason);
}

export async function runInboxAi(input: {
  teamId: string;
  ticketDbId: string;
  triggerMessageId: string;
  mode: "sync" | "job";
  runId?: string;
}): Promise<InboxAiResult> {
  const empty: InboxAiResult = {
    outcome: "human_only",
    answer: null,
    sources: [],
  };

  const ticket = await db.query.tickets.findFirst({
    where: and(eq(tickets.id, input.ticketDbId), eq(tickets.teamId, input.teamId)),
  });
  if (!ticket) return { ...empty, skipReason: "missing_ticket" };

  const runId =
    input.runId ||
    (await enqueueInboxAiRun({
      teamId: input.teamId,
      ticketDbId: input.ticketDbId,
      triggerMessageId: input.triggerMessageId,
      channel: ticket.channel,
    }));

  const existing = await db.query.inboxAiRuns.findFirst({
    where: eq(inboxAiRuns.id, runId),
  });
  if (existing && (existing.status === "succeeded" || existing.status === "skipped")) {
    return { ...empty, skipReason: existing.skipReason ?? "already_done" };
  }

  if (await ticketHasActiveLease(ticket.id, runId)) {
    if (input.mode === "sync") {
      return { ...empty, skipReason: "lease_held" };
    }
    return { ...empty, skipReason: "lease_wait" };
  }

  const leaseMs = CHAT_TIMEOUT_WITH_TOOLS_MS + 5_000;
  // A job's run was claimed by the worker.
  if (runId && input.mode === "sync") await claimInboxAiRun(runId, leaseMs);

  const finishSkip = async (reason: string) => {
    if (runId) await markRun(runId, "skipped", { skipReason: reason });
    await db
      .update(tickets)
      .set({
        aiState: "idle",
        updatedAt: new Date(),
      })
      .where(and(eq(tickets.id, ticket.id), eq(tickets.aiState, "generating")));
    logSkip(reason, { channel: ticket.channel });
    return { ...empty, skipReason: reason };
  };

  const stop = hardStopReason(ticket);
  if (stop) return finishSkip(stop);

  const policy = await getTicketConnection(ticket);
  if (policy?.status !== "active") return finishSkip("channel_inactive");
  if (!policy.autoReply) return finishSkip("auto_reply_off");

  const aiConfig = await getResolvedAiConfig(input.teamId);
  const model = await getLanguageModel(aiConfig, "chatbot");
  if (!aiConfig || !model) return finishSkip("no_ai");

  const trigger = await db.query.ticketMessages.findFirst({
    where: eq(ticketMessages.id, input.triggerMessageId),
  });
  if (!trigger || trigger.author !== "requester") {
    return finishSkip("stale_trigger");
  }

  const messages = await getTicketMessages(ticket.id);
  if (messages.some((message) => message.author === "agent")) {
    return finishSkip("takeover");
  }
  if (ticket.aiTriggerMessageId !== trigger.id) {
    return finishSkip("stale_trigger");
  }

  const claim = await claimTicketGeneration(ticket, trigger.id);
  if (claim === null) return finishSkip("claim_failed");

  const visitorText = messageForModel(trigger);

  const escalateDeterministic = async (
    reason: NonNullable<TicketRow["aiStopReason"]>,
    retrieval: InboxAiRetrievalHit[] = [],
  ): Promise<InboxAiResult> => {
    const ok = await persistHandoff(ticket, reason, claim, trigger.id);
    if (!ok) {
      incrementCounter("inbox_ai_discarded_total", {
        reason: "generation_mismatch",
        channel: ticket.channel,
      });
      if (runId) await markRun(runId, "skipped", { skipReason: "stale" });
      return { ...empty, skipReason: "stale" };
    }
    // Better docs wouldn't have done what a lookup or an action does.
    if (reason !== "lookup" && reason !== "action")
      await recordDocumentationEvidence({
        teamId: input.teamId,
        ticketDbId: ticket.id,
        messageDbId: trigger.id,
        trigger: "escalation",
        retrieved: retrieval,
      });
    if (runId)
      await markRun(runId, "succeeded", {
        stopReason: reason,
        retrieval,
      });
    logEscalated(reason, ticket.channel);
    await emailReply(ticket, handoffCopy(ticket.channel, reason));
    publishInboxUpdate(ticket.teamId, ticket.ticketId);
    return {
      outcome: "escalated",
      answer: handoffCopy(ticket.channel, reason),
      sources: [],
    };
  };

  const team = await findTeamById(input.teamId);
  const teamSettings = await getTeamSettings(input.teamId);
  const history = historyFromMessages(messages, trigger.id);
  if (
    policy.escalateAfterBotTurns !== null &&
    messages.filter((message) => message.author === "bot").length >=
      policy.escalateAfterBotTurns
  )
    return escalateDeterministic("turn_cap");
  // An action that failed, or whose run died halfway, is a teammate's to check.
  const { done, unsettled } = await ownActions(ticket.id);
  if (unsettled) return escalateDeterministic("action");
  const hasFile =
    (await listAttachmentsForTicket(ticket.id)).length > 0 ||
    messages.some((message) => mentionsFile(ticketMessageText(message.content)));
  let actionsStarted = 0;
  const tools = (await toolsForTicket(ticket, policy, aiConfig, hasFile)).map((tool) =>
    isOwnAction(tool)
      ? {
          ...tool,
          run: async (args: Record<string, unknown>) => {
            if (++actionsStarted > MAX_OWN_ACTIONS) return null;
            const { windowMs, max } = OWN_ACTIONS_PER_CHANNEL;
            if (!(await hit(`ai-action:${policy.id}`, windowMs, max))) return null;
            // Not once a teammate took over or the visitor wrote again.
            if (!(await canCommit(ticket, claim, trigger.id)).ok) return null;
            return runActionOnce(ticket.id, trigger.id, tool, args);
          },
        }
      : tool,
  );
  const estimated =
    estimateTokens(visitorText) +
    history.reduce((sum, turn) => sum + estimateTokens(turn.content), 0) +
    4 * MAX_OUTPUT_TOKENS +
    // Prompt overhead plus reranking (about 6k tokens per search).
    25000 +
    // Each step sends the tools again, and what they returned.
    (tools.length &&
      MODEL_STEPS_WITH_TOOLS *
        (estimateTokens(
          JSON.stringify(
            tools.map(({ description, inputSchema }) => [description, inputSchema]),
          ),
        ) +
          MAX_LOOKUPS * 1000));

  if (ticket.connectionId) {
    const limits = [
      [
        `ai-reply:${ticket.connectionId}:${trigger.externalAuthorId}`,
        REPLIES_PER_PERSON,
      ],
      [`ai-reply:${ticket.connectionId}`, REPLIES_PER_CONNECTION],
    ] as const;
    for (const [key, { windowMs, max }] of limits)
      if (!(await hit(key, windowMs, max))) return finishSkip("rate_limited");
  }

  const reserved = await reserveTokens(input.teamId, estimated);
  if (!reserved) return finishSkip("budget_exhausted");

  let usedTokens = estimated;
  let unbilled = false;
  let retrieval: InboxAiRetrievalHit[] = [];
  try {
    const generated = await typingDuring(ticket, () =>
      generateInboxAnswer({
        teamId: input.teamId,
        question: visitorText,
        history,
        teamName: teamSettings.title || team?.name,
        aiConfig,
        offerHuman: policy.escalateWhenUnsure,
        allowVisitorHandoff: policy.escalateOnVisitorRequest,
        escalateTopics: policy.escalateTopics,
        contentScope: policy.contentScope,
        style: CHANNEL_RULES[ticket.channel].style,
        audience: ticket.audience,
        context: ticket.context,
        tools,
        done,
        timeoutMs: timeoutFor(input.mode, tools.length > 0),
      }),
    );
    usedTokens = generated.usedTokens || estimated;
    retrieval = toRetrieval(generated.chunks);
    if (generated.documentationGap)
      await recordDocumentationEvidence({
        teamId: input.teamId,
        ticketDbId: ticket.id,
        messageDbId: trigger.id,
        trigger: "retrieval_miss",
        retrieved: generated.chunks,
      });

    const waiting = generated.toolCalls.filter(({ outcome }) => !outcome);
    for (const { tool, args, outcome } of generated.toolCalls)
      if (outcome && !isOwnAction(tool))
        await recordToolCall(ticket.id, tool, args, outcome);

    if (generated.handoff) {
      const result = await escalateDeterministic(generated.handoff.reason, retrieval);
      if (result.outcome === "escalated" && waiting.length) {
        for (const { tool, args } of waiting)
          await recordToolCall(ticket.id, tool, args);
        publishInboxUpdate(ticket.teamId, ticket.ticketId);
      }
      return result;
    }
    // The host app reported an error and the docs don't explain it: a
    // likely bug, so a person takes it rather than a "couldn't verify"
    // reply (docs/embedded-support.md §6.6).
    if (!generated.grounded && contextHasError(ticket.context)) {
      return escalateDeterministic("app_error", retrieval);
    }

    const stillValid = await canCommit(ticket, claim, trigger.id);
    if (!stillValid.ok) {
      incrementCounter("inbox_ai_discarded_total", {
        reason: stillValid.reason,
        channel: ticket.channel,
      });
      if (runId)
        await markRun(runId, "skipped", {
          skipReason: stillValid.reason,
          retrieval,
        });
      return { ...empty, skipReason: stillValid.reason };
    }

    if (!(await documentationEvidenceAllowed(input.teamId, generated.chunks))) {
      if (runId)
        await markRun(runId, "skipped", {
          skipReason: "documentation_changed",
          retrieval: [],
        });
      return { ...empty, skipReason: "documentation_changed" };
    }
    const sources = citationsFromModel(generated.chunks, generated.result.citations);
    const ok = await persistAnswer(
      ticket,
      generated.result.answer,
      claim,
      trigger.id,
      sources,
    );
    if (!ok) {
      incrementCounter("inbox_ai_discarded_total", {
        reason: "generation_mismatch",
        channel: ticket.channel,
      });
      if (runId) await markRun(runId, "skipped", { skipReason: "stale" });
      return { ...empty, skipReason: "stale" };
    }
    if (runId) await markRun(runId, "succeeded", { retrieval });
    incrementCounter("inbox_ai_generated_total", {
      channel: ticket.channel,
      outcome: "answered",
    });
    await emailReply(ticket, generated.result.answer, sources);
    publishInboxUpdate(ticket.teamId, ticket.ticketId);
    return {
      outcome: "answered",
      answer: generated.result.answer,
      sources,
    };
  } catch (error) {
    const kind =
      error instanceof InboxAiProviderError ? error.kind : "provider_transient";
    unbilled = error instanceof InboxAiProviderError && error.unbilled;
    incrementCounter("inbox_ai_failed_total", {
      channel: ticket.channel,
      reason: kind,
    });
    logger.warn(
      {
        channel: ticket.channel,
        reason: kind,
        error: error instanceof Error ? error.message : String(error),
      },
      "Inbox AI provider call failed",
    );
    if (runId) {
      await markRun(runId, "failed", {
        lastError:
          error instanceof Error ? `${kind}: ${error.message}`.slice(0, 500) : kind,
        retrieval,
      });
    }
    await db
      .update(tickets)
      .set({
        aiState: "idle",
        status: "open",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tickets.id, ticket.id),
          eq(tickets.aiGeneration, claim),
          sql`${tickets.aiState} NOT IN ('escalated', 'taken_over')`,
        ),
      );
    return { ...empty, skipReason: kind };
  } finally {
    if (unbilled) {
      await releaseReservation(input.teamId, estimated);
    } else {
      await chargeReservation(input.teamId, estimated, usedTokens);
    }
  }
}

async function canCommit(
  ticket: TicketRow,
  claim: number,
  triggerId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const fresh = await db.query.tickets.findFirst({
    where: eq(tickets.id, ticket.id),
  });
  if (!fresh) return { ok: false, reason: "missing_ticket" };
  if (fresh.aiGeneration !== claim) return { ok: false, reason: "generation_mismatch" };
  if (fresh.aiTriggerMessageId !== triggerId)
    return { ok: false, reason: "newer_requester_message" };
  if (fresh.aiState === "taken_over" || fresh.status === "closed") {
    return { ok: false, reason: "agent_takeover" };
  }
  if (!inboxAiEnabled()) return { ok: false, reason: "global_disabled" };
  const latestPolicy = await getTicketConnection(ticket);
  if (latestPolicy?.status !== "active" || !latestPolicy.autoReply)
    return { ok: false, reason: "policy_disabled" };
  const aiConfig = await getResolvedAiConfig(ticket.teamId);
  const model = await getLanguageModel(aiConfig, "chatbot");
  if (!model) return { ok: false, reason: "ai_removed" };
  const messages = await getTicketMessages(ticket.id);
  if (messages.some((message) => message.author === "agent")) {
    return { ok: false, reason: "agent_takeover" };
  }
  return { ok: true };
}

export { TICKET_PROVIDER_RETRIES };
