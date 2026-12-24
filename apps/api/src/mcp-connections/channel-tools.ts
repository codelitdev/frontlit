import type {
  ChannelTool,
  ChannelTools,
  ChannelToolTest,
  SaveChannelToolBody,
  TestChannelToolBody,
} from "@frontlit/api-contract";
import { and, asc, eq } from "drizzle-orm";
import { getResolvedAiConfig, type ResolvedAiConfig } from "../ai/queries";
import { db } from "../db/client";
import {
  channelTools,
  mcpConnections,
  type McpToolRow,
  type tickets,
} from "../db/schema";
import type { ChannelConnection } from "../channels/connections";
import { TEAMMATE_TOOL_TIMEOUT_MS, type McpConnectionRow } from "./client";
import {
  McpConnectionError,
  findConnection,
  runMcpTool,
  type ToolOutcome,
} from "./connections";
import {
  identifiesRequester,
  inputsProblem,
  mergeArgs,
  schemaForAi,
  teamArgs,
  ticketFacts,
} from "./inputs";
import { mcpConnectionsEnabled } from "./safe-fetch";

type TicketRow = typeof tickets.$inferSelect;
type ChannelToolRow = typeof channelTools.$inferSelect;

/** More makes models choose badly, and costs tokens on every message. */
const MAX_TOOLS_PER_CHANNEL = 15;
const MAX_NAME_LENGTH = 64;

/** Its SDK runs tools on its own server and can't offer ours. */
export function supportsTools(
  config: Pick<ResolvedAiConfig, "provider"> | null,
): boolean {
  return config?.provider !== "opencode";
}

function toPublic(row: ChannelToolRow, connection: McpConnectionRow): ChannelTool {
  return {
    toolId: row.toolId,
    mcpConnectionId: connection.connectionId,
    toolName: row.toolName,
    effect: row.effect,
    dataScope: row.dataScope,
    inputs: row.inputs,
    whenToUse: row.whenToUse,
  };
}

function toolsOf(channel: Pick<ChannelConnection, "id">) {
  return db
    .select({ row: channelTools, connection: mcpConnections })
    .from(channelTools)
    .innerJoin(mcpConnections, eq(mcpConnections.id, channelTools.mcpConnectionId))
    .where(eq(channelTools.channelConnectionId, channel.id))
    .orderBy(asc(channelTools.createdAt));
}

export async function listChannelTools(
  channel: ChannelConnection,
): Promise<ChannelTools> {
  const [items, config] = await Promise.all([
    toolsOf(channel),
    getResolvedAiConfig(channel.teamId),
  ]);
  return {
    items: items.map(({ row, connection }) => toPublic(row, connection)),
    supported: supportsTools(config),
  };
}

/** The tool if it can be called now, or an error that says why not. */
export function usableTool(connection: McpConnectionRow, toolName: string): McpToolRow {
  const tool = connection.tools.find(({ name }) => name === toolName);
  if (!tool)
    throw new McpConnectionError("unknown_tool", "The server doesn't offer this tool.");
  if (tool.needsReview)
    throw new McpConnectionError(
      "needs_review",
      "The server changed this tool. Review it in Integrations first.",
    );
  if (connection.status !== "connected")
    throw new McpConnectionError(
      "not_connected",
      `${connection.name} has to be reconnected in Integrations first.`,
    );
  return tool;
}

async function checkSettings(teamId: string, body: SaveChannelToolBody) {
  const connection = await findConnection(teamId, body.mcpConnectionId);
  const tool = usableTool(connection, body.toolName);
  const problem = inputsProblem(tool.inputSchema, body.inputs);
  if (problem) throw new McpConnectionError("invalid_inputs", problem);
  if (body.dataScope === "requester" && !identifiesRequester(body.inputs))
    throw new McpConnectionError(
      "no_requester",
      `Take at least one input from the customer's email, user ID or account ID, so that the tool ${body.effect === "action" ? "changes" : "returns"} only their data.`,
    );
  return connection;
}

export async function saveChannelTool(
  channel: ChannelConnection,
  body: SaveChannelToolBody,
): Promise<ChannelTool> {
  const connection = await checkSettings(channel.teamId, body);
  const attached = await toolsOf(channel);
  const isNew = !attached.some(
    ({ row }) =>
      row.mcpConnectionId === connection.id && row.toolName === body.toolName,
  );
  if (isNew && attached.length >= MAX_TOOLS_PER_CHANNEL)
    throw new McpConnectionError(
      "too_many_tools",
      `A channel can use up to ${MAX_TOOLS_PER_CHANNEL} tools.`,
    );
  const { effect, dataScope, inputs, whenToUse } = body;
  const [row] = await db
    .insert(channelTools)
    .values({
      channelConnectionId: channel.id,
      mcpConnectionId: connection.id,
      toolName: body.toolName,
      effect,
      dataScope,
      inputs,
      whenToUse,
    })
    .onConflictDoUpdate({
      target: [
        channelTools.channelConnectionId,
        channelTools.mcpConnectionId,
        channelTools.toolName,
      ],
      set: { effect, dataScope, inputs, whenToUse, updatedAt: new Date() },
    })
    .returning();
  return toPublic(row, connection);
}

export async function removeChannelTool(channel: ChannelConnection, toolId: string) {
  const removed = await db
    .delete(channelTools)
    .where(
      and(
        eq(channelTools.channelConnectionId, channel.id),
        eq(channelTools.toolId, toolId),
      ),
    )
    .returning({ id: channelTools.id });
  if (!removed.length)
    throw new McpConnectionError("not_found", "This tool isn't in use here.", 404);
}

