import type { TicketToolCall } from "@frontlit/api-contract";
import { and, asc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "../db/client";
import { mcpToolCalls, type tickets } from "../db/schema";
import { runAttachedTool, type AttachedTool } from "./channel-tools";
import { McpConnectionError, type ToolOutcome } from "./connections";

type TicketRow = typeof tickets.$inferSelect;

/** The inputs and results are personal data, so they don't stay forever. */
const KEEP_DETAILS_MS = 30 * 24 * 60 * 60 * 1000;

const outcomeColumns = (outcome: ToolOutcome) =>
  outcome.ok
    ? { status: "succeeded" as const, result: outcome.text, error: null }
    : { status: "failed" as const, result: null, error: outcome.error };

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
    ...(outcome ? outcomeColumns(outcome) : { status: "waiting" as const }),
  });
}

export async function ticketToolCalls(ticketDbId: string): Promise<TicketToolCall[]> {
  const rows = await db.query.mcpToolCalls.findMany({
    where: eq(mcpToolCalls.ticketId, ticketDbId),
    orderBy: asc(mcpToolCalls.createdAt),
  });
  return rows.map(
    ({ callId, server, tool, status, args, result, error, createdAt }) => ({
      callId,
      server,
      tool,
      status,
      args,
      result,
      error,
      createdAt: createdAt.toISOString(),
    }),
  );
}

/** A call a teammate can still decide about. */
const undecided = (ticket: TicketRow, callId: string) =>
  and(
    eq(mcpToolCalls.ticketId, ticket.id),
    eq(mcpToolCalls.callId, callId),
    inArray(mcpToolCalls.status, ["waiting", "failed"]),
  );

/** Runs a lookup for the team. The customer doesn't see the result. */
export async function runToolCall(
  ticket: TicketRow,
  callId: string,
  accountId: string,
) {
  const call = await db.query.mcpToolCalls.findFirst({
    where: undecided(ticket, callId),
  });
  if (!call)
    throw new McpConnectionError(
      "not_found",
      "This lookup isn't waiting any more.",
      404,
    );
  if (ticket.status === "closed")
    throw new McpConnectionError("closed", "This conversation is closed.");
  if (!call.channelToolId)
    throw new McpConnectionError(
      "tool_removed",
      "This tool was removed from the channel.",
    );
  const outcome = await runAttachedTool(call.channelToolId, call.args);
  await db
    .update(mcpToolCalls)
    .set({
      ...outcomeColumns(outcome),
      decidedByAccountId: accountId,
      updatedAt: new Date(),
    })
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
    .where(undecided(ticket, callId))
    .returning({ id: mcpToolCalls.id });
  if (!dismissed)
    throw new McpConnectionError(
      "not_found",
      "This lookup isn't waiting any more.",
      404,
    );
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
          inArray(mcpToolCalls.status, ["waiting", "failed"]),
        ),
      ),
    )
    .returning({ id: mcpToolCalls.id });
  return cleared.length;
}
