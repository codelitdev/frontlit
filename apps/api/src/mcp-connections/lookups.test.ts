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
import { MockLanguageModelV4 } from "ai/test";
import type { McpToolInput, SaveChannelToolBody } from "@frontlit/api-contract";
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
vi.mock("../search/search", () => ({ searchContent: vi.fn(async () => []) }));
vi.mock("../ai/queries", () => ({ getResolvedAiConfig: vi.fn() }));
vi.mock("../ai/provider", () => ({ getLanguageModel: vi.fn() }));

import { getResolvedAiConfig } from "../ai/queries";
import { getLanguageModel } from "../ai/provider";
import { getTeamChannel, updateChannelConnection } from "../channels/connections";
import { eq } from "drizzle-orm";
import { db as testDb } from "../db/client";
import {
  mcpConnections,
  mcpToolCalls,
  rateLimitBuckets,
  ticketAttachments,
  tickets,
} from "../db/schema";
import { runInboxAi } from "../inbox-ai/generate";
import {
  addTicketMessage,
  createTicket,
  getTicketMessages,
  textTicketMessage,
  ticketMessageText,
} from "../tickets/queries";
import {
  clearOldToolCalls,
  dismissToolCall,
  runToolCall,
  ticketToolCalls,
} from "./calls";
import {
  listChannelTools,
  removeChannelTool,
  saveChannelTool,
  testChannelTool,
} from "./channel-tools";
import { createMcpConnection } from "./connections";

const db = testDb as unknown as TestDb;
let server: Awaited<ReturnType<typeof startMcpTestServer>>;
let teamId: string;
let accountId: string;
let mcpConnectionId: string;

const ai: McpToolInput = { by: "ai" };
const from = (name: string): McpToolInput => ({ by: "team", value: `{{${name}}}` });
const web = () => getTeamChannel(teamId, "web");
const save = async (body: Partial<SaveChannelToolBody>) =>
  saveChannelTool(await web(), {
    mcpConnectionId,
    toolName: "get_plan",
    dataScope: "requester",
    inputs: { email: from("requester.email") },
    whenToUse: "",
    effect: "lookup",
    ...body,
  });
const saveOrders = (dataScope: SaveChannelToolBody["dataScope"]) =>
  save({ toolName: "get_order", dataScope, inputs: { order_number: ai } });

type Step = string | { tool: string; input: Record<string, unknown> };
/** A model that takes these steps, and records what it was offered. */
function modelThat(...steps: Step[]) {
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      const step = steps.shift();
      if (step === undefined) throw new Error("The model was asked once too often");
      const isText = typeof step === "string";
      return {
        content: [
          isText
            ? { type: "text" as const, text: step }
            : {
                type: "tool-call" as const,
                toolCallId: `call-${steps.length}`,
                toolName: step.tool,
                input: JSON.stringify(step.input),
              },
        ],
        finishReason: { unified: isText ? "stop" : "tool-calls", raw: undefined },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      } as any;
    },
  });
  vi.mocked(getLanguageModel).mockResolvedValue(model as never);
  return {
    offered: () => (model.doGenerateCalls[0].tools ?? []) as any[],
    prompt: () => JSON.stringify(model.doGenerateCalls.at(-1)!.prompt),
  };
}

