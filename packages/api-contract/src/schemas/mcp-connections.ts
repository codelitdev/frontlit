import { z } from "zod";

/** Remote MCP servers a team connects (docs/mcp-connections.md). */
export const mcpAuthTypeSchema = z.enum(["oauth", "header", "none"]);
export type McpAuthType = z.infer<typeof mcpAuthTypeSchema>;

/** `pending`: nobody has signed in yet. */
export const mcpConnectionStatusSchema = z.enum([
  "pending",
  "connected",
  "needs_reconnect",
]);
export type McpConnectionStatus = z.infer<typeof mcpConnectionStatusSchema>;

export const mcpToolSchema = z.object({
  name: z.string(),
  title: z.string().nullable(),
  description: z.string(),
  /** JSON Schema of the tool's inputs. */
  inputSchema: z.record(z.string(), z.unknown()),
  /** The server says it changes nothing. */
  readOnlyHint: z.boolean(),
  /** Identifies this version of the tool when marking it reviewed. */
  hash: z.string(),
  /** The server changed it, and it's paused until someone reviews it. */
  needsReview: z.boolean(),
});
export type McpTool = z.infer<typeof mcpToolSchema>;

/** Never includes credentials. */
export const mcpConnectionSchema = z.object({
  connectionId: z.string(),
  name: z.string(),
  url: z.string(),
  authType: mcpAuthTypeSchema,
  status: mcpConnectionStatusSchema,
  tools: z.array(mcpToolSchema),
  lastError: z.string().nullable(),
  /** Email of the person whose access it uses. */
  connectedBy: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type McpConnection = z.infer<typeof mcpConnectionSchema>;

const mcpUrlSchema = z.string().trim().min(1).max(2000);
const mcpNameSchema = z.string().trim().min(1).max(60);

export const mcpHeaderSchema = z.object({
  name: z.string().trim().min(1).max(100),
  value: z.string().trim().min(1).max(8000),
});

export const inspectMcpServerBodySchema = z.object({ url: mcpUrlSchema });

/** How a server says to sign in. */
export const mcpServerSignInSchema = z.object({
  authType: mcpAuthTypeSchema,
  /** For OAuth: FrontLit can't register itself with this server, so the team
   * has to create a client there and give us its ID. */
  needsClient: z.boolean(),
  /** The address to allow when creating that client. */
  redirectUrl: z.string(),
});
export type McpServerSignIn = z.infer<typeof mcpServerSignInSchema>;

export const createMcpConnectionBodySchema = z.object({
  name: mcpNameSchema,
  url: mcpUrlSchema,
  auth: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("oauth"),
      clientId: z.string().trim().min(1).max(2000).optional(),
      clientSecret: z.string().trim().min(1).max(8000).optional(),
    }),
    z.object({ type: z.literal("header"), header: mcpHeaderSchema }),
    z.object({ type: z.literal("none") }),
  ]),
});
export type CreateMcpConnectionBody = z.infer<typeof createMcpConnectionBodySchema>;

export const updateMcpConnectionBodySchema = z.object({
  name: mcpNameSchema.optional(),
  /** Replaces the API key. */
  header: mcpHeaderSchema.optional(),
  /** Changed tools someone has looked at, in the version they saw. */
  reviewedTools: z
    .array(z.object({ name: z.string(), hash: z.string() }))
    .max(200)
    .optional(),
});
export type UpdateMcpConnectionBody = z.infer<typeof updateMcpConnectionBodySchema>;

export const finishMcpSignInBodySchema = z.object({
  code: z.string().min(1).max(8000),
  state: z.string().min(1).max(500),
  /** The provider's identity, when it sends one back. */
  iss: z.string().max(2000).optional(),
});

/** What a tool's input can take from the conversation instead of the AI. */
export const MCP_PLACEHOLDERS = [
  "requester.email",
  "requester.name",
  "requester.externalId",
  "requester.accountId",
  "ticket.id",
  "ticket.url",
  "ticket.subject",
] as const;
export type McpPlaceholder = (typeof MCP_PLACEHOLDERS)[number];

