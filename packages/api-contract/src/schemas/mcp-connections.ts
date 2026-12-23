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
