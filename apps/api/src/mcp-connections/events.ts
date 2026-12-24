import type { McpEvent } from "@frontlit/api-contract";
import { and, asc, eq } from "drizzle-orm";
import { db } from "../db/client";
import {
  accounts,
  mcpAutomationRuns,
  mcpAutomations,
  mcpConnections,
  ticketMessages,
  type TicketAiStopReason,
  type tickets,
} from "../db/schema";
import type { DbExecutor } from "../db/transaction";
import { ticketMessageText } from "../tickets/message-text";
import {
  aiInstructions,
  eventArgs,
  missingInput,
  ticketFacts,
  type ToolFacts,
} from "./inputs";

type TicketRow = typeof tickets.$inferSelect;

const MAX_MESSAGE_CHARS = 8_000;
/** Of a longer conversation, the start says what it's about and the end how it
 * went. */
const TRANSCRIPT_START_CHARS = 3_000;
const TRANSCRIPT_END_CHARS = 9_000;

/** Why the team got a conversation, for people who don't know FrontLit. */
const REASONS: Record<TicketAiStopReason, string> = {
  visitor_request: "The customer asked for a person",
  unsure: "AI wasn't sure of the answer",
  empty_retrieval: "The docs don't cover it",
  topic: "Your team handles this topic",
  turn_cap: "AI reached its reply limit",
  agent_takeover: "A teammate took over",
  app_error: "The customer's app reported an error",
  lookup: "A teammate has to look something up",
  action: "A teammate has to check an action",
};

/** Queues every automation for something that happened. What to send is decided
 * now, so later changes to a ticket or an automation don't alter it. */
export async function raiseEvent(
  teamId: string,
  event: McpEvent,
  /** A function if they take work to find, since most teams automate nothing. */
  found: ToolFacts | (() => Promise<ToolFacts>),
  { ticketDbId, executor = db }: { ticketDbId?: string; executor?: DbExecutor } = {},
) {
  const automations = await executor
    .select({ automation: mcpAutomations, tools: mcpConnections.tools })
    .from(mcpAutomations)
    .innerJoin(mcpConnections, eq(mcpConnections.id, mcpAutomations.mcpConnectionId))
    .where(and(eq(mcpConnections.teamId, teamId), eq(mcpAutomations.event, event)));
  if (!automations.length) return;
  const facts = typeof found === "function" ? await found() : found;
  await executor.insert(mcpAutomationRuns).values(
    automations.map(({ automation, tools }) => {
      const args = eventArgs(automation.inputs, facts);
      const instructions = aiInstructions(automation.inputs);
      const tool = tools.find(({ name }) => name === automation.toolName);
      const missing =
        tool && missingInput(tool.inputSchema, { ...args, ...instructions });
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
          : Object.keys(instructions).length
            ? {
                forAi: {
                  inputs: instructions,
                  conversation: `Subject: ${facts["ticket.subject"] ?? ""}\n\n${facts["ticket.transcript"] ?? ""}`,
                },
              }
            : {}),
      };
    }),
  );
}

export function raiseTicketCreated(
  ticket: TicketRow,
  message: string,
  executor?: DbExecutor,
) {
  const text = message.slice(0, MAX_MESSAGE_CHARS);
  return raiseEvent(
    ticket.teamId,
    "ticket.created",
    {
      ...ticketFacts(ticket),
      "ticket.message": text,
      "ticket.channel": ticket.channel,
      "ticket.transcript": `Customer: ${text}`,
    },
    { ticketDbId: ticket.id, executor },
  );
}

/** Something happened to a conversation that already has messages. */
export function raiseTicketEvent(
  event: "ticket.escalated" | "ticket.closed",
  ticket: TicketRow,
  executor: DbExecutor = db,
) {
  return raiseEvent(
    ticket.teamId,
    event,
    async () => {
      const said = (
        await executor
          .select()
          .from(ticketMessages)
          .where(eq(ticketMessages.ticketId, ticket.id))
          .orderBy(asc(ticketMessages.createdAt))
      ).filter(({ author }) => author !== "system");
      const first = said.find(({ author }) => author === "requester");
      return {
        ...ticketFacts(ticket),
        "ticket.message": first && textOf(first).slice(0, MAX_MESSAGE_CHARS),
        "ticket.channel": ticket.channel,
        "ticket.transcript": transcriptOf(said),
        "ticket.reason": ticket.aiStopReason && REASONS[ticket.aiStopReason],
        "ticket.assignee": await emailOf(ticket.assigneeAccountId, executor),
      };
    },
    { ticketDbId: ticket.id, executor },
  );
}

type MessageRow = typeof ticketMessages.$inferSelect;

/** A message's text, with its paragraphs on lines of their own. */
function textOf({ content }: MessageRow): string {
  const { content: blocks } = content as { content?: unknown };
  return (Array.isArray(blocks) ? blocks : [content])
    .map(ticketMessageText)
    .join("\n")
    .trim();
}

function transcriptOf(messages: MessageRow[]): string {
  const who = { requester: "Customer", bot: "AI", agent: "Teammate", system: "" };
  const all = messages
    .map(
      (message) =>
        `${message.externalAuthorName || who[message.author]}: ${textOf(message)}`,
    )
    .join("\n\n");
  return all.length <= TRANSCRIPT_START_CHARS + TRANSCRIPT_END_CHARS
    ? all
    : `${all.slice(0, TRANSCRIPT_START_CHARS)}\n\n[…]\n\n${all.slice(-TRANSCRIPT_END_CHARS)}`;
}

async function emailOf(accountId: string | null, executor: DbExecutor) {
  if (!accountId) return null;
  const [row] = await executor
    .select({ email: accounts.email })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  return row?.email;
}
