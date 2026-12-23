import { isDeepStrictEqual } from "node:util";
import type { TicketToolCall } from "@frontlit/api-contract";
import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "../db/client";
import {
  accounts,
  channelTools,
  mcpConnections,
  mcpToolCalls,
  type tickets,
} from "../db/schema";
import { attachedToolFor, type AttachedTool } from "./channel-tools";
import { McpConnectionError, type ToolOutcome } from "./connections";
import { mergeArgs, missingInput, schemaForAi } from "./inputs";

type TicketRow = typeof tickets.$inferSelect;

/** The inputs and results are personal data, so they don't stay forever. */
const KEEP_DETAILS_MS = 30 * 24 * 60 * 60 * 1000;

/** A call still running after this lost its process, and may have worked. */
const LOST_AFTER_MS = 60_000;

const outcomeColumns = (
  outcome: ToolOutcome,
  effect: AttachedTool["record"]["effect"],
) =>
  outcome.ok
    ? { status: "succeeded" as const, result: outcome.text, error: null }
    : {
        // Looking something up twice does no harm, so that has just failed.
        status:
          outcome.mayHaveRun && effect === "action"
            ? ("unknown" as const)
            : ("failed" as const),
        result: null,
        error: outcome.error,
      };

/** Records a call the AI made, or one it leaves to a teammate. */
export async function recordToolCall(
  ticketDbId: string,
  tool: AttachedTool,
  args: Record<string, unknown>,
  outcome?: ToolOutcome,
) {
  await db.insert(mcpToolCalls).values({
    ticketId: ticketDbId,
    ...tool.record,
    args,
    ...(outcome
      ? outcomeColumns(outcome, tool.record.effect)
      : { status: "waiting" as const }),
  });
}

/**
 * Runs an action for the AI, at most once for the message that led to it: the
 * call is stored before it is sent, so a retry of the reply finds it. Null when
 * the same message asked for something else, which a teammate has to decide.
 */
export async function runActionOnce(
  ticketDbId: string,
  triggerMessageId: string,
  tool: AttachedTool,
  args: Record<string, unknown>,
): Promise<ToolOutcome | null> {
  const [started] = await db
    .insert(mcpToolCalls)
    .values({
      ticketId: ticketDbId,
      triggerMessageId,
      ...tool.record,
      args,
      status: "running",
    })
    .onConflictDoNothing()
    .returning({ id: mcpToolCalls.id });
  if (!started) {
    const earlier = await db.query.mcpToolCalls.findFirst({
      where: and(
        eq(mcpToolCalls.triggerMessageId, triggerMessageId),
        eq(mcpToolCalls.channelToolId, tool.record.channelToolId),
      ),
    });
    if (!earlier || !isDeepStrictEqual(earlier.args, args)) return null;
    return earlier.status === "succeeded"
      ? { ok: true, text: earlier.result ?? "" }
      : { ok: false, error: earlier.error ?? "It was already tried." };
  }
  const outcome = await tool.run(args);
  if (outcome)
    await db
      .update(mcpToolCalls)
      .set({ ...outcomeColumns(outcome, "action"), updatedAt: new Date() })
      .where(eq(mcpToolCalls.id, started.id));
  return outcome;
}

/** An action the AI did earlier in the conversation. */
export type DoneAction = Pick<
  typeof mcpToolCalls.$inferSelect,
  "tool" | "args" | "result"
>;

const MAX_DONE_ACTIONS = 5;

/** What the AI did itself on a ticket. `unsettled`: one of them may not have
 * worked, and no teammate has looked at it yet. */
export async function ownActions(
  ticketDbId: string,
): Promise<{ done: DoneAction[]; unsettled: boolean }> {
  const rows = await db.query.mcpToolCalls.findMany({
    where: and(
      eq(mcpToolCalls.ticketId, ticketDbId),
      isNotNull(mcpToolCalls.triggerMessageId),
      isNull(mcpToolCalls.decidedByAccountId),
    ),
    orderBy: asc(mcpToolCalls.createdAt),
  });
  return {
    done: rows.filter(({ status }) => status === "succeeded").slice(-MAX_DONE_ACTIONS),
    unsettled: rows.some(({ status }) =>
      ["running", "failed", "unknown"].includes(status),
    ),
  };
}

