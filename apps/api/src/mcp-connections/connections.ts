import {
  OAuthClientFlowError,
  OAuthError,
  ProtocolError,
  SdkHttpError,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import type {
  CreateMcpConnectionBody,
  McpConnection,
  McpServerSignIn,
  UpdateMcpConnectionBody,
} from "@frontlit/api-contract";
import { and, asc, count, eq } from "drizzle-orm";
import { db } from "../db/client";
import { withDbTransaction } from "../db/transaction";
import { accounts, mcpConnections } from "../db/schema";
import { logger } from "../services/log";
import { serializeDates } from "../utils/public";
import {
  NeedsReconnectError,
  ToolTimeoutError,
  callTool,
  fetchTools,
  mergeTools,
  type McpConnectionRow,
} from "./client";
import {
  completeSignIn,
  connectionIdOfState,
  discoverSignIn,
  isPendingSignIn,
  mcpRedirectUrl,
  readAuth,
  startSignIn,
  writeAuth,
  type McpAuth,
} from "./oauth";
import { BlockedAddressError, assertAllowedUrl } from "./safe-fetch";

const MAX_CONNECTIONS = 20;

/** A problem to show the person, in words that help them fix it. */
export class McpConnectionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = "McpConnectionError";
  }
}

const notFound = () =>
  new McpConnectionError("not_found", "This connection doesn't exist.", 404);

function isRefusedSignIn(error: unknown): boolean {
  return (
    error instanceof NeedsReconnectError ||
    error instanceof UnauthorizedError ||
    (error instanceof SdkHttpError && (error.status === 401 || error.status === 403))
  );
}

/** Whether the server answered that it didn't do what was asked. */
function isRefusal(error: unknown): boolean {
  return (
    isRefusedSignIn(error) ||
    error instanceof ProtocolError ||
    (error instanceof SdkHttpError && !!error.status && error.status < 500)
  );
}

/** Says what went wrong without repeating the server's own text, which could
 * be anything. The log has the rest. */
function explain(error: unknown, teamId: string): McpConnectionError {
  if (error instanceof McpConnectionError) return error;
  logger.warn(
    {
      teamId,
      error: (error instanceof Error ? error.message : String(error)).slice(0, 300),
    },
    "MCP server request failed",
  );
  if (error instanceof BlockedAddressError)
    return new McpConnectionError("address_not_allowed", error.message);
  if (isRefusedSignIn(error))
    return new McpConnectionError(
      "sign_in_refused",
      "The server didn't accept these credentials.",
    );
  if (error instanceof OAuthError || error instanceof OAuthClientFlowError)
    return new McpConnectionError(
      "sign_in_failed",
      "The server's sign-in didn't work. Try again, or check its setup.",
    );
  return new McpConnectionError(
    "server_unreachable",
    "Couldn't reach an MCP server at this address. Check the address, and that the server is running.",
  );
}

function parseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new McpConnectionError(
      "invalid_url",
      "Enter the server's full address, starting with https://.",
    );
  }
  try {
    assertAllowedUrl(url);
  } catch (error) {
    throw new McpConnectionError("address_not_allowed", (error as Error).message);
  }
  url.hash = "";
  return url.toString();
}

/** Headers that would change the request itself. */
const RESERVED_HEADERS = new Set([
  "accept",
  "connection",
  "content-length",
  "content-type",
  "host",
  "transfer-encoding",
]);

function checkHeader(header: { name: string; value: string }) {
  const valid =
    /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(header.name) &&
    /^[\x20-\x7e]+$/.test(header.value) &&
    !RESERVED_HEADERS.has(header.name.toLowerCase());
  if (!valid)
    throw new McpConnectionError(
      "invalid_header",
      "This header name or value can't be used.",
    );
  return header;
}

async function toPublic(row: McpConnectionRow): Promise<McpConnection> {
  const { id, teamId, encryptedAuth, connectedByAccountId, ...connection } = row;
  const account =
    connectedByAccountId &&
    (await db.query.accounts.findFirst({
      where: eq(accounts.id, connectedByAccountId),
    }));
  return {
    ...serializeDates(connection),
    connectedBy: account ? account.email : null,
  };
}

export async function findConnection(teamId: string, connectionId: string) {
  const row = await db.query.mcpConnections.findFirst({
    where: and(
      eq(mcpConnections.teamId, teamId),
      eq(mcpConnections.connectionId, connectionId),
    ),
  });
  if (!row) throw notFound();
  return row;
}

