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
import type { McpToolInput, SaveMcpAutomationBody } from "@frontlit/api-contract";
import { makeTestDb, seedTeam, truncateAll, type TestDb } from "../test/db";
import { startMcpTestServer } from "../test/mcp-test-server";

vi.mock("../db/client", async () => ({
  db: await makeTestDb(),
  sqlTransactionsEnabled: false,
}));
vi.mock("../auth/better-auth", () => ({
  authBaseUrl: "http://localhost:4000",
  webClientUrl: "http://localhost:3000",
}));

import { eq } from "drizzle-orm";
import { db as testDb } from "../db/client";
import { mcpAutomationRuns, mcpConnections, rateLimitBuckets } from "../db/schema";
import { createTicket } from "../tickets/queries";
import {
  deleteOldAutomationRuns,
  listAutomationRuns,
  listAutomations,
  processOneAutomationRun,
  removeAutomation,
  retryAutomationRun,
  saveAutomation,
} from "./automations";
import { createMcpConnection, removeMcpConnection } from "./connections";
import { raiseEvent } from "./events";

const db = testDb as unknown as TestDb;
let server: Awaited<ReturnType<typeof startMcpTestServer>>;
let teamId: string;
let connectionId: string;

const from = (name: string): McpToolInput => ({ by: "team", value: `{{${name}}}` });
const save = (body: Partial<SaveMcpAutomationBody> = {}) =>
  saveAutomation(teamId, connectionId, {
    event: "ticket.created",
    toolName: "create_issue",
    inputs: { title: from("ticket.message"), reporter: from("requester.email") },
    ...body,
  });
const saveForLeads = () =>
  save({ event: "lead.captured", inputs: { title: from("requester.email") } });
const lead = () =>
  raiseEvent(teamId, "lead.captured", { "requester.email": "jane@example.com" });
const ticket = (requesterEmail: string | null = "jane@example.com") =>
  createTicket({
    teamId,
    subject: "Help",
    message: "Export fails",
    requesterEmail,
    source: "form",
    scheduleAi: false,
    sendReceipt: false,
  });
const runs = () => listAutomationRuns(teamId, connectionId);
const moveTo = (url: string) => db.update(mcpConnections).set({ url });
const makeDue = () => db.update(mcpAutomationRuns).set({ nextAttemptAt: new Date(0) });
async function work() {
  while (await processOneAutomationRun());
}

