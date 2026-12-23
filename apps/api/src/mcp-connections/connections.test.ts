import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { makeTestDb, seedTeam, truncateAll, type TestDb } from "../test/db";
import { startMcpTestServer } from "../test/mcp-test-server";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));
vi.mock("../auth/better-auth", () => ({
  authBaseUrl: "http://localhost:4000",
  webClientUrl: "http://localhost:3000",
}));

import { db as testDb } from "../db/client";
import { mcpConnections } from "../db/schema";
import { withMcpClient } from "./client";
import {
  authorizeMcpConnection,
  createMcpConnection,
  finishMcpSignIn,
  inspectMcpServer,
  listMcpConnections,
  refreshMcpTools,
  removeMcpConnection,
  updateMcpConnection,
} from "./connections";
import { readAuth } from "./oauth";
import { safeFetch } from "./safe-fetch";

const db = testDb as unknown as TestDb;
let server: Awaited<ReturnType<typeof startMcpTestServer>>;
let teamId: string;
let accountId: string;
let email: string;

const at = (mode: string) => `${server.base}/${mode}/mcp`;
const row = async () => (await db.query.mcpConnections.findFirst())!;

const connectOAuth = (mode = "oauth", client = {}) =>
  createMcpConnection(teamId, accountId, {
    name: "Acme",
    url: at(mode),
    auth: { type: "oauth", ...client },
  });

/** Presses "Allow" on the provider's page and returns what it sends back. */
async function allow(connectionId: string) {
  const { url } = await authorizeMcpConnection(teamId, accountId, connectionId);
  const page = await (await fetch(url)).text();
  const back = new URL(page.match(/href="([^"]+)">Allow/)![1].replace(/&amp;/g, "&"));
  expect(back.origin + back.pathname).toBe(
    "http://localhost:3000/settings/integrations/mcp/callback",
  );
  return Object.fromEntries(back.searchParams) as {
    code: string;
    state: string;
    iss: string;
  };
}

async function signIn(mode?: string, client?: object) {
  const { connectionId } = await connectOAuth(mode, client);
  return finishMcpSignIn(teamId, accountId, await allow(connectionId));
}

beforeAll(async () => {
  server = await startMcpTestServer();
});
afterAll(() => server.close());

beforeEach(async () => {
  vi.stubEnv("MCP_ALLOWED_PRIVATE_HOSTS", "localhost");
  await truncateAll(db);
  const seeded = await seedTeam(db);
  teamId = seeded.team.id;
  accountId = seeded.account.id;
  email = seeded.account.email;
});
afterEach(() => {
  vi.unstubAllEnvs();
  server.controls["restore-tools"]();
  server.controls["token-recovery"]();
});

describe("finding out how to sign in", () => {
  it.each([
    ["open", "none", false],
    ["key", "header", false],
    ["oauth", "oauth", false],
    ["manual", "oauth", true],
  ])("recognizes the %s server", async (mode, authType, needsClient) => {
    expect(await inspectMcpServer(teamId, at(mode))).toMatchObject({
      authType,
      needsClient,
    });
  });

  it("says when there's no MCP server", async () => {
    await expect(
      inspectMcpServer(teamId, `${server.base}/nothing`),
    ).rejects.toMatchObject({ code: "not_an_mcp_server" });
    await expect(
      inspectMcpServer(teamId, "http://localhost:1/mcp"),
    ).rejects.toMatchObject({ code: "server_unreachable" });
    await expect(inspectMcpServer(teamId, "acme")).rejects.toMatchObject({
      code: "invalid_url",
    });
  });
});