/** The ones that say whose data to return. */
export const MCP_IDENTITY_PLACEHOLDERS: readonly McpPlaceholder[] = [
  "requester.email",
  "requester.externalId",
  "requester.accountId",
];

/** The placeholder a text consists of, e.g. `{{requester.email}}`. */
export function mcpPlaceholderOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^\{\{\s*([\w.]+)\s*\}\}$/.exec(value)?.[1] ?? null;
}

/** Who writes an input: the AI, or the team in advance. A fixed value can be
 * any JSON, and a text in it that is exactly one placeholder is replaced. */
export const mcpToolInputSchema = z.discriminatedUnion("by", [
  z.object({
    by: z.literal("ai"),
    /** What to write. Only automations use it: elsewhere a customer asks. */
    instructions: z.string().trim().max(500).optional(),
  }),
  z.object({ by: z.literal("team"), value: z.any() }),
]);
export type McpToolInput = z.infer<typeof mcpToolInputSchema>;

/** Whose data a tool returns or changes (docs/mcp-connections.md §6). It
 * decides whether the AI may run it or a teammate has to. */
export const mcpDataScopeSchema = z.enum(["public", "requester", "internal"]);
export type McpDataScope = z.infer<typeof mcpDataScopeSchema>;

/** What the team uses a tool for. An `action` changes something, so it never
 * runs twice by itself. A `lookup` doesn't, which the person who added it
 * confirmed: a server's own claim isn't enough. */
export const mcpToolEffectSchema = z.enum(["lookup", "action"]);
export type McpToolEffect = z.infer<typeof mcpToolEffectSchema>;

const toolSettings = {
  /** The MCP server's connection. */
  mcpConnectionId: z.string(),
  toolName: z.string(),
  effect: mcpToolEffectSchema,
  /** For an action, `internal` means that a teammate approves every call. */
  dataScope: mcpDataScopeSchema,
  /** By input name. An input that isn't listed is never sent. */
  inputs: z.record(z.string(), mcpToolInputSchema),
  /** The team's own words for the AI. Tools describe themselves without
   * knowing the business. */
  whenToUse: z.string().trim().max(500).default(""),
};

/** A tool that a support channel's AI can use. */
export const channelToolSchema = z.object({ toolId: z.string(), ...toolSettings });
export type ChannelTool = z.infer<typeof channelToolSchema>;

export const channelToolsSchema = z.object({
  items: z.array(channelToolSchema),
  /** False when the team's AI provider can't use tools. */
  supported: z.boolean(),
});
export type ChannelTools = z.infer<typeof channelToolsSchema>;

export const saveChannelToolBodySchema = z.object(toolSettings);
export type SaveChannelToolBody = z.infer<typeof saveChannelToolBodySchema>;

export const testChannelToolBodySchema = saveChannelToolBodySchema.extend({
  /** Stands in for what the AI would write. */
  args: z.record(z.string(), z.any()),
  /** Stands in for the conversation. */
  sample: z.record(z.enum(MCP_PLACEHOLDERS), z.string().max(500)),
});
export type TestChannelToolBody = z.infer<typeof testChannelToolBodySchema>;

export const channelToolTestSchema = z.object({
  ok: z.boolean(),
  /** The inputs as they were sent. */
  args: z.record(z.string(), z.any()),
  /** What the tool returned, or what went wrong. */
  text: z.string(),
});
export type ChannelToolTest = z.infer<typeof channelToolTestSchema>;

/** A lookup or action on a ticket. `waiting`: a teammate decides whether to run
 * it. `unknown`: it was sent, but no answer came, so it may have worked. */