beforeAll(async () => {
  server = await startMcpTestServer();
});
afterAll(() => server.close());
beforeEach(async () => {
  vi.stubEnv("MCP_ALLOWED_PRIVATE_HOSTS", "localhost");
  await truncateAll(db);
  await db.delete(rateLimitBuckets);
  server.issues.length = 0;
  const { team, account } = await seedTeam(db);
  teamId = team.id;
  ({ connectionId } = await createMcpConnection(teamId, account.id, {
    name: "Acme",
    url: `${server.base}/open/mcp`,
    auth: { type: "none" },
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  server.controls.fix();
});

describe("events", () => {
  it("runs its tool once for a new ticket, and links the ticket", async () => {
    await save();
    const { ticket: created } = await ticket();
    expect(await runs()).toMatchObject([{ status: "pending", attempts: 0 }]);
    await work();
    await work();
    expect(server.issues).toEqual(["Export fails"]);
    expect(await runs()).toMatchObject([
      {
        event: "ticket.created",
        status: "succeeded",
        args: { title: "Export fails", reporter: "jane@example.com" },
        result: "Opened: Export fails",
        ticketId: created.ticketId,
      },
    ]);
    expect(await listAutomations(teamId, connectionId)).toMatchObject([
      { toolName: "create_issue", lastRun: { status: "succeeded" } },
    ]);
  });

  it("runs only for its own event and team", async () => {
    await saveForLeads();
    await ticket();
    const other = await seedTeam(db);
    await raiseEvent(other.team.id, "lead.captured", { "requester.email": "x@y.z" });
    expect(await runs()).toEqual([]);
    await lead();
    await work();
    expect(server.issues).toEqual(["jane@example.com"]);
    expect(await runs()).toMatchObject([{ ticketId: null }]);
  });

  it("leaves out an optional detail that is missing", async () => {
    await save();
    await ticket(null);
    await work();
    expect(await runs()).toMatchObject([
      { status: "succeeded", args: { title: "Export fails" } },
    ]);
  });

  it("isn't sent without a detail the tool needs", async () => {
    await save({ inputs: { title: from("requester.name") } });
    await ticket();
    await work();
    expect(server.issues).toEqual([]);
    const [run] = await runs();
    expect(run.status).toBe("failed");
    expect(run.error).toContain('"title"');
  });
});

describe("when the other system doesn't cooperate", () => {
  it("tries again later when it was never reached", async () => {
    await saveForLeads();
    await lead();
    const { url } = (await db.query.mcpConnections.findFirst())!;
    await moveTo("http://localhost:1/mcp");
    await work();
    const [waiting] = await runs();
    expect(waiting).toMatchObject({ status: "pending", attempts: 1 });
    expect(Date.parse(waiting.nextAttemptAt!)).toBeGreaterThan(Date.now() + 50_000);
    await moveTo(url);
    await makeDue();
    await work();
    expect(server.issues).toHaveLength(1);
    expect(await runs()).toMatchObject([
      { status: "succeeded", attempts: 2, error: null },
    ]);
  });

  it("gives up after a day", async () => {
    await saveForLeads();
    await lead();
    await moveTo("http://localhost:1/mcp");
    await db.update(mcpAutomationRuns).set({ attempts: 12 });
    await work();
    expect(await runs()).toMatchObject([{ status: "failed", attempts: 13 }]);
  });

  it("waits while the tool needs a review or the server a sign-in", async () => {
    await saveForLeads();
    await lead();
    await db.update(mcpConnections).set({ status: "needs_reconnect" });
    await work();
    expect(await runs()).toMatchObject([{ status: "pending", attempts: 1 }]);
    await db.update(mcpConnections).set({ status: "connected" });
    await makeDue();
    await work();
    expect(server.issues).toHaveLength(1);
  });

  it("never repeats one by itself that may have worked", async () => {
    await saveForLeads();
    await lead();
    server.controls["drop-answers"]();
    await work();
    await makeDue();
    await work();
    expect(server.issues).toHaveLength(1);
    const [run] = await runs();
    expect(run.status).toBe("unknown");

    server.controls.fix();
    await retryAutomationRun(teamId, connectionId, run.runId);
    await work();
    expect(server.issues).toHaveLength(2);
    expect(await runs()).toMatchObject([{ status: "succeeded" }]);
    await expect(
      retryAutomationRun(teamId, connectionId, run.runId),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("doesn't repeat what the server refused", async () => {
    await save({
      event: "lead.captured",
      toolName: "get_plan",
      inputs: { email: from("requester.email") },
    });
    server.controls.break();
    await lead();
    await work();
    expect(await runs()).toMatchObject([
      { status: "failed", attempts: 1, error: "Internal: database offline" },
    ]);
  });

  it("doesn't repeat one whose process died", async () => {
    await saveForLeads();
    await lead();
    await db
      .update(mcpAutomationRuns)
      .set({ status: "running", updatedAt: new Date(Date.now() - 5 * 60_000) });
    await work();
    expect(server.issues).toEqual([]);
    expect(await runs()).toMatchObject([{ status: "unknown" }]);
  });

  it("stops one that runs far too often", async () => {
    await saveForLeads();
    await lead();
    const automation = (await db.query.mcpAutomations.findFirst())!;
    await db.insert(rateLimitBuckets).values({
      key: `mcp-automation:${automation.id}`,
      count: 300,
      resetAt: new Date(Date.now() + 60_000),
    });
    await work();
    expect(server.issues).toEqual([]);
    expect(await runs()).toMatchObject([{ status: "failed" }]);
  });

  it("sends nothing while MCP is turned off", async () => {
    await saveForLeads();
    await lead();
    vi.stubEnv("MCP_CONNECTIONS_ENABLED", "false");
    await work();
    expect(await runs()).toMatchObject([{ status: "pending", attempts: 0 }]);
  });
});

describe("setting one up", () => {
  it.each([
    ["an input left to AI", { title: { by: "ai" } }, /Choose what to send/],
    ["a missing input", {}, /needs the input "title"/],
    [
      "a detail the event doesn't have",
      { title: { by: "team", value: "{{ticket.message}}" } },
      /can fill in/,
    ],
  ])("refuses %s", async (_case, inputs, message) => {
    await expect(
      save({ event: "lead.captured", inputs: inputs as any }),
    ).rejects.toThrow(message);
  });

  it("changes one that exists, and keeps the log when it's removed", async () => {
    const { automationId } = await saveForLeads();
    expect((await saveForLeads()).automationId).toBe(automationId);
    await lead();
    await removeAutomation(teamId, connectionId, automationId);
    await work();
    expect(server.issues).toEqual([]);
    expect(await listAutomations(teamId, connectionId)).toEqual([]);
    expect(await runs()).toMatchObject([{ status: "failed" }]);
  });

  it("belongs to one team", async () => {
    const { automationId } = await saveForLeads();
    const { team } = await seedTeam(db);
    await expect(
      removeAutomation(team.id, connectionId, automationId),
    ).rejects.toMatchObject({ status: 404 });
    await expect(listAutomationRuns(team.id, connectionId)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("goes with its server, and runs go after 30 days", async () => {
    await saveForLeads();
    await lead();
    await lead();
    const [{ runId }] = await runs();
    await db
      .update(mcpAutomationRuns)
      .set({ createdAt: new Date(Date.now() - 31 * 24 * 60 * 60_000) })
      .where(eq(mcpAutomationRuns.runId, runId));
    expect(await deleteOldAutomationRuns()).toBe(1);
    await removeMcpConnection(teamId, connectionId);
    expect(await db.select().from(mcpAutomationRuns)).toEqual([]);
  });
});