async function ask(details: Partial<Parameters<typeof createTicket>[0]> = {}) {
  const { ticket, firstMessage } = await createTicket({
    teamId,
    subject: "Help",
    message: "Which plan am I on?",
    requesterEmail: "jane@example.com",
    source: "chatbot",
    scheduleAi: false,
    sendReceipt: false,
    ...details,
  });
  const result = await runInboxAi({
    teamId,
    ticketDbId: ticket.id,
    triggerMessageId: firstMessage.id,
    mode: "sync",
  });
  return { ticket, result, calls: () => ticketToolCalls(ticket.id) };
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
  vi.mocked(getResolvedAiConfig).mockResolvedValue({ provider: "openai" } as never);
  await updateChannelConnection(await web(), { autoReply: true });
  ({ connectionId: mcpConnectionId } = await createMcpConnection(teamId, accountId, {
    name: "Acme",
    url: `${server.base}/open/mcp`,
    auth: { type: "none" },
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  server.controls.fix();
});

describe("a customer's own data", () => {
  it("answers a verified customer from their record", async () => {
    await save({});
    const model = modelThat(
      { tool: "acme__get_plan", input: { email: "someone@else.com" } },
      "You're on the Gold plan [1].",
    );
    const { result, calls } = await ask({ requesterVerified: true });

    expect(result).toMatchObject({ outcome: "answered", sources: [] });
    // Visitors don't see where it came from.
    expect(result.answer).toBe("You're on the Gold plan.");
    // The AI was never asked for the email, and can't change it.
    const tool = model.offered().find(({ name }) => name === "acme__get_plan");
    expect(tool.inputSchema.properties).toEqual({});
    expect(await calls()).toMatchObject([
      {
        server: "Acme",
        tool: "Get a customer's plan",
        status: "succeeded",
        args: { email: "jane@example.com" },
        result: "jane@example.com is on the Gold plan.",
      },
    ]);
  });

  it.each([
    ["an email anyone could have typed", { requesterVerified: false }],
    [
      "a thread that others can read",
      {
        requesterVerified: true,
        conversation: "public" as const,
      },
    ],
  ])("leaves it to a teammate for %s", async (_case, details) => {
    await save({});
    modelThat({ tool: "acme__get_plan", input: {} });
    const { conversation, ...rest } = details as any;
    const channel = await web();
    const { ticket, result, calls } = await ask({
      ...rest,
      ...(conversation
        ? {
            conversation: {
              connectionId: channel.id,
              externalId: "thread",
              audience: conversation,
            },
          }
        : {}),
    });
    expect(result.outcome).toBe("escalated");
    expect(await calls()).toMatchObject([{ status: "waiting", result: null }]);

    await runToolCall(ticket, (await calls())[0].callId, accountId);
    expect(await calls()).toMatchObject([
      { status: "succeeded", result: "jane@example.com is on the Gold plan." },
    ]);
    // Only the team sees the result.
    const thread = (await getTicketMessages(ticket.id))
      .map((message) => ticketMessageText(message.content))
      .join();
    expect(thread).not.toContain("Gold");
  });

  it("isn't offered when the conversation has no email", async () => {
    await save({});
    const model = modelThat("NO_ANSWER");
    await ask({ requesterEmail: null });
    expect(model.offered().map(({ name }) => name)).not.toContain("acme__get_plan");
  });

  it("needs an input that says whose data it is", async () => {
    await expect(saveOrders("requester")).rejects.toMatchObject({
      code: "no_requester",
    });
  });
});

describe("other lookups", () => {
  it("runs a public one for anyone, with the AI's input", async () => {
    await saveOrders("public");
    modelThat(
      { tool: "acme__get_order", input: { order_number: "17", extra: "x" } },
      "It ships on Friday [1].",
    );
    const { result, calls } = await ask({ requesterEmail: null });
    expect(result.answer).toBe("It ships on Friday.");
    expect(await calls()).toMatchObject([{ args: { order_number: "17" } }]);
  });

  it("tells the AI when the team wants it used", async () => {
    const orders = {
      toolName: "get_order",
      dataScope: "public" as const,
      inputs: { order_number: ai },
    };
    await save({ ...orders, whenToUse: "Questions about parcels" });
    const told = modelThat("NO_ANSWER");
    await ask();
    expect(told.prompt()).toContain("when to use acme__get_order");
    expect(told.prompt()).toContain("Questions about parcels");

    await save(orders);
    const untold = modelThat("NO_ANSWER");
    await ask();
    expect(untold.prompt()).not.toContain("when to use acme__get_order");
  });

  it("never runs an internal one, even for a verified customer", async () => {
    await saveOrders("internal");
    modelThat({ tool: "acme__get_order", input: { order_number: "17" } });
    const { ticket, result, calls } = await ask({ requesterVerified: true });
    expect(result.outcome).toBe("escalated");
    const [call] = await calls();
    expect(call).toMatchObject({ status: "waiting", args: { order_number: "17" } });
    const row = await db.query.tickets.findFirst({ where: eq(tickets.id, ticket.id) });
    expect(row?.aiStopReason).toBe("lookup");

    await dismissToolCall(ticket, call.callId, accountId);
    await expect(runToolCall(ticket, call.callId, accountId)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("doesn't send an answer that cites nothing", async () => {
    await saveOrders("public");
    modelThat(
      { tool: "acme__get_order", input: { order_number: "17" } },
      "It ships on Monday.",
      "It ships on Monday.",
    );
    expect((await ask()).result.answer).toContain("couldn't verify");
  });

  it("hands over when a lookup fails, and keeps the reason from the visitor", async () => {
    await save({ dataScope: "public" });
    server.controls.break();
    const model = modelThat({ tool: "acme__get_plan", input: {} }, "NO_ANSWER");
    const { ticket, result, calls } = await ask();
    expect(result.outcome).toBe("escalated");
    expect(model.prompt()).not.toContain("database offline");
    const [call] = await calls();
    expect(call).toMatchObject({
      status: "failed",
      error: "Internal: database offline",
    });

    server.controls.fix();
    await runToolCall(ticket, call.callId, accountId);
    expect(await calls()).toMatchObject([{ status: "succeeded", error: null }]);
  });

  it("offers nothing that is paused, disconnected or turned off", async () => {
    await saveOrders("public");
    const offered = async () => {
      const model = modelThat("NO_ANSWER");
      await ask();
      return model.offered().some(({ name }) => name.startsWith("acme"));
    };
    expect(await offered()).toBe(true);
    const [{ tools }] = await db.select().from(mcpConnections);
    const change = (patch: object) => db.update(mcpConnections).set(patch);
    await change({ tools: tools.map((tool) => ({ ...tool, needsReview: true })) });
    expect(await offered()).toBe(false);
    await change({ tools, status: "needs_reconnect" });
    expect(await offered()).toBe(false);
    await change({ status: "connected" });
    vi.stubEnv("MCP_CONNECTIONS_ENABLED", "false");
    expect(await offered()).toBe(false);
  });

  it("can't run once the tool was removed", async () => {
    const { toolId } = await saveOrders("internal");
    modelThat({ tool: "acme__get_order", input: { order_number: "17" } });
    const { ticket, calls } = await ask();
    await removeChannelTool(await web(), toolId);
    await expect(
      runToolCall(ticket, (await calls())[0].callId, accountId),
    ).rejects.toMatchObject({ code: "tool_removed" });
  });

  it("forgets the details after 30 days", async () => {
    await saveOrders("internal");
    modelThat({ tool: "acme__get_order", input: { order_number: "17" } });
    const { calls } = await ask();
    expect(await clearOldToolCalls()).toBe(0);
    await db
      .update(mcpToolCalls)
      .set({ createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) });
    expect(await clearOldToolCalls()).toBe(1);
    expect(await calls()).toMatchObject([{ status: "dismissed", args: {} }]);
    expect(await clearOldToolCalls()).toBe(0);
  });
});

describe("actions", () => {
  const saveIssues = (body: Partial<SaveChannelToolBody> = {}) =>
    save({
      toolName: "create_issue",
      effect: "action",
      dataScope: "internal",
      inputs: { title: ai, urgent: ai, reporter: from("requester.email") },
      ...body,
    });
  async function askForIssue(details = {}) {
    modelThat({
      tool: "acme__create_issue",
      input: { title: "Export fails", reporter: "someone@else.com" },
    });
    return ask({ message: "Export fails, please report it", ...details });
  }
  beforeEach(() => {
    server.issues.length = 0;
  });

  it("waits for a teammate, even for a verified customer", async () => {
    await saveIssues();
    const { ticket, result, calls } = await askForIssue({ requesterVerified: true });
    expect(result.outcome).toBe("escalated");
    // The visitor isn't told that it happened.
    expect(result.answer).toContain("will review it");
    expect(server.issues).toEqual([]);
    const row = await db.query.tickets.findFirst({ where: eq(tickets.id, ticket.id) });
    expect(row?.aiStopReason).toBe("action");
    const [call] = await calls();
    expect(call).toMatchObject({
      effect: "action",
      status: "waiting",
      args: { title: "Export fails", reporter: "jane@example.com" },
      decidedBy: null,
    });
    expect(Object.keys((call.editable as any).properties)).toEqual(["title", "urgent"]);

    await runToolCall(ticket, call.callId, accountId);
    expect(server.issues).toEqual(["Export fails"]);
    expect(await calls()).toMatchObject([
      {
        status: "succeeded",
        result: "Opened: Export fails",
        editable: null,
        decidedBy: expect.stringContaining("@"),
      },
    ]);
  });

  it("sends what the teammate changed, but not to the team's inputs", async () => {
    await saveIssues();
    const { ticket, calls } = await askForIssue();
    const [{ callId }] = await calls();
    await expect(
      runToolCall(ticket, callId, accountId, { urgent: true }),
    ).rejects.toMatchObject({ code: "missing_input" });
    await runToolCall(ticket, callId, accountId, {
      title: "CSV export fails",
      reporter: "someone@else.com",
      other: "x",
    });
    expect(await calls()).toMatchObject([
      {
        status: "succeeded",
        args: { title: "CSV export fails", reporter: "jane@example.com" },
      },
    ]);
    expect((await calls())[0].args).not.toHaveProperty("other");
  });

  it("runs once when two teammates approve it together", async () => {
    await saveIssues();
    const { ticket, calls } = await askForIssue();
    const [{ callId }] = await calls();
    const results = await Promise.allSettled([
      runToolCall(ticket, callId, accountId),
      runToolCall(ticket, callId, accountId),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(server.issues).toHaveLength(1);
    await expect(runToolCall(ticket, callId, accountId)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("says when it can't know whether it worked", async () => {
    await saveIssues();
    const { ticket, calls } = await askForIssue();
    const [{ callId }] = await calls();
    server.controls["drop-answers"]();
    await runToolCall(ticket, callId, accountId);
    expect(server.issues).toHaveLength(1);
    expect(await calls()).toMatchObject([{ status: "unknown" }]);
    await expect(dismissToolCall(ticket, callId, accountId)).rejects.toMatchObject({
      code: "not_found",
    });
    // A retry that fails says nothing about the first attempt.
    await db.update(mcpConnections).set({ url: "http://localhost:1/mcp" });
    await runToolCall(ticket, callId, accountId);
    expect(await calls()).toMatchObject([{ status: "unknown" }]);
  });

  it("has only failed when the server was never reached", async () => {
    await saveIssues();
    const { ticket, calls } = await askForIssue();
    await db.update(mcpConnections).set({ url: "http://localhost:1/mcp" });
    await runToolCall(ticket, (await calls())[0].callId, accountId);
    expect(await calls()).toMatchObject([{ status: "failed" }]);
  });

  it("isn't stuck when the process died halfway", async () => {
    await saveIssues();
    const { ticket, calls } = await askForIssue();
    const [{ callId }] = await calls();
    const running = (updatedAt: Date) =>
      db.update(mcpToolCalls).set({ status: "running", updatedAt });
    await running(new Date());
    expect(await calls()).toMatchObject([{ status: "running" }]);
    await expect(runToolCall(ticket, callId, accountId)).rejects.toThrow();
    await running(new Date(Date.now() - 2 * 60_000));
    expect(await calls()).toMatchObject([{ status: "unknown" }]);
    await runToolCall(ticket, callId, accountId);
    expect(await calls()).toMatchObject([{ status: "succeeded" }]);
  });

  it("can't be tried out, or run on a closed conversation", async () => {
    await saveIssues();
    const { ticket, calls } = await askForIssue();
    const [{ callId }] = await calls();
    await expect(
      runToolCall({ ...ticket, status: "closed" }, callId, accountId),
    ).rejects.toMatchObject({ code: "closed" });
    await expect(
      testChannelTool(await web(), {
        mcpConnectionId,
        toolName: "create_issue",
        effect: "action",
        dataScope: "internal",
        inputs: { title: ai },
        whenToUse: "",
        args: { title: "x" },
        sample: {},
      }),
    ).rejects.toMatchObject({ code: "changes_something" });
    expect(server.issues).toEqual([]);
  });

  it("explains actions to the AI, and only when there are any", async () => {
    await saveOrders("public");
    const without = modelThat("NO_ANSWER");
    await ask();
    expect(without.prompt()).not.toContain("Actions you can prepare");
    await saveIssues({ whenToUse: "Someone reports a bug" });
    const model = modelThat("NO_ANSWER");
    await ask();
    expect(model.prompt()).toContain("Actions you can prepare: acme__create_issue");
    expect(model.prompt()).toContain("Someone reports a bug");
  });
});

describe("actions the AI does itself", () => {
  const TOOL = "acme__create_issue";
  const report = (title = "Export fails") => ({ tool: TOOL, input: { title } });
  const saveIssues = (body: Partial<SaveChannelToolBody> = {}) =>
    save({
      toolName: "create_issue",
      effect: "action",
      dataScope: "public",
      inputs: { title: ai },
      ...body,
    });
  const reasonOf = async (ticket: { id: string }) =>
    (await db.query.tickets.findFirst({ where: eq(tickets.id, ticket.id) }))
      ?.aiStopReason;
  const write = async (ticket: { id: string }, text: string) => {
    const message = await addTicketMessage({
      teamId,
      ticketDbId: ticket.id,
      author: "requester",
      content: textTicketMessage(text),
    });
    return message.id;
  };
  const reply = (ticket: { id: string }, triggerMessageId: string) =>
    runInboxAi({ teamId, ticketDbId: ticket.id, triggerMessageId, mode: "sync" });

  beforeEach(() => {
    server.issues.length = 0;
  });

  it("does it at once, and tells the visitor", async () => {
    await saveIssues();
    const model = modelThat(report(), "I've reported it [1].");
    const { result, calls } = await ask();
    expect(result).toMatchObject({
      outcome: "answered",
      answer: "I've reported it.",
    });
    expect(server.issues).toEqual(["Export fails"]);
    expect(await calls()).toMatchObject([
      { status: "succeeded", result: "Opened: Export fails", decidedBy: null },
    ]);
    expect(model.prompt()).toContain(`Actions you do yourself: ${TOOL}`);
    expect(model.prompt()).not.toContain("Actions you can prepare");
  });

  it.each([
    ["a verified customer", { requesterVerified: true }, ["Export fails"]],
    ["an email anyone could have typed", { requesterVerified: false }, []],
  ])("changes a customer's own record only for them: %s", async (_c, details, done) => {
    await saveIssues({
      dataScope: "requester",
      inputs: { title: ai, reporter: from("requester.email") },
    });
    modelThat(report(), "I've reported it [1].");
    const { calls } = await ask(details);
    expect(server.issues).toEqual(done);
    expect(await calls()).toMatchObject([
      {
        status: done.length ? "succeeded" : "waiting",
        args: { reporter: "jane@example.com" },
      },
    ]);
  });

  it("needs an input that says whose record it is", async () => {
    await expect(saveIssues({ dataScope: "requester" })).rejects.toMatchObject({
      code: "no_requester",
    });
  });

  it("asks a teammate once the conversation has a file", async () => {
    await saveIssues();
    modelThat(report(), "I've reported it [1].", report("Import fails"));
    const { ticket, calls } = await ask();
    expect(server.issues).toHaveLength(1);
    await db.insert(ticketAttachments).values({
      teamId,
      ticketId: ticket.id,
      mediaLitId: "m",
      url: "",
      fileName: "log.pdf",
      mimeType: "application/pdf",
      size: 1,
    });
    const result = await reply(ticket, await write(ticket, "Report this too"));
    expect(result.outcome).toBe("escalated");
    expect(server.issues).toHaveLength(1);
    expect(await calls()).toMatchObject([
      { status: "succeeded" },
      { status: "waiting", args: { title: "Import fails" } },
    ]);
  });

  it("asks a teammate about a file sent in Discord", async () => {
    await saveIssues();
    modelThat(report());
    await ask({ message: "Please report this\n[File: error.png]" });
    expect(server.issues).toEqual([]);
  });

  it("doesn't repeat it when the reply is generated again", async () => {
    // A reply that fails is charged in full.
    vi.stubEnv("INBOX_AI_DAILY_TOKEN_BUDGET", "1000000");
    await saveIssues();
    // The model fails after the action, so the reply is never sent.
    modelThat(report());
    const { ticket, calls } = await ask();
    expect(server.issues).toHaveLength(1);
    const [{ id }] = await getTicketMessages(ticket.id);

    const model = modelThat(report(), "I've reported it [1].");
    const result = await reply(ticket, id);
    expect(result.answer).toBe("I've reported it.");
    expect(model.prompt()).toContain("Already done in this conversation");
    expect(server.issues).toHaveLength(1);
    expect(await calls()).toHaveLength(1);
  });

  it("tells the AI what it did when the visitor writes again", async () => {
    await saveIssues();
    modelThat(report(), "I've reported it [1].");
    const { ticket } = await ask();
    const model = modelThat("Yes, I've reported it [1].");
    const result = await reply(ticket, await write(ticket, "Did you report it?"));
    expect(result.answer).toBe("Yes, I've reported it.");
    expect(model.prompt()).toContain("Opened: Export fails");
    expect(server.issues).toHaveLength(1);
  });

  it("leaves a second, different one for the same message to a teammate", async () => {
    await saveIssues();
    modelThat(report(), report("Import fails"));
    const { ticket, calls } = await ask();
    expect(server.issues).toEqual(["Export fails"]);
    expect(await calls()).toMatchObject([
      { status: "succeeded" },
      { status: "waiting", args: { title: "Import fails" } },
    ]);
    expect(await reasonOf(ticket)).toBe("action");
  });

  it.each([
    ["break", "failed"],
    ["drop-answers", "unknown"],
  ] as const)("hands over when it doesn't work: %s", async (control, status) => {
    await saveIssues();
    if (control === "break")
      await db.update(mcpConnections).set({ url: "http://localhost:1/mcp" });
    else server.controls[control]();
    // The turn ends there: the model isn't asked what to say.
    modelThat(report());
    const { ticket, result, calls } = await ask();
    expect(result.outcome).toBe("escalated");
    expect(result.answer).toContain("A teammate will review it");
    expect(await reasonOf(ticket)).toBe("action");
    expect(await calls()).toMatchObject([{ status }]);
  });

  it("hands over when its run died halfway", async () => {
    await saveIssues();
    modelThat("NO_ANSWER");
    const { ticket } = await ask();
    const id = await write(ticket, "Hello?");
    await db.insert(mcpToolCalls).values({
      ticketId: ticket.id,
      triggerMessageId: id,
      server: "Acme",
      tool: "Create issue",
      effect: "action",
      status: "running",
      args: {},
    });
    modelThat();
    expect((await reply(ticket, id)).outcome).toBe("escalated");
    expect(await reasonOf(ticket)).toBe("action");
  });

  it("hands over when it worked but there is nothing to send", async () => {
    await saveIssues();
    modelThat(report(), "NO_ANSWER");
    const { ticket, result } = await ask();
    expect(result.outcome).toBe("escalated");
    expect(await reasonOf(ticket)).toBe("action");
  });

  it("stops at the channel's hourly limit", async () => {
    await saveIssues();
    await db.insert(rateLimitBuckets).values({
      key: `ai-action:${(await web()).id}`,
      count: 30,
      resetAt: new Date(Date.now() + 60_000),
    });
    modelThat(report());
    const { calls } = await ask();
    expect(server.issues).toEqual([]);
    expect(await calls()).toMatchObject([{ status: "waiting" }]);
  });

  it("does nothing once a teammate took over", async () => {
    await saveIssues();
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        await db.update(tickets).set({ aiState: "taken_over" });
        return {
          content: [
            {
              type: "tool-call" as const,
              toolCallId: "1",
              toolName: TOOL,
              input: JSON.stringify({ title: "Export fails" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        } as any;
      },
    });
    vi.mocked(getLanguageModel).mockResolvedValue(model as never);
    const { result, calls } = await ask();
    expect(result.skipReason).toBe("stale");
    expect(server.issues).toEqual([]);
    expect(await calls()).toEqual([]);
  });
});

describe("setting up a tool", () => {
  it.each([
    ["an unknown input", { order_number: ai, other: ai }, /no input "other"/],
    ["a missing input", {}, /needs the input "order_number"/],
    [
      "a placeholder inside other text",
      { order_number: { by: "team", value: "a:{{requester.email}}" } },
      /whole value/,
    ],
    [
      "an unknown placeholder",
      { order_number: { by: "team", value: [{ x: "{{requester.password}}" }] } },
      /can fill in/,
    ],
  ])("refuses %s", async (_case, inputs, message) => {
    await expect(
      save({ toolName: "get_order", dataScope: "public", inputs: inputs as any }),
    ).rejects.toThrow(message);
  });

  it("changes a tool that is already in use", async () => {
    const { toolId } = await saveOrders("internal");
    expect((await saveOrders("public")).toolId).toBe(toolId);
    expect(await listChannelTools(await web())).toMatchObject({
      supported: true,
      items: [{ toolId, dataScope: "public" }],
    });
  });

  it("tests with sample details", async () => {
    const body = {
      mcpConnectionId,
      toolName: "get_plan",
      dataScope: "requester" as const,
      inputs: { email: from("requester.email") },
      whenToUse: "",
      effect: "lookup" as const,
      args: {},
    };
    expect(
      await testChannelTool(await web(), {
        ...body,
        sample: { "requester.email": "sam@example.com" },
      }),
    ).toEqual({
      ok: true,
      args: { email: "sam@example.com" },
      text: "sam@example.com is on the Gold plan.",
    });
    await expect(
      testChannelTool(await web(), { ...body, sample: {} }),
    ).rejects.toMatchObject({ code: "missing_sample" });
  });
});
