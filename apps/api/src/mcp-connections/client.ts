import { createHash } from "node:crypto";
import {
  Client,
  StreamableHTTPClientTransport,
  type AuthProvider,
  type Tool,
} from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { withDbTransaction } from "../db/transaction";
import { mcpConnections, type McpToolRow } from "../db/schema";
import { readAuth, refreshTokens, writeAuth, type McpAuth } from "./oauth";
import { safeFetch } from "./safe-fetch";

export type McpConnectionRow = typeof mcpConnections.$inferSelect;
/** Enough to talk to a server, saved or not. */
export type McpServer = Pick<McpConnectionRow, "url"> & { id?: string };

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_TOOLS = 200;
/** While the AI waits for it. */
const TOOL_TIMEOUT_MS = 8_000;
/** While a teammate does. */
export const TEAMMATE_TOOL_TIMEOUT_MS = 30_000;
const MAX_RESULT_CHARS = 8_000;

/** The server no longer accepts the stored credentials. */
export class NeedsReconnectError extends Error {
  constructor() {
    super("The server didn't accept the sign-in.");
    this.name = "NeedsReconnectError";
  }
}

/** Gets a new access token, once however many calls find the old one expired:
 * most providers accept a refresh token only one time. */
async function replaceToken(id: string, expired: string): Promise<string> {
  const token = await withDbTransaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(mcpConnections)
      .where(eq(mcpConnections.id, id))
      .for("update");
    if (!row) return null;
    const auth = readAuth(row.encryptedAuth);
    if (auth.tokens && auth.tokens.access_token !== expired)
      return auth.tokens.access_token;
    const tokens = await refreshTokens(row.url, auth);
    if (!tokens) return null;
    await tx
      .update(mcpConnections)
      .set({ encryptedAuth: writeAuth({ ...auth, tokens }), updatedAt: new Date() })
      .where(eq(mcpConnections.id, id));
    return tokens.access_token;
  });
  if (!token) throw new NeedsReconnectError();
  return token;
}

function authProvider(id: string | undefined, auth: McpAuth): AuthProvider {
  let token = auth.tokens?.access_token;
  return {
    token: async () => token,
    onUnauthorized: async () => {
      if (!id || !token) throw new NeedsReconnectError();
      token = await replaceToken(id, token);
    },
  };
}

/** Opens a connection to the server for as long as `use` takes. */
export async function withMcpClient<T>(
  server: McpServer,
  auth: McpAuth,
  use: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client(
    { name: "FrontLit", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    fetch: safeFetch,
    onInsufficientScope: "throw",
    ...(auth.header
      ? { requestInit: { headers: { [auth.header.name]: auth.header.value } } }
      : { authProvider: authProvider(server.id, auth) }),
  });
  try {
    await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
    return await use(client);
  } finally {
    await client.close().catch(() => {});
  }
}

/** The same for equal values, whatever order the server sends keys in. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

function toRow(tool: Tool): McpToolRow {
  const seen = {
    name: tool.name,
    title: tool.title ?? tool.annotations?.title ?? null,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema as Record<string, unknown>,
    readOnlyHint: tool.annotations?.readOnlyHint === true,
  };
  return {
    ...seen,
    hash: createHash("sha256").update(stableJson(seen)).digest("hex"),
    needsReview: false,
  };
}

export async function fetchTools(
  server: McpServer,
  auth: McpAuth,
): Promise<McpToolRow[]> {
  const { tools } = await withMcpClient(server, auth, (client) =>
    client.listTools(undefined, { timeout: REQUEST_TIMEOUT_MS }),
  );
  return tools.slice(0, MAX_TOOLS).map(toRow);
}

export class ToolTimeoutError extends Error {
  constructor() {
    super("The server took too long to answer.");
    this.name = "ToolTimeoutError";
  }
}

/** Runs a tool and returns its text. Calls `onSend` when the request goes out:
 * from then on, the tool may have run even if this throws. */
export async function callTool(
  server: McpServer,
  auth: McpAuth,
  name: string,
  args: Record<string, unknown>,
  {
    timeoutMs = TOOL_TIMEOUT_MS,
    onSend,
  }: { timeoutMs?: number; onSend?: () => void } = {},
): Promise<{ failed: boolean; text: string }> {
  let timer: NodeJS.Timeout | undefined;
  let gaveUp = false;
  const result = await Promise.race([
    withMcpClient(server, auth, (client) => {
      // Connecting took too long, and the caller was told that it didn't run.
      if (gaveUp) throw new ToolTimeoutError();
      onSend?.();
      return client.callTool({ name, arguments: args }, { timeout: timeoutMs });
    }),
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        gaveUp = true;
        reject(new ToolTimeoutError());
      }, timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
  const written = result.content
    .flatMap((part) => (part.type === "text" ? part.text : []))
    .join("\n");
  const text =
    written ||
    (result.structuredContent ? JSON.stringify(result.structuredContent) : "") ||
    "(The tool returned no text.)";
  return {
    failed: result.isError === true,
    // Postgres can't store a null character.
    text: text.replaceAll("\u0000", "").slice(0, MAX_RESULT_CHARS),
  };
}

/** Pauses the tools whose definition changed, so that a server can't give an
 * approved tool another meaning. */
export function mergeTools(known: McpToolRow[], fetched: McpToolRow[]): McpToolRow[] {
  const before = new Map(known.map((tool) => [tool.name, tool]));
  return fetched.map((tool) => {
    const old = before.get(tool.name);
    return old
      ? { ...tool, needsReview: old.needsReview || old.hash !== tool.hash }
      : tool;
  });
}
