import {
  MCP_EVENT_PLACEHOLDERS,
  mcpEventHasConversation,
  type McpAutomation,
  type McpAutomationRun,
  type McpAutomations,
  type SaveMcpAutomationBody,
} from "@frontlit/api-contract";
import { and, asc, desc, eq, inArray, lt, lte } from "drizzle-orm";
import { db } from "../db/client";
import {
  mcpAutomationRuns,
  mcpAutomations,
  mcpConnections,
  tickets,
} from "../db/schema";
import { hit } from "../inbox-ai/rate-limit";
import { startLoop, stopAll } from "../inbox-ai/worker";
import { serializeDates } from "../utils/public";
import { AI_UNAVAILABLE, aiForInputs, writeInputs } from "./ai-inputs";
import { usableTool } from "./channel-tools";
import { TEAMMATE_TOOL_TIMEOUT_MS } from "./client";
import {
  McpConnectionError,
  findConnection,
  runMcpTool,
  type ToolOutcome,
} from "./connections";
import { inputsProblem } from "./inputs";
import { mcpConnectionsEnabled } from "./safe-fetch";

const MAX_AUTOMATIONS = 20;
const RECENT_RUNS = 50;
const RUNS_AT_ONCE = 3;
/** Runs hold personal data, so they don't stay forever. */
const KEEP_RUNS_MS = 30 * 24 * 60 * 60 * 1000;
/** A run still going after this lost its process, and may have worked. */
const LOST_AFTER_MS = 2 * 60_000;
/** Waits 1, 2, 4… minutes, up to 4 hours: together about a day. */
const MAX_ATTEMPTS = 13;
const backoffMs = (attempts: number) => Math.min(2 ** (attempts - 1), 240) * 60_000;
/** Stops an automation that sets itself off, such as one that opens a ticket
 * for every new ticket. */
const RUNS_PER_AUTOMATION = { windowMs: 60 * 60_000, max: 300 };

type AutomationRow = typeof mcpAutomations.$inferSelect;
type RunRow = typeof mcpAutomationRuns.$inferSelect;

async function toPublic(row: AutomationRow): Promise<McpAutomation> {
  const last = await db.query.mcpAutomationRuns.findFirst({
    where: eq(mcpAutomationRuns.automationId, row.id),
    orderBy: desc(mcpAutomationRuns.createdAt),
  });
  return {
    automationId: row.automationId,
    event: row.event,
    toolName: row.toolName,
    inputs: row.inputs,
    lastRun: last
      ? { status: last.status, createdAt: last.createdAt.toISOString() }
      : null,
  };
}

const automationsOf = (mcpConnectionId: string) =>
  db.query.mcpAutomations.findMany({
    where: eq(mcpAutomations.mcpConnectionId, mcpConnectionId),
    orderBy: asc(mcpAutomations.createdAt),
  });

export async function listAutomations(
  teamId: string,
  connectionId: string,
): Promise<McpAutomations> {
  const connection = await findConnection(teamId, connectionId);
  return {
    items: await Promise.all((await automationsOf(connection.id)).map(toPublic)),
    aiAvailable: Boolean(await aiForInputs(teamId)),
  };
}

/** One tool runs at most once per event, so saving it again changes it. */
export async function saveAutomation(
  teamId: string,
  connectionId: string,
  { event, toolName, inputs }: SaveMcpAutomationBody,
): Promise<McpAutomation> {
  const connection = await findConnection(teamId, connectionId);
  const tool = usableTool(connection, toolName);
  const byAi = Object.keys(inputs).find((name) => inputs[name].by === "ai");
  const problem =
    byAi && !mcpEventHasConversation(event)
      ? `Choose what to send as "${byAi}". AI can only write from a conversation.`
      : byAi && !(await aiForInputs(teamId))
        ? AI_UNAVAILABLE
        : inputsProblem(tool.inputSchema, inputs, MCP_EVENT_PLACEHOLDERS[event]);
  if (problem) throw new McpConnectionError("invalid_inputs", problem);
  const existing = await automationsOf(connection.id);
  const isNew = !existing.some(
    (row) => row.event === event && row.toolName === toolName,
  );
  if (isNew && existing.length >= MAX_AUTOMATIONS)
    throw new McpConnectionError(
      "too_many_automations",
      `A server can have up to ${MAX_AUTOMATIONS} automations.`,
    );
  const [row] = await db
    .insert(mcpAutomations)
    .values({ mcpConnectionId: connection.id, event, toolName, inputs })
    .onConflictDoUpdate({
      target: [
        mcpAutomations.mcpConnectionId,
        mcpAutomations.event,
        mcpAutomations.toolName,
      ],
      set: { inputs, updatedAt: new Date() },
    })
    .returning();
  return toPublic(row);
}

export async function removeAutomation(
  teamId: string,
  connectionId: string,
  automationId: string,
) {
  const connection = await findConnection(teamId, connectionId);
  const row = (await automationsOf(connection.id)).find(
    (item) => item.automationId === automationId,
  );
  if (!row)
    throw new McpConnectionError("not_found", "This automation doesn't exist.", 404);
  await db.delete(mcpAutomations).where(eq(mcpAutomations.id, row.id));
}