export const ticketToolCallSchema = z.object({
  callId: z.string(),
  server: z.string(),
  tool: z.string(),
  effect: mcpToolEffectSchema,
  status: z.enum(["waiting", "running", "succeeded", "failed", "unknown", "dismissed"]),
  args: z.record(z.string(), z.any()),
  result: z.string().nullable(),
  error: z.string().nullable(),
  /** JSON Schema of the inputs a teammate can change before running it. The
   * others were set by the team, or come from the conversation. */
  editable: z.record(z.string(), z.unknown()).nullable(),
  /** Email of the teammate who ran or dismissed it. */
  decidedBy: z.string().nullable(),
  createdAt: z.string().nullable(),
});
export type TicketToolCall = z.infer<typeof ticketToolCallSchema>;

/** What makes an automation run its tool (docs/mcp-connections.md §12). */
export const mcpEventSchema = z.enum([
  "lead.captured",
  "ticket.created",
  /** The AI or the customer asked for a person. */
  "ticket.escalated",
  /** It became `resolved` or `closed`. */
  "ticket.closed",
]);
export type McpEvent = z.infer<typeof mcpEventSchema>;

/** AI can write an input only from a conversation. */
export const mcpEventHasConversation = (event: McpEvent) => event !== "lead.captured";

const TICKET_EVENT_PLACEHOLDERS = [
  ...MCP_PLACEHOLDERS,
  "ticket.message",
  "ticket.channel",
] as const;

/** What an automation's inputs can take from each event. */
export const MCP_EVENT_PLACEHOLDERS = {
  "lead.captured": ["requester.email", "lead.page"],
  "ticket.created": TICKET_EVENT_PLACEHOLDERS,
  "ticket.escalated": [
    ...TICKET_EVENT_PLACEHOLDERS,
    "ticket.transcript",
    "ticket.reason",
  ],
  "ticket.closed": [
    ...TICKET_EVENT_PLACEHOLDERS,
    "ticket.transcript",
    "ticket.assignee",
  ],
} as const satisfies Record<McpEvent, readonly string[]>;
export type McpEventPlaceholder = (typeof MCP_EVENT_PLACEHOLDERS)[McpEvent][number];

/** `pending`: about to run, or to be tried again at `nextAttemptAt`.
 * `unknown`: it was sent, but no answer came, so it may have worked. */
export const mcpRunStatusSchema = z.enum([
  "pending",
  "running",
  "succeeded",
  "failed",
  "unknown",
]);
export type McpRunStatus = z.infer<typeof mcpRunStatusSchema>;

export const saveMcpAutomationBodySchema = z.object({
  event: mcpEventSchema,
  toolName: z.string(),
  /** By input name. An input that isn't listed is never sent. */
  inputs: z.record(z.string(), mcpToolInputSchema),
});
export type SaveMcpAutomationBody = z.infer<typeof saveMcpAutomationBodySchema>;

/** Runs one of the server's tools every time something happens. */
export const mcpAutomationSchema = saveMcpAutomationBodySchema.extend({
  automationId: z.string(),
  lastRun: z
    .object({ status: mcpRunStatusSchema, createdAt: z.string().nullable() })
    .nullable(),
});
export type McpAutomation = z.infer<typeof mcpAutomationSchema>;

export const mcpAutomationsSchema = z.object({
  items: z.array(mcpAutomationSchema),
  /** Whether the team's AI can write inputs. */
  aiAvailable: z.boolean(),
});
export type McpAutomations = z.infer<typeof mcpAutomationsSchema>;

export const mcpAutomationRunSchema = z.object({
  runId: z.string(),
  event: mcpEventSchema,
  toolName: z.string(),
  status: mcpRunStatusSchema,
  /** What was sent, or will be. */
  args: z.record(z.string(), z.any()),
  result: z.string().nullable(),
  error: z.string().nullable(),
  attempts: z.number(),
  nextAttemptAt: z.string().nullable(),
  /** The conversation it ran for. */
  ticketId: z.string().nullable(),
  createdAt: z.string().nullable(),
});
export type McpAutomationRun = z.infer<typeof mcpAutomationRunSchema>;

export const runToolCallBodySchema = z.object({
  /** Replaces what the AI wrote. */
  args: z.record(z.string(), z.any()).optional(),
});
