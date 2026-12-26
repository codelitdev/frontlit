import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({
  db: await makeTestDb(),
  sqlTransactionsEnabled: false,
}));

vi.mock("../documentation/publications", () => ({
  documentationEvidenceAllowed: vi.fn(async () => true),
}));
vi.mock("../search/search", () => ({
  searchContent: vi.fn(async () => []),
}));

vi.mock("../ai/queries", () => ({
  getResolvedAiConfig: vi.fn(async () => null),
}));

vi.mock("../mcp-connections/events", async () => {
  const actual = await vi.importActual<typeof import("../mcp-connections/events")>(
    "../mcp-connections/events",
  );
  return { ...actual, raiseTicketEvent: vi.fn(actual.raiseTicketEvent) };
});
vi.mock("../ai/provider", () => ({
  getLanguageModel: vi.fn(async () => null),
}));
vi.mock("./completion", async () => {
  const actual = await vi.importActual<typeof import("./completion")>("./completion");
  return {
    ...actual,
    generateInboxAnswer: vi.fn(),
  };
});

import { createOpenAI } from "@ai-sdk/openai";
import { eq } from "drizzle-orm";
import { db as testDb } from "../db/client";
import { aiUsageDaily, tickets } from "../db/schema";
import {
  addTicketMessage,
  createTicket,
  getTicketMessages,
  textTicketMessage,
} from "../tickets/queries";
import {
  getTeamChannel,
  updateChannelConnection,
  type ChannelPatch,
} from "../channels/connections";
import { raiseTicketEvent } from "../mcp-connections/events";
import { runInboxAi } from "./generate";
import { HANDOFF_COPY } from "../channels/rules";
import { getLanguageModel } from "../ai/provider";
import { getResolvedAiConfig } from "../ai/queries";
import { searchContent } from "../search/search";
import { generateInboxAnswer } from "./completion";

