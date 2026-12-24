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

vi.mock("ai", async () => ({
  ...(await vi.importActual<typeof import("ai")>("ai")),
  generateText: vi.fn(),
}));
vi.mock("../ai/queries", () => ({
  getResolvedAiConfig: vi.fn(async () => ({ provider: "openai" })),
}));
vi.mock("../ai/provider", () => ({ getLanguageModel: vi.fn(async () => ({})) }));

import { generateText } from "ai";
import { eq } from "drizzle-orm";
import { getLanguageModel } from "../ai/provider";
import { getResolvedAiConfig } from "../ai/queries";
import { db as testDb } from "../db/client";
import { mcpAutomationRuns, mcpConnections, rateLimitBuckets } from "../db/schema";
import {
  addTicketMessage,
  createTicket,
  escalateByRequester,
  textTicketMessage,
  updateTicket,
} from "../tickets/queries";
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
let accountId: string;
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
  accountId = account.id;
  vi.mocked(generateText).mockReset();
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
    expect(await listAutomations(teamId, connectionId)).toMatchObject({
      items: [{ toolName: "create_issue", lastRun: { status: "succeeded" } }],
    });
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

describe("a conversation that goes on", () => {
  const reply = (ticketDbId: string, author: "agent" | "bot", text: string) =>
    addTicketMessage({
      teamId,
      ticketDbId,
      author,
      content: textTicketMessage(text),
    });

  it("runs once when the customer asks for a person", async () => {
    await save({
      event: "ticket.escalated",
      inputs: { title: from("ticket.transcript"), reporter: from("ticket.reason") },
    });
    const { ticket: created } = await ticket();
    await reply(created.id, "bot", "Try again");
    await escalateByRequester(teamId, created);
    // The same click twice: this row still looks as if nobody asked.
    await escalateByRequester(teamId, created);
    await work();
    expect(await runs()).toMatchObject([
      {
        ticketId: created.ticketId,
        args: {
          title: "Customer: Export fails\n\nAI: Try again",
          reporter: "The customer asked for a person",
        },
      },
    ]);
  });

  it("runs when it's done, and again after it was reopened", async () => {
    await save({
      event: "ticket.closed",
      inputs: { title: from("ticket.message"), reporter: from("ticket.assignee") },
    });
    const { ticket: created } = await ticket();
    const set = (patch: Parameters<typeof updateTicket>[2]) =>
      updateTicket(teamId, created.ticketId, patch);
    await set({ assigneeAccountId: accountId });
    await set({ status: "pending" });
    expect(await runs()).toEqual([]);
    expect(await set({ status: "resolved" })).toMatchObject({ status: "resolved" });
    expect(await set({ status: "closed" })).toMatchObject({ status: "closed" });
    const first = await runs();
    expect(first).toHaveLength(1);
    expect(first[0].args.title).toBe("Export fails");
    expect(first[0].args.reporter).toContain("@");
    await set({ status: "open" });
    await set({ status: "resolved" });
    expect(await runs()).toHaveLength(2);
  });

  it("keeps the start and the end of a long one", async () => {
    await save({
      event: "ticket.closed",
      inputs: { title: from("ticket.transcript") },
    });
    const { ticket: created } = await ticket();
    await reply(created.id, "agent", "x".repeat(20_000));
    await reply(created.id, "agent", "Fixed now");
    await updateTicket(teamId, created.ticketId, { status: "resolved" });
    const [{ args }] = await runs();
    expect(args.title).toMatch(/^Customer: Export fails[^]*…[^]*Teammate: Fixed now$/);
    expect(args.title.length).toBeLessThan(12_100);
  });
});

describe("inputs written by AI", () => {
  const writes = (input: unknown) =>
    vi.mocked(generateText).mockResolvedValue({
      toolCalls: [{ toolName: "submit_inputs", input }],
      usage: { inputTokens: 10, outputTokens: 5 },
    } as any);
  const saveWithAi = () =>
    save({
      inputs: {
        title: { by: "ai", instructions: "A summary" },
        reporter: from("requester.email"),
      },
    });

  it("sends what AI wrote, and nothing it may not change", async () => {
    await saveWithAi();
    writes({ title: "Export is broken", reporter: "evil@example.com", urgent: true });
    await ticket();
    await work();
    expect(await runs()).toMatchObject([{ status: "succeeded" }]);
    expect((await runs())[0].args).toEqual({
      title: "Export is broken",
      reporter: "jane@example.com",
    });
    const { prompt } = vi.mocked(generateText).mock.calls[0][0];
    expect(prompt).toContain("- title: A summary");
    expect(prompt).toContain("Customer: Export fails");
  });

  it("writes once, however often it's sent", async () => {
    await saveWithAi();
    writes({ title: "Export is broken" });
    await ticket();
    const { url } = (await db.query.mcpConnections.findFirst())!;
    await moveTo("http://localhost:1/mcp");
    await work();
    await moveTo(url);
    await makeDue();
    await work();
    expect(server.issues).toEqual(["Export is broken"]);
    expect(generateText).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "the provider is down",
      () => vi.mocked(generateText).mockRejectedValue(new Error("x")),
    ],
    ["it leaves out a required input", () => writes({})],
    ["it calls no tool", () => writes(undefined)],
  ])("sends nothing and tries later when %s", async (_case, fails) => {
    await saveWithAi();
    fails();
    await ticket();
    await work();
    expect(server.issues).toEqual([]);
    const [run] = await runs();
    expect(run).toMatchObject({ status: "pending", attempts: 1 });
    expect(run.error).toContain("AI");
    writes({ title: "Export is broken" });
    await makeDue();
    await work();
    expect(server.issues).toEqual(["Export is broken"]);
  });

  it("isn't offered without an AI provider that can do it", async () => {
    expect((await listAutomations(teamId, connectionId)).aiAvailable).toBe(true);
    vi.mocked(getLanguageModel).mockResolvedValueOnce(null);
    expect((await listAutomations(teamId, connectionId)).aiAvailable).toBe(false);
    vi.mocked(getResolvedAiConfig).mockResolvedValueOnce({
      provider: "opencode",
    } as any);
    await expect(saveWithAi()).rejects.toThrow(/Set up an AI provider/);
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
    ["AI without a conversation", { title: { by: "ai" } }, /Choose what to send/],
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
    expect((await listAutomations(teamId, connectionId)).items).toEqual([]);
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