export async function listAutomationRuns(
  teamId: string,
  connectionId: string,
): Promise<McpAutomationRun[]> {
  const connection = await findConnection(teamId, connectionId);
  const rows = await db
    .select({ run: mcpAutomationRuns, ticketId: tickets.ticketId })
    .from(mcpAutomationRuns)
    .leftJoin(tickets, eq(tickets.id, mcpAutomationRuns.ticketId))
    .where(eq(mcpAutomationRuns.mcpConnectionId, connection.id))
    .orderBy(desc(mcpAutomationRuns.createdAt))
    .limit(RECENT_RUNS);
  return rows.map(({ run, ticketId }) => {
    const { runId, event, toolName, status, args, result, error, attempts } = run;
    const { createdAt, nextAttemptAt } = serializeDates(run);
    return {
      runId,
      event,
      toolName,
      status,
      args,
      result,
      error,
      attempts,
      nextAttemptAt: status === "pending" ? nextAttemptAt : null,
      ticketId,
      createdAt,
    };
  });
}

/** Queues a run again because a person asked for it. */
export async function retryAutomationRun(
  teamId: string,
  connectionId: string,
  runId: string,
) {
  const connection = await findConnection(teamId, connectionId);
  const [queued] = await db
    .update(mcpAutomationRuns)
    .set({
      status: "pending",
      attempts: 0,
      nextAttemptAt: new Date(),
      error: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(mcpAutomationRuns.mcpConnectionId, connection.id),
        eq(mcpAutomationRuns.runId, runId),
        inArray(mcpAutomationRuns.status, ["failed", "unknown"]),
      ),
    )
    .returning({ id: mcpAutomationRuns.id });
  if (!queued)
    throw new McpConnectionError("not_found", "This run can't be tried again.", 404);
}

async function claimNextRun(): Promise<RunRow | null> {
  const next = await db.query.mcpAutomationRuns.findFirst({
    where: and(
      eq(mcpAutomationRuns.status, "pending"),
      lte(mcpAutomationRuns.nextAttemptAt, new Date()),
    ),
    orderBy: asc(mcpAutomationRuns.nextAttemptAt),
  });
  if (!next) return null;
  const [claimed] = await db
    .update(mcpAutomationRuns)
    .set({ status: "running", attempts: next.attempts + 1, updatedAt: new Date() })
    .where(
      and(eq(mcpAutomationRuns.id, next.id), eq(mcpAutomationRuns.status, "pending")),
    )
    .returning();
  return claimed ?? null;
}

async function send(run: RunRow): Promise<ToolOutcome> {
  const connection = await db.query.mcpConnections.findFirst({
    where: eq(mcpConnections.id, run.mcpConnectionId),
  });
  if (!connection || !run.automationId)
    return { ok: false, error: "This automation was removed." };
  const { windowMs, max } = RUNS_PER_AUTOMATION;
  if (!(await hit(`mcp-automation:${run.automationId}`, windowMs, max)))
    return {
      ok: false,
      error: `This automation ran more than ${max} times in an hour, so FrontLit stopped it.`,
    };
  let args = run.args;
  try {
    const tool = usableTool(connection, run.toolName);
    if (run.forAi) {
      args = { ...(await writeInputs(connection.teamId, tool, run.forAi)), ...args };
      // Written once, so that trying again sends the same.
      await db
        .update(mcpAutomationRuns)
        .set({ args, forAi: null })
        .where(eq(mcpAutomationRuns.id, run.id));
    }
  } catch (error) {
    // Someone may review the tool, reconnect the server or fix the AI in time.
    return { ok: false, error: (error as Error).message, canRetry: true };
  }
  return runMcpTool(connection, run.toolName, args, TEAMMATE_TOOL_TIMEOUT_MS);
}

/** Runs what's due. It's sent again only if it certainly never ran. */
export async function processOneAutomationRun(): Promise<boolean> {
  if (!mcpConnectionsEnabled()) return false;
  await db
    .update(mcpAutomationRuns)
    .set({ status: "unknown", error: "FrontLit restarted before the server answered." })
    .where(
      and(
        eq(mcpAutomationRuns.status, "running"),
        lt(mcpAutomationRuns.updatedAt, new Date(Date.now() - LOST_AFTER_MS)),
      ),
    );
  const run = await claimNextRun();
  if (!run) return false;
  const outcome = await send(run);
  const again = !outcome.ok && outcome.canRetry && run.attempts < MAX_ATTEMPTS;
  await db
    .update(mcpAutomationRuns)
    .set({
      status: outcome.ok
        ? "succeeded"
        : again
          ? "pending"
          : outcome.mayHaveRun
            ? "unknown"
            : "failed",
      result: outcome.ok ? outcome.text : null,
      error: outcome.ok ? null : outcome.error,
      nextAttemptAt: again
        ? new Date(Date.now() + backoffMs(run.attempts))
        : run.nextAttemptAt,
      updatedAt: new Date(),
    })
    .where(eq(mcpAutomationRuns.id, run.id));
  return true;
}

/** Its own worker, so that a slow server never holds up anything else. */
export function startAutomationWorker(): () => void {
  return stopAll(
    Array.from({ length: RUNS_AT_ONCE }, () =>
      startLoop("MCP automation", processOneAutomationRun),
    ),
  );
}

export async function deleteOldAutomationRuns(now = new Date()): Promise<number> {
  const deleted = await db
    .delete(mcpAutomationRuns)
    .where(lt(mcpAutomationRuns.createdAt, new Date(now.getTime() - KEEP_RUNS_MS)))
    .returning({ id: mcpAutomationRuns.id });
  return deleted.length;
}