describe("runInboxAi", () => {
  const db = testDb as unknown as TestDb;
  let teamId: string;
  const updateWeb = async (patch: ChannelPatch) =>
    updateChannelConnection(await getTeamChannel(teamId, "web"), patch);

  beforeEach(async () => {
    const seeded = await seedTeam(db);
    teamId = seeded.team.id;
    vi.mocked(getLanguageModel).mockResolvedValue(null);
    vi.mocked(getResolvedAiConfig).mockResolvedValue(null);
    vi.mocked(searchContent).mockResolvedValue([]);
    vi.mocked(generateInboxAnswer).mockReset();
  });

  it("does not write a bot message when AI is not configured", async () => {
    await updateWeb({ autoReply: true });
    const created = await createTicket({
      teamId,
      subject: "Help",
      message: "How do refunds work?",
      requesterEmail: null,
      source: "chatbot",
      scheduleAi: false,
    });
    const result = await runInboxAi({
      teamId,
      ticketDbId: created.ticket.id,
      triggerMessageId: created.firstMessage.id,
      mode: "sync",
    });
    expect(result.outcome).toBe("human_only");
    expect(result.answer).toBeNull();
    const messages = await getTicketMessages(created.ticket.id);
    expect(messages.every((message) => message.author !== "bot")).toBe(true);
  });

  it("escalates when the model reports visitor-handoff intent", async () => {
    vi.mocked(getLanguageModel).mockResolvedValue({} as never);
    vi.mocked(getResolvedAiConfig).mockResolvedValue({
      provider: "openai",
      models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
      region: null,
      endpoint: null,
      apiKey: "sk-test",
    });
    vi.mocked(generateInboxAnswer).mockResolvedValue({
      result: { answer: "", citations: [] },
      usedTokens: 8,
      chunks: [],
      documentationGap: false,
      toolCalls: [],
      grounded: true,
      handoff: { reason: "visitor_request" },
    });
    await updateWeb({ autoReply: true });
    const created = await createTicket({
      teamId,
      subject: "Help",
      message: "Connect me to someone on the team",
      requesterEmail: null,
      source: "chatbot",
      scheduleAi: false,
    });
    const result = await runInboxAi({
      teamId,
      ticketDbId: created.ticket.id,
      triggerMessageId: created.firstMessage.id,
      mode: "sync",
    });
    expect(result.outcome).toBe("escalated");
    expect(result.answer).toBe(HANDOFF_COPY.im);
    expect(generateInboxAnswer).toHaveBeenCalled();
    expect(vi.mocked(generateInboxAnswer).mock.calls[0][0].escalateTopics).toEqual([]);
    const messages = await getTicketMessages(created.ticket.id);
    expect(messages.some((message) => message.author === "bot")).toBe(true);
  });

  it("does not escalate a greeting when retrieval is empty", async () => {
    vi.mocked(getLanguageModel).mockResolvedValue({} as never);
    vi.mocked(getResolvedAiConfig).mockResolvedValue({
      provider: "openai",
      models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
      region: null,
      endpoint: null,
      apiKey: "sk-test",
    });
    vi.mocked(searchContent).mockResolvedValue([]);
    vi.mocked(generateInboxAnswer).mockResolvedValue({
      result: {
        answer: "Hi! How can I help?",
        citations: [],
      },
      usedTokens: 12,
      chunks: [],
      documentationGap: false,
      toolCalls: [],
      grounded: false,
      handoff: null,
    });
    await updateWeb({
      autoReply: true,
      escalateWhenUnsure: true,
    });
    const created = await createTicket({
      teamId,
      subject: "Hi",
      message: "Hi",
      requesterEmail: null,
      source: "chatbot",
      scheduleAi: false,
    });
    const result = await runInboxAi({
      teamId,
      ticketDbId: created.ticket.id,
      triggerMessageId: created.firstMessage.id,
      mode: "sync",
    });
    expect(result.outcome).toBe("answered");
    expect(result.answer).toBe("Hi! How can I help?");
  });

  it("does not escalate an unanswered product question", async () => {
    vi.mocked(getLanguageModel).mockResolvedValue({} as never);
    vi.mocked(getResolvedAiConfig).mockResolvedValue({
      provider: "openai",
      models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
      region: null,
      endpoint: null,
      apiKey: "sk-test",
    });
    vi.mocked(generateInboxAnswer).mockResolvedValue({
      result: {
        answer: "I don't have that in the help center. Want a teammate?",
        citations: [],
      },
      usedTokens: 12,
      chunks: [],
      documentationGap: false,
      toolCalls: [],
      grounded: false,
      handoff: null,
    });
    await updateWeb({ autoReply: true });
    const created = await createTicket({
      teamId,
      subject: "Refunds",
      message: "How do refunds work?",
      requesterEmail: null,
      source: "chatbot",
      scheduleAi: false,
    });
    const result = await runInboxAi({
      teamId,
      ticketDbId: created.ticket.id,
      triggerMessageId: created.firstMessage.id,
      mode: "sync",
    });
    expect(result.outcome).toBe("answered");
    expect(result.answer).toMatch(/teammate/i);
  });

  it("escalates when the model matches a configured topic", async () => {
    vi.mocked(getLanguageModel).mockResolvedValue({} as never);
    vi.mocked(getResolvedAiConfig).mockResolvedValue({
      provider: "openai",
      models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
      region: null,
      endpoint: null,
      apiKey: "sk-test",
    });
    vi.mocked(generateInboxAnswer).mockResolvedValue({
      result: { answer: "", citations: [] },
      usedTokens: 10,
      chunks: [],
      documentationGap: false,
      toolCalls: [],
      grounded: true,
      handoff: { reason: "topic" },
    });
    await updateWeb({
      autoReply: true,
      escalateTopics: ["refund", "cancel"],
    });
    const created = await createTicket({
      teamId,
      subject: "Money back",
      message: "I want my money back",
      requesterEmail: null,
      source: "chatbot",
      scheduleAi: false,
    });
    const result = await runInboxAi({
      teamId,
      ticketDbId: created.ticket.id,
      triggerMessageId: created.firstMessage.id,
      mode: "sync",
    });
    expect(result.outcome).toBe("escalated");
    expect(vi.mocked(generateInboxAnswer).mock.calls[0][0].escalateTopics).toEqual([
      "refund",
      "cancel",
    ]);
  });

  it("persists cited help articles on the bot reply", async () => {
    vi.mocked(getLanguageModel).mockResolvedValue({} as never);
    vi.mocked(getResolvedAiConfig).mockResolvedValue({
      provider: "openai",
      models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
      region: null,
      endpoint: null,
      apiKey: "sk-test",
    });
    vi.mocked(searchContent).mockResolvedValue([
      {
        documentId: "d1",
        slug: "billing",
        title: "Billing",
        heading: null,
        anchor: null,
        content: "Plans start at $10.",
        similarity: 0.9,
        kind: "doc",
      },
      {
        documentId: "d2",
        slug: "refunds",
        title: "Refunds",
        heading: null,
        anchor: "policy",
        content: "Refunds take 5 days.",
        similarity: 0.8,
        kind: "doc",
      },
    ]);
    vi.mocked(generateInboxAnswer).mockResolvedValue({
      result: {
        answer: "Refunds take 5 days [2].",
        citations: [2],
      },
      usedTokens: 40,
      documentationGap: false,
      toolCalls: [],
      grounded: true,
      handoff: null,
      chunks: [
        {
          documentId: "d1",
          slug: "billing",
          title: "Billing",
          heading: null,
          anchor: null,
          content: "Plans start at $10.",
          similarity: 0.9,
          kind: "doc",
        },
        {
          documentId: "d2",
          slug: "refunds",
          title: "Refunds",
          heading: null,
          anchor: "policy",
          content: "Refunds take 5 days.",
          similarity: 0.8,
          kind: "doc",
        },
      ],
    });
    await updateWeb({ autoReply: true });
    const created = await createTicket({
      teamId,
      subject: "Help",
      message: "How do refunds work?",
      requesterEmail: null,
      source: "chatbot",
      scheduleAi: false,
    });
    const result = await runInboxAi({
      teamId,
      ticketDbId: created.ticket.id,
      triggerMessageId: created.firstMessage.id,
      mode: "sync",
    });
    expect(result.outcome).toBe("answered");
    expect(result.sources).toEqual([
      {
        documentId: "d2",
        slug: "refunds",
        title: "Refunds",
        anchor: "policy",
        kind: "doc",
      },
    ]);
    const bot = (await getTicketMessages(created.ticket.id)).find(
      (message) => message.author === "bot",
    );
    expect(bot?.sources).toEqual(result.sources);
  });

  it("hands off instead of answering past the reply limit", async () => {
    vi.mocked(getLanguageModel).mockResolvedValue({} as never);
    vi.mocked(getResolvedAiConfig).mockResolvedValue({
      provider: "openai",
      models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
      region: null,
      endpoint: null,
      apiKey: "sk-test",
    });
    vi.mocked(generateInboxAnswer).mockResolvedValue({
      result: { answer: "Hello!", citations: [] },
      usedTokens: 8,
      chunks: [],
      documentationGap: false,
      toolCalls: [],
      grounded: true,
      handoff: null,
    });
    await updateWeb({ autoReply: true, escalateAfterBotTurns: 1 });
    const created = await createTicket({
      teamId,
      subject: "Hi",
      message: "Hi",
      requesterEmail: null,
      source: "chatbot",
    });
    vi.mocked(raiseTicketEvent).mockClear();
    const run = (triggerMessageId: string) =>
      runInboxAi({
        teamId,
        ticketDbId: created.ticket.id,
        triggerMessageId,
        mode: "sync",
      });
    expect((await run(created.firstMessage.id)).outcome).toBe("answered");
    const second = await addTicketMessage({
      teamId,
      ticketDbId: created.ticket.id,
      author: "requester",
      content: textTicketMessage("And another thing"),
    });
    expect(await run(second.id)).toMatchObject({
      outcome: "escalated",
      answer: HANDOFF_COPY.im,
    });
    expect(generateInboxAnswer).toHaveBeenCalledTimes(1);
    const ticket = await db.query.tickets.findFirst({
      where: eq(tickets.id, created.ticket.id),
    });
    expect(ticket?.aiStopReason).toBe("turn_cap");
    expect(raiseTicketEvent).toHaveBeenCalledTimes(1);
    expect(raiseTicketEvent).toHaveBeenCalledWith(
      "ticket.escalated",
      expect.objectContaining({ id: ticket!.id, aiStopReason: "turn_cap" }),
      expect.anything(),
    );
  });

  it("uses the ticket's own channel for settings, style, content and copy", async () => {
    vi.mocked(getLanguageModel).mockResolvedValue({} as never);
    vi.mocked(getResolvedAiConfig).mockResolvedValue({
      provider: "openai",
      models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
      region: null,
      endpoint: null,
      apiKey: "sk-test",
    });
    vi.mocked(generateInboxAnswer).mockResolvedValue({
      result: { answer: "", citations: [] },
      usedTokens: 8,
      chunks: [],
      documentationGap: false,
      toolCalls: [],
      grounded: true,
      handoff: { reason: "topic" },
    });
    const contentScope = { docSectionIds: [], unsectionedDocs: true, kinds: [] };
    await updateChannelConnection(await getTeamChannel(teamId, "email"), {
      autoReply: true,
      contentScope,
    });
    const run = async (source: "chatbot" | "form") => {
      const created = await createTicket({
        teamId,
        subject: "Help",
        message: "Refund me",
        requesterEmail: "jane@example.com",
        source,
      });
      const result = await runInboxAi({
        teamId,
        ticketDbId: created.ticket.id,
        triggerMessageId: created.firstMessage.id,
        mode: "job",
      });
      return { created, result };
    };

    const web = await run("chatbot");
    expect(web.created.ticket.channel).toBe("web");
    expect(web.result.skipReason).toBe("auto_reply_off");
    expect(generateInboxAnswer).not.toHaveBeenCalled();

    const email = await run("form");
    expect(email.created.ticket.channel).toBe("email");
    expect(vi.mocked(generateInboxAnswer).mock.calls[0][0]).toMatchObject({
      style: "email",
      contentScope,
    });
    expect(email.result.answer).toBe(HANDOFF_COPY.email);
  });

  describe("with an app error in the ticket context", () => {
    const configureAi = () => {
      vi.mocked(getLanguageModel).mockResolvedValue({} as never);
      vi.mocked(getResolvedAiConfig).mockResolvedValue({
        provider: "openai",
        models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
        region: null,
        endpoint: null,
        apiKey: "sk-test",
      });
    };
    const uploadFailure = async () => {
      await updateWeb({ autoReply: true });
      return createTicket({
        teamId,
        subject: "My image upload failed",
        message: "My image upload failed",
        requesterEmail: "jane@example.com",
        source: "chatbot",
        scheduleAi: false,
        context: { page: "/dashboard/media", error: "Image upload failed: 413" },
      });
    };

    it("hands off when the docs don't explain the error", async () => {
      configureAi();
      vi.mocked(generateInboxAnswer).mockResolvedValue({
        result: { answer: "Try clearing your browser cache.", citations: [] },
        usedTokens: 10,
        chunks: [],
        documentationGap: true,
        toolCalls: [],
        grounded: false,
        handoff: null,
      });
      const created = await uploadFailure();
      const result = await runInboxAi({
        teamId,
        ticketDbId: created.ticket.id,
        triggerMessageId: created.firstMessage.id,
        mode: "sync",
      });

      expect(vi.mocked(generateInboxAnswer).mock.calls[0][0].context).toEqual({
        page: "/dashboard/media",
        error: "Image upload failed: 413",
      });
      expect(result.outcome).toBe("escalated");
      expect(result.answer).toBe(HANDOFF_COPY.im);
      const ticket = await db.query.tickets.findFirst({
        where: eq(tickets.id, created.ticket.id),
      });
      expect(ticket?.aiState).toBe("escalated");
      expect(ticket?.aiStopReason).toBe("app_error");
      const texts = (await getTicketMessages(created.ticket.id)).map((m) =>
        JSON.stringify(m.content),
      );
      expect(texts.some((text) => text.includes("clearing your browser cache"))).toBe(
        false,
      );
    });

    it("answers when the docs explain the error", async () => {
      configureAi();
      vi.mocked(generateInboxAnswer).mockResolvedValue({
        result: { answer: "Images can be at most 5 MB [1].", citations: [1] },
        usedTokens: 10,
        documentationGap: false,
        toolCalls: [],
        grounded: true,
        handoff: null,
        chunks: [
          {
            documentId: "d1",
            slug: "media-limits",
            title: "Media limits",
            heading: null,
            anchor: null,
            content: "Images can be at most 5 MB.",
            similarity: 0.9,
            kind: "doc",
          },
        ],
      });
      const created = await uploadFailure();
      const result = await runInboxAi({
        teamId,
        ticketDbId: created.ticket.id,
        triggerMessageId: created.firstMessage.id,
        mode: "sync",
      });
      expect(result.outcome).toBe("answered");
      expect(result.answer).toBe("Images can be at most 5 MB [1].");
    });
  });

  describe("budget after a failed provider call", () => {
    const status = (code: number, message: string) => async () =>
      Response.json({ error: { message } }, { status: code });
    const searchStep = async () =>
      Response.json({
        id: "resp_1",
        created_at: 0,
        model: "gpt-4o-mini",
        output: [
          {
            type: "function_call",
            id: "fc_1",
            call_id: "call_1",
            name: "search_docs",
            arguments: JSON.stringify({ query: "refunds" }),
          },
        ],
        usage: { input_tokens: 100, output_tokens: 10 },
      });
    const timeout = async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    };

    /** Runs the real completion against these provider responses, in order. */
    async function usageAfter(...responses: (() => Promise<Response>)[]) {
      const actual =
        await vi.importActual<typeof import("./completion")>("./completion");
      vi.mocked(generateInboxAnswer).mockImplementation(actual.generateInboxAnswer);
      vi.mocked(getResolvedAiConfig).mockResolvedValue({
        provider: "openai",
        models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
        region: null,
        endpoint: null,
        apiKey: "sk-test",
      });
      const fetch = (async () =>
        responses.shift()!()) as unknown as typeof globalThis.fetch;
      const model = createOpenAI({ apiKey: "sk-test", fetch })("gpt-4o-mini");
      vi.mocked(getLanguageModel).mockResolvedValue(model);
      await updateWeb({ autoReply: true });
      const created = await createTicket({
        teamId,
        subject: "Help",
        message: "How do refunds work?",
        requesterEmail: null,
        source: "chatbot",
        scheduleAi: false,
      });
      const result = await runInboxAi({
        teamId,
        ticketDbId: created.ticket.id,
        triggerMessageId: created.firstMessage.id,
        mode: "sync",
      });
      expect(responses).toEqual([]);
      const usage = await db.query.aiUsageDaily.findFirst({
        where: eq(aiUsageDaily.teamId, teamId),
      });
      expect(usage?.reservedTokens).toBe(0);
      return { skipReason: result.skipReason, used: usage?.usedTokens };
    }

    it.each([401, 403])("charges nothing when the first call gets %i", async (code) => {
      expect(await usageAfter(status(code, "Incorrect key"))).toEqual({
        skipReason: "provider_auth",
        used: 0,
      });
    });

    it("charges a 401 that follows a completed step", async () => {
      const { skipReason, used } = await usageAfter(
        searchStep,
        status(401, "Incorrect key"),
      );
      expect(skipReason).toBe("provider_auth");
      expect(used).toBeGreaterThan(31_000);
    });

    it("charges a timeout", async () => {
      expect((await usageAfter(timeout)).used).toBeGreaterThan(31_000);
    });

    it("charges an error that only mentions 401", async () => {
      const { skipReason, used } = await usageAfter(
        status(400, "Invalid value at position 401"),
      );
      expect(skipReason).toBe("provider_auth");
      expect(used).toBeGreaterThan(31_000);
    });

    it("charges nothing when no model is configured by the time it runs", async () => {
      vi.mocked(generateInboxAnswer).mockReset();
      const actual =
        await vi.importActual<typeof import("./completion")>("./completion");
      vi.mocked(getResolvedAiConfig).mockResolvedValue({
        provider: "openai",
        models: { chatbot: "gpt-4o-mini", grammar: null, builder: null },
        region: null,
        endpoint: null,
        apiKey: "sk-test",
      });
      vi.mocked(getLanguageModel).mockResolvedValue({} as never);
      vi.mocked(generateInboxAnswer).mockImplementation(async (input) => {
        vi.mocked(getLanguageModel).mockResolvedValue(null);
        return actual.generateInboxAnswer(input);
      });
      await updateWeb({ autoReply: true });
      const created = await createTicket({
        teamId,
        subject: "Help",
        message: "How do refunds work?",
        requesterEmail: null,
        source: "chatbot",
        scheduleAi: false,
      });
      await runInboxAi({
        teamId,
        ticketDbId: created.ticket.id,
        triggerMessageId: created.firstMessage.id,
        mode: "sync",
      });
      const usage = await db.query.aiUsageDaily.findFirst({
        where: eq(aiUsageDaily.teamId, teamId),
      });
      expect(usage).toMatchObject({ reservedTokens: 0, usedTokens: 0 });
    });
  });
});