export async function testChannelTool(
  channel: ChannelConnection,
  body: TestChannelToolBody,
): Promise<ChannelToolTest> {
  // An action runs only for a conversation.
  if (body.effect === "action")
    throw new McpConnectionError(
      "changes_something",
      "An action can't be tried out, because it would really happen.",
    );
  const connection = await checkSettings(channel.teamId, body);
  const fromTeam = teamArgs(body.inputs, body.sample);
  if (!fromTeam)
    throw new McpConnectionError(
      "missing_sample",
      "Fill in every sample detail that the tool uses.",
    );
  const args = mergeArgs(body.inputs, fromTeam, body.args);
  const outcome = await runMcpTool(connection, body.toolName, args);
  return { ok: outcome.ok, args, text: outcome.ok ? outcome.text : outcome.error };
}

/** A tool as offered to the AI for one conversation. */
export type AttachedTool = {
  /** What the model calls it. */
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The team's words for when to use it, or empty. */
  whenToUse: string;
  /** The AI may run it itself. Otherwise a teammate has to. */
  automatic: boolean;
  /** For the ticket. */
  record: {
    channelToolId: string;
    server: string;
    tool: string;
    effect: ChannelToolRow["effect"];
  };
  /** The inputs to send, given what the AI wrote. */
  args: (fromAi: unknown) => Record<string, unknown>;
  /** Null when it didn't run and a teammate has to decide. */
  run: (args: Record<string, unknown>) => Promise<ToolOutcome | null>;
};

/** An action that the AI does without asking a teammate. */
export function isOwnAction({ automatic, record }: AttachedTool): boolean {
  return automatic && record.effect === "action";
}

/**
 * Whether the AI may run a tool and show its result in this conversation
 * (docs/mcp-connections.md §6). Prompts can't protect anyone's data, so this
 * doesn't depend on what the AI or the visitor says. Text in a file can give
 * the AI instructions, so with one a teammate decides about every action.
 */
export function runsAutomatically(
  { effect, dataScope }: Pick<ChannelToolRow, "effect" | "dataScope">,
  ticket: Pick<TicketRow, "requesterVerified" | "audience">,
  hasFile: boolean,
): boolean {
  if (effect === "action" && hasFile) return false;
  if (dataScope === "public") return true;
  return (
    dataScope === "requester" &&
    ticket.requesterVerified &&
    ticket.audience === "private"
  );
}

/** A name every AI provider accepts, unlike any in `taken`. */
function modelToolName(server: string, tool: string, taken: Set<string>): string {
  const clean = (text: string) => text.replace(/[^a-zA-Z0-9_-]+/g, "_");
  const base = `${clean(server).toLowerCase()}__${clean(tool)}`;
  let name = base.slice(0, MAX_NAME_LENGTH);
  for (let n = 2; taken.has(name); n++)
    name = `${base.slice(0, MAX_NAME_LENGTH - 4)}_${n}`;
  taken.add(name);
  return name;
}

/** The tools the AI can use in a conversation. */
export async function toolsForTicket(
  ticket: TicketRow,
  channel: ChannelConnection,
  aiConfig: ResolvedAiConfig,
  hasFile: boolean,
): Promise<AttachedTool[]> {
  if (!mcpConnectionsEnabled() || !supportsTools(aiConfig)) return [];
  const facts = ticketFacts(ticket);
  const taken = new Set<string>();
  return (await toolsOf(channel)).flatMap(({ row, connection }): AttachedTool[] => {
    const tool = connection.tools.find(({ name }) => name === row.toolName);
    if (!tool || tool.needsReview || connection.status !== "connected") return [];
    const fromTeam = teamArgs(row.inputs, facts);
    if (!fromTeam) return [];
    return [
      {
        name: modelToolName(connection.name, tool.name, taken),
        description: [tool.title, tool.description].filter(Boolean).join(": "),
        inputSchema: schemaForAi(tool.inputSchema, row.inputs),
        whenToUse: row.whenToUse,
        automatic: runsAutomatically(row, ticket, hasFile),
        record: {
          channelToolId: row.id,
          server: connection.name,
          tool: tool.title || tool.name,
          effect: row.effect,
        },
        args: (fromAi) => mergeArgs(row.inputs, fromTeam, fromAi),
        run: (args) => runMcpTool(connection, tool.name, args),
      },
    ];
  });
}

/** A tool that a teammate can run now, or an error that says why not. */
export async function attachedToolFor(channelToolId: string | null) {
  const [attached] = channelToolId
    ? await db
        .select({ row: channelTools, connection: mcpConnections })
        .from(channelTools)
        .innerJoin(mcpConnections, eq(mcpConnections.id, channelTools.mcpConnectionId))
        .where(eq(channelTools.id, channelToolId))
    : [];
  if (!attached)
    throw new McpConnectionError(
      "tool_removed",
      "This tool was removed from the channel.",
    );
  const { row, connection } = attached;
  const tool = usableTool(connection, row.toolName);
  return {
    inputs: row.inputs,
    inputSchema: tool.inputSchema,
    run: (args: Record<string, unknown>) =>
      runMcpTool(connection, row.toolName, args, TEAMMATE_TOOL_TIMEOUT_MS),
  };
}