async function save(id: string, patch: Partial<typeof mcpConnections.$inferInsert>) {
  const [row] = await db
    .update(mcpConnections)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(mcpConnections.id, id))
    .returning();
  if (!row) throw notFound();
  return row;
}

export async function listMcpConnections(teamId: string): Promise<McpConnection[]> {
  const rows = await db.query.mcpConnections.findMany({
    where: eq(mcpConnections.teamId, teamId),
    orderBy: asc(mcpConnections.createdAt),
  });
  return Promise.all(rows.map(toPublic));
}

export async function inspectMcpServer(
  teamId: string,
  address: string,
): Promise<McpServerSignIn> {
  const url = parseUrl(address);
  const redirectUrl = mcpRedirectUrl();
  let status: number;
  try {
    const found = await discoverSignIn(url);
    const { open, discovery, needsClient } = found;
    status = found.status;
    // Some servers list their tools to anyone and ask to sign in later.
    if (discovery) return { authType: "oauth", needsClient, redirectUrl };
    if (open) return { authType: "none", needsClient: false, redirectUrl };
    if (status === 401 || status === 403)
      return { authType: "header", needsClient: false, redirectUrl };
  } catch (error) {
    throw explain(error, teamId);
  }
  throw new McpConnectionError(
    "not_an_mcp_server",
    `There's no MCP server at this address. It answered with HTTP ${status}.`,
  );
}

export async function createMcpConnection(
  teamId: string,
  accountId: string,
  { name, url: address, auth: signIn }: CreateMcpConnectionBody,
): Promise<McpConnection> {
  const url = parseUrl(address);
  const [{ total }] = await db
    .select({ total: count() })
    .from(mcpConnections)
    .where(eq(mcpConnections.teamId, teamId));
  if (total >= MAX_CONNECTIONS)
    throw new McpConnectionError(
      "too_many_connections",
      `A workspace can connect up to ${MAX_CONNECTIONS} MCP servers.`,
    );

  const auth: McpAuth = {};
  if (signIn.type === "header") auth.header = checkHeader(signIn.header);
  if (signIn.type === "oauth" && signIn.clientId)
    auth.ownClient = {
      client_id: signIn.clientId,
      client_secret: signIn.clientSecret,
    };
  const signedIn = signIn.type !== "oauth";
  const tools = signedIn
    ? await fetchTools({ url }, auth).catch((error) => {
        throw explain(error, teamId);
      })
    : [];
  const [row] = await db
    .insert(mcpConnections)
    .values({
      teamId,
      name,
      url,
      authType: signIn.type,
      encryptedAuth: writeAuth(auth),
      status: signedIn ? "connected" : "pending",
      tools,
      connectedByAccountId: accountId,
    })
    .returning();
  return toPublic(row);
}

/** Fetches the tools and records whether that worked. */
async function loadTools(row: McpConnectionRow): Promise<McpConnectionRow> {
  try {
    const fetched = await fetchTools(row, readAuth(row.encryptedAuth));
    return await save(row.id, {
      status: "connected",
      lastError: null,
      tools: mergeTools(row.tools, fetched),
    });
  } catch (error) {
    const problem = explain(error, row.teamId);
    await save(row.id, {
      lastError: problem.message,
      ...(isRefusedSignIn(error) ? { status: "needs_reconnect" as const } : {}),
    });
    throw problem;
  }
}

export type ToolOutcome =
  | { ok: true; text: string }
  /** `error` is for the team. It can be the server's own text.
   * `mayHaveRun`: the request went out, but no answer came back.
   * `canRetry`: it certainly didn't run, and may work later. */
  | { ok: false; error: string; mayHaveRun?: boolean; canRetry?: boolean };

/** Calls a tool. Never throws: what went wrong is part of the outcome. */
export async function runMcpTool(
  row: McpConnectionRow,
  toolName: string,
  args: Record<string, unknown>,
  timeoutMs?: number,
): Promise<ToolOutcome> {
  let sent = false;
  try {
    const { failed, text } = await callTool(
      row,
      readAuth(row.encryptedAuth),
      toolName,
      args,
      { timeoutMs, onSend: () => (sent = true) },
    );
    return failed ? { ok: false, error: text } : { ok: true, text };
  } catch (error) {
    const mayHaveRun = sent && !isRefusal(error);
    const canRetry =
      !sent ||
      isRefusedSignIn(error) ||
      (error instanceof SdkHttpError && error.status === 429);
    if (error instanceof ToolTimeoutError)
      return { ok: false, error: error.message, mayHaveRun, canRetry };
    const problem = explain(error, row.teamId);
    if (isRefusedSignIn(error))
      await save(row.id, { status: "needs_reconnect", lastError: problem.message });
    return {
      ok: false,
      error: mayHaveRun
        ? "The connection was lost before the server answered."
        : problem.message,
      mayHaveRun,
      canRetry,
    };
  }
}

