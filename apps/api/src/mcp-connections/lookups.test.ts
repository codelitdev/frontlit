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
import { mcpConnections, mcpToolCalls, tickets } from "../db/schema";
import { runInboxAi } from "../inbox-ai/generate";
import { createTicket, getTicketMessages, ticketMessageText } from "../tickets/queries";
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
    onlyLooksUp: true,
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
      onlyLooksUp: true as const,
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