describe("connecting without a sign-in page", () => {
  it("reads the tools of an open server", async () => {
    const connection = await createMcpConnection(teamId, accountId, {
      name: "Acme",
      url: at("open"),
      auth: { type: "none" },
    });
    expect(connection).toMatchObject({
      status: "connected",
      connectedBy: email,
      lastError: null,
    });
    expect(connection.tools).toMatchObject([
      {
        name: "get_order",
        title: "Get an order",
        readOnlyHint: true,
        needsReview: false,
        inputSchema: { properties: { order_number: { type: "string" } } },
      },
      { name: "get_plan", readOnlyHint: true },
      { name: "create_issue", readOnlyHint: false },
    ]);
  });

  it("keeps an API key secret, and refuses one that doesn't work", async () => {
    const create = (value: string) =>
      createMcpConnection(teamId, accountId, {
        name: "Acme",
        url: at("key"),
        auth: { type: "header", header: { name: "x-api-key", value } },
      });
    await expect(create("wrong")).rejects.toMatchObject({ code: "sign_in_refused" });
    expect(await listMcpConnections(teamId)).toEqual([]);

    const { connectionId } = await create("test-key");
    expect(JSON.stringify(await listMcpConnections(teamId))).not.toContain("test-key");
    expect((await row()).encryptedAuth).not.toContain("test-key");

    const header = { name: "x-api-key", value: "wrong" };
    await expect(
      updateMcpConnection(teamId, accountId, connectionId, { header }),
    ).rejects.toMatchObject({ code: "sign_in_refused" });
    expect(readAuth((await row()).encryptedAuth).header?.value).toBe("test-key");
  });

  it("refuses a header that would change the request", async () => {
    for (const header of [
      { name: "Host", value: "internal" },
      { name: "x-key", value: "a\r\nx-other: b" },
    ])
      await expect(
        createMcpConnection(teamId, accountId, {
          name: "Acme",
          url: at("key"),
          auth: { type: "header", header },
        }),
      ).rejects.toMatchObject({ code: "invalid_header" });
  });
});

describe("signing in with OAuth", () => {
  it("registers itself, signs in and reads the tools", async () => {
    const connection = await signIn();
    expect(connection).toMatchObject({ status: "connected", authType: "oauth" });
    expect(connection.tools).toHaveLength(3);
    expect(readAuth((await row()).encryptedAuth)).toMatchObject({
      tokens: { access_token: expect.any(String) },
    });
    expect(readAuth((await row()).encryptedAuth).pending).toBeUndefined();
  });

  it("uses a client made by hand", async () => {
    expect(
      await signIn("manual", {
        clientId: "manual-client",
        clientSecret: "manual-secret",
      }),
    ).toMatchObject({ status: "connected" });
  });

  it("accepts a sign-in once, from the person and team that started it", async () => {
    const { connectionId } = await connectOAuth();
    const result = await allow(connectionId);
    const other = await seedTeam(db);
    const expired = { code: "sign_in_expired" };
    await expect(
      finishMcpSignIn(teamId, other.account.id, result),
    ).rejects.toMatchObject(expired);
    await expect(
      finishMcpSignIn(other.team.id, accountId, result),
    ).rejects.toMatchObject(expired);
    await expect(
      finishMcpSignIn(teamId, accountId, { ...result, state: `${connectionId}.x` }),
    ).rejects.toMatchObject(expired);
    await finishMcpSignIn(teamId, accountId, result);
    await expect(finishMcpSignIn(teamId, accountId, result)).rejects.toMatchObject(
      expired,
    );
  });

  it("refuses an answer from another provider", async () => {
    const { connectionId } = await connectOAuth();
    const result = await allow(connectionId);
    await expect(
      finishMcpSignIn(teamId, accountId, { ...result, iss: "https://evil.example" }),
    ).rejects.toMatchObject({ code: "sign_in_failed" });
    expect((await row()).status).toBe("pending");
  });

  it("gets new tokens when they expire, once for simultaneous calls", async () => {
    await signIn();
    const connection = await row();
    const auth = readAuth(connection.encryptedAuth);
    server.controls.expire();
    const before = server.refreshes();
    const list = () => withMcpClient(connection, auth, (client) => client.listTools());
    expect((await list()).tools).toHaveLength(3);
    // Still holds the old token, as a call that started earlier would.
    expect((await list()).tools).toHaveLength(3);
    expect(server.refreshes()).toBe(before + 1);
  });

  it("stays connected while the provider is down for a moment", async () => {
    const { connectionId } = await signIn();
    server.controls.expire();
    server.controls["token-outage"]();
    await expect(refreshMcpTools(teamId, connectionId)).rejects.toMatchObject({
      code: "sign_in_failed",
    });
    expect(await row()).toMatchObject({
      status: "connected",
      lastError: expect.any(String),
    });
    server.controls["token-recovery"]();
    expect(await refreshMcpTools(teamId, connectionId)).toMatchObject({
      status: "connected",
      lastError: null,
    });
  });

  it("asks to reconnect once the access is gone, and keeps the tools", async () => {
    const { connectionId } = await signIn();
    server.controls.revoke();
    await expect(refreshMcpTools(teamId, connectionId)).rejects.toMatchObject({
      code: "sign_in_refused",
    });
    expect((await row()).status).toBe("needs_reconnect");
    const again = await finishMcpSignIn(teamId, accountId, await allow(connectionId));
    expect(again).toMatchObject({ connectionId, status: "connected", lastError: null });
    expect(again.tools).toHaveLength(3);
  });
});