export async function refreshMcpTools(teamId: string, connectionId: string) {
  const row = await findConnection(teamId, connectionId);
  if (row.status === "pending")
    throw new McpConnectionError("not_signed_in", "Sign in to this server first.");
  return toPublic(await loadTools(row));
}

export async function updateMcpConnection(
  teamId: string,
  accountId: string,
  connectionId: string,
  { name, header, reviewedTools }: UpdateMcpConnectionBody,
): Promise<McpConnection> {
  let row = await findConnection(teamId, connectionId);
  if (header) {
    if (row.authType !== "header")
      throw new McpConnectionError("no_api_key", "This server doesn't use an API key.");
    const auth: McpAuth = { header: checkHeader(header) };
    // A key that doesn't work must not replace one that does.
    const fetched = await fetchTools(row, auth).catch((error) => {
      throw explain(error, teamId);
    });
    row = await save(row.id, {
      encryptedAuth: writeAuth(auth),
      status: "connected",
      lastError: null,
      tools: mergeTools(row.tools, fetched),
      connectedByAccountId: accountId,
    });
  }
  if (name || reviewedTools) {
    const reviewed = new Map(reviewedTools?.map((tool) => [tool.name, tool.hash]));
    row = await save(row.id, {
      name,
      tools: row.tools.map((tool) =>
        reviewed.get(tool.name) === tool.hash ? { ...tool, needsReview: false } : tool,
      ),
    });
  }
  return toPublic(row);
}

export async function removeMcpConnection(teamId: string, connectionId: string) {
  const row = await findConnection(teamId, connectionId);
  await db.delete(mcpConnections).where(eq(mcpConnections.id, row.id));
}

export async function authorizeMcpConnection(
  teamId: string,
  accountId: string,
  connectionId: string,
): Promise<{ url: string }> {
  const row = await findConnection(teamId, connectionId);
  if (row.authType !== "oauth")
    throw new McpConnectionError("no_sign_in", "This server has no sign-in page.");
  try {
    const { discovery, scope } = await discoverSignIn(row.url);
    if (!discovery)
      throw new McpConnectionError(
        "no_sign_in",
        "This server doesn't offer a sign-in. Connect it with an API key instead.",
      );
    const { url, pending } = await startSignIn({
      serverUrl: row.url,
      connectionId,
      accountId,
      ownClient: readAuth(row.encryptedAuth).ownClient,
      discovery,
      scope,
    });
    await changeAuth(row.id, (auth) => ({ ...auth, pending }));
    return { url };
  } catch (error) {
    throw explain(error, teamId);
  }
}

/** Changes the stored credentials without losing a change made meanwhile. */
function changeAuth(id: string, change: (auth: McpAuth) => McpAuth) {
  return withDbTransaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(mcpConnections)
      .where(eq(mcpConnections.id, id))
      .for("update");
    if (!row) throw notFound();
    const before = readAuth(row.encryptedAuth);
    await tx
      .update(mcpConnections)
      .set({ encryptedAuth: writeAuth(change(before)), updatedAt: new Date() })
      .where(eq(mcpConnections.id, id));
    return before;
  });
}

export async function finishMcpSignIn(
  teamId: string,
  accountId: string,
  { code, state, iss }: { code: string; state: string; iss?: string },
): Promise<McpConnection> {
  const expired = new McpConnectionError(
    "sign_in_expired",
    "This sign-in has expired or was already used. Start it again from Integrations.",
  );
  const row = await findConnection(teamId, connectionIdOfState(state)).catch(() => {
    throw expired;
  });
  if (!isPendingSignIn(readAuth(row.encryptedAuth).pending, state, accountId))
    throw expired;
  // It works once, so whoever removes it is the one who may continue.
  const { pending } = await changeAuth(row.id, ({ pending, ...auth }) =>
    pending?.state === state ? auth : { ...auth, pending },
  );
  if (!isPendingSignIn(pending, state, accountId)) throw expired;
  try {
    const signedIn = await completeSignIn(row.url, pending, code, iss);
    await changeAuth(row.id, (auth) => ({ ...auth, ...signedIn }));
  } catch (error) {
    throw explain(error, teamId);
  }
  return toPublic(
    await loadTools(
      await save(row.id, { status: "connected", connectedByAccountId: accountId }),
    ),
  );
}