export async function ticketToolCalls(ticketDbId: string): Promise<TicketToolCall[]> {
  const rows = await db
    .select({
      call: mcpToolCalls,
      inputs: channelTools.inputs,
      toolName: channelTools.toolName,
      tools: mcpConnections.tools,
      decidedBy: accounts.email,
    })
    .from(mcpToolCalls)
    .leftJoin(channelTools, eq(channelTools.id, mcpToolCalls.channelToolId))
    .leftJoin(mcpConnections, eq(mcpConnections.id, channelTools.mcpConnectionId))
    .leftJoin(accounts, eq(accounts.id, mcpToolCalls.decidedByAccountId))
    .where(eq(mcpToolCalls.ticketId, ticketDbId))
    .orderBy(asc(mcpToolCalls.createdAt));
  return rows.map(({ call, inputs, toolName, tools, decidedBy }) => {
    const { callId, server, tool, effect, args, result, error, createdAt } = call;
    const isLost =
      call.status === "running" &&
      call.updatedAt.getTime() < Date.now() - LOST_AFTER_MS;
    const status = isLost ? "unknown" : call.status;
    const definition = tools?.find(({ name }) => name === toolName);
    const canRun = ["waiting", "failed", "unknown"].includes(status);
    return {
      callId,
      server,
      tool,
      effect,
      status,
      args,
      result,
      error,
      editable:
        canRun && inputs && definition
          ? schemaForAi(definition.inputSchema, inputs)
          : null,
      decidedBy,
      createdAt: createdAt.toISOString(),
    };
  });
}

const isCall = (ticket: TicketRow, callId: string) =>
  and(eq(mcpToolCalls.ticketId, ticket.id), eq(mcpToolCalls.callId, callId));

const notWaiting = () =>
  new McpConnectionError(
    "not_found",
    "This isn't waiting for a decision any more.",
    404,
  );

/** Runs a call for the team, once however many people ask for it. The customer
 * doesn't see the result. `edits` replaces the inputs that the AI wrote. */
export async function runToolCall(
  ticket: TicketRow,
  callId: string,
  accountId: string,
  edits?: Record<string, unknown>,
) {
  const call = await db.query.mcpToolCalls.findFirst({ where: isCall(ticket, callId) });
  if (!call) throw notWaiting();
  if (ticket.status === "closed")
    throw new McpConnectionError("closed", "This conversation is closed.");
  if (call.createdAt.getTime() < Date.now() - KEEP_DETAILS_MS)
    throw new McpConnectionError("too_old", "Its inputs were deleted after 30 days.");
  const tool = await attachedToolFor(call.channelToolId);
  const args = edits
    ? mergeArgs(
        tool.inputs,
        // What the teammate saw, except for what they could change.
        Object.fromEntries(
          Object.entries(call.args).filter(([name]) => tool.inputs[name]?.by !== "ai"),
        ),
        edits,
      )
    : call.args;
  const missing = missingInput(tool.inputSchema, args);
  if (missing)
    throw new McpConnectionError("missing_input", `Enter a value for ${missing}.`);

  const [claimed] = await db
    .update(mcpToolCalls)
    .set({
      status: "running",
      args,
      result: null,
      error: null,
      decidedByAccountId: accountId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(mcpToolCalls.id, call.id),
        or(
          inArray(mcpToolCalls.status, ["waiting", "failed", "unknown"]),
          and(
            eq(mcpToolCalls.status, "running"),
            lt(mcpToolCalls.updatedAt, new Date(Date.now() - LOST_AFTER_MS)),
          ),
        ),
      ),
    )
    .returning({ id: mcpToolCalls.id });
  if (!claimed) throw notWaiting();
  const outcome = await tool.run(args);
  const result = outcomeColumns(outcome, call.effect);
  // An earlier attempt may still have worked, whatever happened to this one.
  if (
    result.status === "failed" &&
    call.effect === "action" &&
    ["unknown", "running"].includes(call.status)
  )
    result.status = "unknown";
  await db
    .update(mcpToolCalls)
    .set({ ...result, updatedAt: new Date() })
    .where(eq(mcpToolCalls.id, call.id));
}

export async function dismissToolCall(
  ticket: TicketRow,
  callId: string,
  accountId: string,
) {
  const [dismissed] = await db
    .update(mcpToolCalls)
    .set({ status: "dismissed", decidedByAccountId: accountId, updatedAt: new Date() })
    .where(
      and(isCall(ticket, callId), inArray(mcpToolCalls.status, ["waiting", "failed"])),
    )
    .returning({ id: mcpToolCalls.id });
  if (!dismissed) throw notWaiting();
}

/** Forgets what old calls sent and returned. That they happened stays. */
export async function clearOldToolCalls(now = new Date()): Promise<number> {
  const cleared = await db
    .update(mcpToolCalls)
    .set({
      args: {},
      result: null,
      error: null,
      // Without its inputs it can't run.
      status: sql`case when ${mcpToolCalls.status} in ('waiting', 'failed') then 'dismissed' else ${mcpToolCalls.status} end`,
    })
    .where(
      and(
        lt(mcpToolCalls.createdAt, new Date(now.getTime() - KEEP_DETAILS_MS)),
        or(
          sql`${mcpToolCalls.args} <> '{}'::jsonb`,
          sql`${mcpToolCalls.result} is not null`,
          sql`${mcpToolCalls.error} is not null`,
          inArray(mcpToolCalls.status, ["waiting", "failed"]),
        ),
      ),
    )
    .returning({ id: mcpToolCalls.id });
  return cleared.length;
}