describe("tools", () => {
  it("pauses one the server changed until that version is reviewed", async () => {
    const { connectionId } = await signIn();
    server.controls["change-tools"]();
    const changed = await refreshMcpTools(teamId, connectionId);
    expect(changed.tools.map((tool) => tool.needsReview)).toEqual([true, false, false]);
    // It stays paused if nobody looked.
    const again = await refreshMcpTools(teamId, connectionId);
    expect(again.tools[0].needsReview).toBe(true);

    const review = (hash: string) =>
      updateMcpConnection(teamId, accountId, connectionId, {
        reviewedTools: [{ name: "get_order", hash }],
      });
    expect((await review("an older version")).tools[0].needsReview).toBe(true);
    expect((await review(changed.tools[0].hash)).tools[0].needsReview).toBe(false);
  });
});

it("belongs to one team", async () => {
  const { connectionId } = await signIn();
  const other = await seedTeam(db);
  expect(await listMcpConnections(other.team.id)).toEqual([]);
  await expect(removeMcpConnection(other.team.id, connectionId)).rejects.toMatchObject({
    status: 404,
  });
  await removeMcpConnection(teamId, connectionId);
  expect(await db.select().from(mcpConnections)).toEqual([]);
});

describe("outbound requests", () => {
  it.each([
    "http://example.com/mcp",
    "https://127.0.0.1/mcp",
    "https://[::1]/mcp",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.5/mcp",
    "https://user:pass@example.com/mcp",
  ])("refuses %s", async (url) => {
    await expect(safeFetch(url)).rejects.toMatchObject({
      name: "BlockedAddressError",
    });
  });

  it("refuses a public name that points inside", async () => {
    vi.stubEnv("MCP_ALLOWED_PRIVATE_HOSTS", "");
    await expect(safeFetch("https://localhost/mcp")).rejects.toMatchObject({
      name: "BlockedAddressError",
    });
  });

  it("doesn't follow a redirect to another site", async () => {
    await expect(safeFetch(`${server.base}/moved/mcp`)).rejects.toMatchObject({
      name: "BlockedAddressError",
    });
  });

  it("stops reading a response that's too large", async () => {
    const response = await safeFetch(`${server.base}/large`);
    await expect(response.text()).rejects.toThrow();
  });

  it("can be turned off", async () => {
    vi.stubEnv("MCP_CONNECTIONS_ENABLED", "false");
    await expect(inspectMcpServer(teamId, at("open"))).rejects.toMatchObject({
      code: "address_not_allowed",
    });
  });
});
