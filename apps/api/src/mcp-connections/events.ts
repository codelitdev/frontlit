import type { McpEvent } from "@frontlit/api-contract";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import {
  mcpAutomationRuns,
  mcpAutomations,
  mcpConnections,
  type tickets,
} from "../db/schema";
import type { DbExecutor } from "../db/transaction";
import { eventArgs, missingInput, ticketFacts, type ToolFacts } from "./inputs";

const MAX_MESSAGE_CHARS = 8_000;

/** Queues every automation for something that happened. What to send is decided
 * now, so later changes to a ticket or an automation don't alter it. */
export async function raiseEvent(
  teamId: string,
  event: McpEvent,
  facts: ToolFacts,
  { ticketDbId, executor = db }: { ticketDbId?: string; executor?: DbExecutor } = {},
) {
  const automations = await executor
    .select({ automation: mcpAutomations, tools: mcpConnections.tools })
    .from(mcpAutomations)
    .innerJoin(mcpConnections, eq(mcpConnections.id, mcpAutomations.mcpConnectionId))
    .where(and(eq(mcpConnections.teamId, teamId), eq(mcpAutomations.event, event)));
  if (!automations.length) return;
  await executor.insert(mcpAutomationRuns).values(
    automations.map(({ automation, tools }) => {
      const args = eventArgs(automation.inputs, facts);
      const tool = tools.find(({ name }) => name === automation.toolName);
      const missing = tool && missingInput(tool.inputSchema, args);
      return {
        mcpConnectionId: automation.mcpConnectionId,
        automationId: automation.id,
        ticketId: ticketDbId,
        event,
        toolName: automation.toolName,
        args,
        ...(missing
          ? {
              status: "failed" as const,
              error: `It wasn't sent, because there was nothing to put in "${missing}".`,
            }
          : {}),
      };
    }),
  );
}

export function raiseTicketCreated(
  ticket: typeof tickets.$inferSelect,
  message: string,
  executor?: DbExecutor,
) {
  return raiseEvent(
    ticket.teamId,
    "ticket.created",
    {
      ...ticketFacts(ticket),
      "ticket.message": message.slice(0, MAX_MESSAGE_CHARS),
      "ticket.channel": ticket.channel,
    },
    { ticketDbId: ticket.id, executor },
  );
}
