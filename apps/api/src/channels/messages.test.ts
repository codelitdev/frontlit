import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, truncateAll, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));
vi.mock("../documentation/publications", async (original) => ({
  ...(await original<object>()),
  documentationEvidenceAllowed: vi.fn(async () => true),
}));
vi.mock("../ai/queries", () => ({ getResolvedAiConfig: vi.fn(async () => ({})) }));
vi.mock("../ai/provider", () => ({ getLanguageModel: vi.fn(async () => ({})) }));
vi.mock("../push/send", () => ({ enqueueNeedsReplyPush: vi.fn() }));
vi.mock("../inbox-ai/completion", async (original) => ({
  ...(await original<object>()),
  generateInboxAnswer: vi.fn(),
}));

import { asc, eq } from "drizzle-orm";
import { db as testDb } from "../db/client";
import {
  channelConnections,
  channelOutbox,
  inboxAiRuns,
  ticketMessages,
  tickets,
} from "../db/schema";
import { InboxAiProviderError, generateInboxAnswer } from "../inbox-ai/completion";
import {
  claimNextAiJob,
  processOneAiJob,
  processOneChannelMessage,
} from "../inbox-ai/worker";
import { enqueueNeedsReplyPush } from "../push/send";
import { toPublicTicket, toPublicTickets } from "../tickets/public";
import {
  TicketReopenError,
  addTicketMessage,
  textTicketMessage,
  ticketMessageText,
  updateTicket,
} from "../tickets/queries";
import { ChannelSendError, channelAdapters } from "./adapter";
import { ingestChannelMessage, type IncomingMessage } from "./ingest";
import { ACKNOWLEDGEMENT_COPY, HANDOFF_COPY } from "./rules";

const db = testDb as unknown as TestDb;
const send = vi.fn();
const showTyping = vi.fn();
let teamId: string;
let connectionId: string;
let counter = 0;

const ASKER = { id: "u-asker", name: "Ana", isStaff: false };
const OTHER = { id: "u-other", name: "Ben", isStaff: false };
const STAFF = { id: "u-staff", name: "Sam", isStaff: true };

function say(text: string, input: Partial<IncomingMessage> = {}) {
  return ingestChannelMessage({
    connectionId,
    conversationId: "thread-1",
    channelId: "help",
    externalMessageId: `in-${++counter}`,
    author: ASKER,
    text,
    mentionsBot: false,
    startsConversation: false,
    audience: "public",
    url: "https://chat.example/thread-1",
    ...input,
  });
}

const allTickets = () => db.query.tickets.findMany({ orderBy: asc(tickets.createdAt) });
const allRuns = () =>
  db.query.inboxAiRuns.findMany({ orderBy: asc(inboxAiRuns.createdAt) });
const outbox = () =>
  db.query.channelOutbox.findMany({ orderBy: asc(channelOutbox.sequence) });
const thread = async () =>
  (
    await db.query.ticketMessages.findMany({ orderBy: asc(ticketMessages.createdAt) })
  ).map((row) => [row.author, ticketMessageText(row.content)]);

/** Lets delayed work run now. */
async function makeDue() {
  const past = new Date(Date.now() - 1000);
  await db.update(inboxAiRuns).set({ runAfter: past });
  await db.update(channelOutbox).set({ nextAttemptAt: past });
}

async function runAi() {
  await makeDue();
  while (await processOneAiJob());
}

async function deliver() {
  await makeDue();
  while (await processOneChannelMessage());
}

function answer(text: string) {
  return {
    result: { answer: text, citations: [] },
    usedTokens: 1,
    chunks: [],
    handoff: null,
    grounded: true,
    documentationGap: false,
    toolCalls: [],
  };
}

beforeEach(async () => {
  await truncateAll(db);
  await db.execute("delete from rate_limit_buckets");
  vi.mocked(enqueueNeedsReplyPush).mockClear();
  vi.mocked(generateInboxAnswer).mockReset().mockResolvedValue(answer("Like this."));
  send
    .mockReset()
    .mockImplementation(async () => ({ externalMessageId: `out-${++counter}` }));
  showTyping.mockReset().mockResolvedValue(undefined);
  channelAdapters.discord = {
    maxLength: 2000,
    send,
    showTyping,
    options: vi.fn(),
    leave: vi.fn(),
  };
  teamId = (await seedTeam(db)).team.id;
  const [connection] = await db
    .insert(channelConnections)
    .values({
      teamId,
      channel: "discord",
      externalId: "server-1",
      autoReply: true,
      config: { channels: [{ id: "help", name: "help" }] },
    })
    .returning();
  connectionId = connection.id;
});

afterEach(() => {
  delete channelAdapters.discord;
});

const connectionPatch = (patch: Partial<typeof channelConnections.$inferInsert>) =>
  db
    .update(channelConnections)
    .set(patch)
    .where(eq(channelConnections.id, connectionId));

describe("incoming messages", () => {
  it("starts a conversation on a mention or a new post, not on other talk", async () => {
    expect(await say("just chatting")).toBe("ignored");
    expect(await say("How do refunds work?\nThanks", { mentionsBot: true })).toBe(
      "saved",
    );
    const [ticket] = await allTickets();
    expect(ticket).toMatchObject({
      subject: "How do refunds work?",
      source: "discord",
      channel: "discord",
      requesterName: "Ana",
      requesterEmail: null,
      audience: "public",
      externalUrl: "https://chat.example/thread-1",
    });
    expect(await say("Post", { conversationId: "t2", startsConversation: true })).toBe(
      "saved",
    );
  });

  it("ignores paused connections and channels that aren't selected", async () => {
    expect(await say("Hi", { mentionsBot: true, channelId: "random" })).toBe("ignored");
    await connectionPatch({ status: "paused" });
    expect(await say("Hi", { mentionsBot: true })).toBe("ignored");
    expect(await allTickets()).toHaveLength(0);
  });

  it("saves an event delivered twice once, even at the same time", async () => {
    const event = { externalMessageId: "same", mentionsBot: true };
    const results = await Promise.all([say("Hi", event), say("Hi", event)]);
    expect(results.sort()).toEqual(["duplicate", "saved"]);
    expect(await say("Hi", event)).toBe("duplicate");
    expect(await thread()).toHaveLength(1);
    expect(await allRuns()).toHaveLength(1);
  });

  it("includes a quoted message with the question", async () => {
    await say("can you answer this?", {
      mentionsBot: true,
      quoted: { externalMessageId: "q", text: "How do I export?\nAs CSV" },
    });
    expect(await thread()).toEqual([
      ["requester", "> How do I export?\n> As CSV\n\ncan you answer this?"],
    ]);
  });

  it("starts a new ticket after the old one is closed, and won't reopen it", async () => {
    await say("First", { mentionsBot: true });
    const [first] = await allTickets();
    await updateTicket(teamId, first.ticketId, { status: "closed" });
    expect(await say("unrelated", { author: OTHER })).toBe("ignored");
    expect(await say("Second")).toBe("saved");
    expect(await allTickets()).toHaveLength(2);
    await expect(
      updateTicket(teamId, first.ticketId, { status: "open" }),
    ).rejects.toThrow(TicketReopenError);
  });
});

describe("AI replies", () => {
  it("waits, then answers quick messages once with all of them", async () => {
    await say("How do I", { mentionsBot: true });
    await say("export my data?");
    await say("As CSV");
    expect(await claimNextAiJob()).toBeNull();
    await runAi();
    expect(generateInboxAnswer).toHaveBeenCalledTimes(1);
    expect(vi.mocked(generateInboxAnswer).mock.calls[0][0]).toMatchObject({
      question: "Ana: As CSV",
      history: [
        { role: "user", content: "Ana: How do I" },
        { role: "user", content: "Ana: export my data?" },
      ],
      audience: "public",
      style: "im",
    });
    await deliver();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      conversationId: "thread-1",
      text: "Like this.",
    });
  });

  it("answers the asker while others talk, and others only on a mention", async () => {
    await say("How do refunds work?", { mentionsBot: true });
    await say("I had that too", { author: OTHER });
    await runAi();
    expect(generateInboxAnswer).toHaveBeenCalledTimes(1);
    expect((await thread()).at(-1)).toEqual(["bot", "Like this."]);
    await say("same here", { author: OTHER });
    await runAi();
    expect(generateInboxAnswer).toHaveBeenCalledTimes(1);
    await say("and for me?", { author: OTHER, mentionsBot: true });
    await runAi();
    expect(generateInboxAnswer).toHaveBeenCalledTimes(2);
  });

  it("says once that a teammate will reply when auto-reply is off", async () => {
    await connectionPatch({ autoReply: false });
    await say("Hello?", { mentionsBot: true });
    await runAi();
    await say("Anyone?");
    await runAi();
    expect(
      (await thread()).filter(([, text]) => text === ACKNOWLEDGEMENT_COPY),
    ).toHaveLength(1);
    expect(enqueueNeedsReplyPush).toHaveBeenCalledTimes(2);
    await deliver();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("leaves a question with the team until AI answers a newer one", async () => {
    const unanswered = async () =>
      (await toPublicTicket((await allTickets())[0])).aiUnanswered;
    await connectionPatch({ autoReply: false });
    await say("Hello?", { mentionsBot: true });
    expect(await unanswered()).toBe(false);
    await runAi();
    expect(await unanswered()).toBe(true);
    await connectionPatch({ autoReply: true });
    expect(await unanswered()).toBe(true);
    await say("Anyone?");
    await runAi();
    expect((await thread()).at(-1)).toEqual(["bot", "Like this."]);
    expect(await unanswered()).toBe(false);
  });

  it("marks only the unanswered tickets in a mixed list", async () => {
    await connectionPatch({ autoReply: false });
    for (const conversationId of ["skipped", "answered later"])
      await say("Hello?", { conversationId, mentionsBot: true });
    await runAi();
    await connectionPatch({ autoReply: true });
    await say("Anyone?", { conversationId: "answered later" });
    await say("Hi", { conversationId: "answered", mentionsBot: true });
    await runAi();
    vi.mocked(generateInboxAnswer).mockRejectedValue(
      new InboxAiProviderError("timeout", "timeout"),
    );
    await say("Hi", { conversationId: "failed", mentionsBot: true });
    for (let index = 0; index < 5; index++) await runAi();

    const rows = await allTickets();
    const listed = await toPublicTickets(rows);
    expect(
      Object.fromEntries(
        rows.map((row, index) => [
          row.externalConversationId,
          listed[index].aiUnanswered,
        ]),
      ),
    ).toEqual({
      skipped: true,
      "answered later": false,
      answered: false,
      failed: true,
    });
    expect((await allRuns()).map(({ status }) => status).sort()).toEqual([
      "failed",
      "skipped",
      "skipped",
      "succeeded",
      "succeeded",
    ]);
  });

  it("stops at 10 replies per person, but keeps the messages", async () => {
    for (let index = 0; index < 11; index++) {
      await say(`Question ${index}`, {
        conversationId: `t${index}`,
        mentionsBot: true,
      });
      await runAi();
    }
    expect(generateInboxAnswer).toHaveBeenCalledTimes(10);
    expect(await allTickets()).toHaveLength(11);
    expect((await allRuns()).at(-1)?.skipReason).toBe("rate_limited");
  });

  it("retries a failed run twice, then hands it to a person", async () => {
    vi.mocked(generateInboxAnswer).mockRejectedValue(
      new InboxAiProviderError("timeout", "timeout"),
    );
    await say("Hi", { mentionsBot: true });
    await makeDue();
    await processOneAiJob();
    expect(await processOneAiJob()).toBe(false);
    expect(enqueueNeedsReplyPush).not.toHaveBeenCalled();
    expect((await toPublicTicket((await allTickets())[0])).aiUnanswered).toBe(false);
    for (let index = 0; index < 5; index++) await runAi();
    expect(generateInboxAnswer).toHaveBeenCalledTimes(3);
    expect(enqueueNeedsReplyPush).toHaveBeenCalledTimes(1);
    expect((await thread()).at(-1)).toEqual(["system", ACKNOWLEDGEMENT_COPY]);
    expect((await toPublicTicket((await allTickets())[0])).aiUnanswered).toBe(true);
  });

  it.each([
    ["failed", 6, true],
    ["failed", 8, false],
    ["queued", 8, true],
    ["generating", 8, true],
  ] as const)("claims a %s run due %i days ago: %s", async (status, days, claimed) => {
    await say("Hi", { mentionsBot: true });
    const due = new Date(Date.now() - days * 24 * 60 * 60_000);
    await db.update(inboxAiRuns).set({
      status,
      attempts: status === "queued" ? 0 : 1,
      runAfter: due,
      leaseExpiresAt: status === "generating" ? due : null,
    });
    const [run] = await allRuns();
    expect((await claimNextAiJob())?.id).toBe(claimed ? run.id : undefined);
  });

  it("runs one job per ticket at a time", async () => {
    await say("One", { mentionsBot: true });
    await say("Two");
    await say("Elsewhere", { conversationId: "t2", mentionsBot: true });
    await makeDue();
    const claims = [await claimNextAiJob(), await claimNextAiJob()];
    expect(new Set(claims.map((job) => job?.ticketId)).size).toBe(2);
    expect(await claimNextAiJob()).toBeNull();
  });
});

describe("teammates", () => {
  it("lets one replying in the thread take over, without echoing it", async () => {
    await say("Help", { mentionsBot: true });
    await say("I'll look", { author: STAFF });
    await runAi();
    expect(generateInboxAnswer).not.toHaveBeenCalled();
    expect(await thread()).toEqual([
      ["requester", "Help"],
      ["agent", "I'll look"],
    ]);
    expect((await allTickets())[0].aiState).toBe("taken_over");
    expect(await outbox()).toHaveLength(0);
  });

  it("answers one who asks", async () => {
    await say("Testing the bot", { author: STAFF, mentionsBot: true });
    await say("More detail", { author: STAFF });
    await runAi();
    expect(generateInboxAnswer).toHaveBeenCalledTimes(1);
  });

  it("posts an inbox reply to the thread once, after who joined", async () => {
    await say("Help", { mentionsBot: true });
    const [ticket] = await allTickets();
    await addTicketMessage({
      teamId,
      ticketDbId: ticket.id,
      author: "agent",
      content: textTicketMessage("On it"),
    });
    await deliver();
    await deliver();
    expect(send.mock.calls.map(([input]) => input.text)).toEqual([
      "A teammate has joined",
      "On it",
    ]);
  });
});

describe("sending", () => {
  async function reply(...texts: string[]) {
    await say("Help", { mentionsBot: true });
    const [ticket] = await allTickets();
    for (const text of texts)
      await addTicketMessage({
        teamId,
        ticketDbId: ticket.id,
        author: "bot",
        content: textTicketMessage(text),
      });
  }

  it("holds later messages back until an earlier one is sent", async () => {
    await reply("one", "two");
    send.mockRejectedValueOnce(new ChannelSendError("slow down", "retry", 30_000));
    await processOneChannelMessage();
    expect(await processOneChannelMessage()).toBe(false);
    const [first] = await outbox();
    expect(first.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 25_000);
    await deliver();
    expect(send.mock.calls.map(([input]) => input.text)).toEqual(["one", "one", "two"]);
    expect(send.mock.calls[0][0].nonce).toBe(send.mock.calls[1][0].nonce);
  });

  it("doesn't repeat the parts of a long message it already sent", async () => {
    channelAdapters.discord!.maxLength = 100;
    await reply(`${"a".repeat(80)} ${"b".repeat(80)}`);
    send
      .mockResolvedValueOnce({ externalMessageId: "part-1" })
      .mockRejectedValueOnce(new Error("network"));
    await deliver();
    await deliver();
    expect(send.mock.calls.map(([input]) => input.text[0])).toEqual(["a", "b", "b"]);
    expect((await outbox())[0].status).toBe("sent");
  });

  it("gives up after 8 attempts, and sends the next one", async () => {
    await reply("one", "two");
    send.mockImplementation(async ({ text }) => {
      if (text === "one") throw new Error("down");
      return { externalMessageId: "ok" };
    });
    for (let index = 0; index < 10; index++) await deliver();
    expect((await outbox()).map((row) => [row.status, row.attempts])).toEqual([
      ["failed", 8],
      ["sent", 1],
    ]);
  });

  it("marks the connection when the bot was removed, and fails the rest", async () => {
    await reply("one", "two");
    send.mockRejectedValue(new ChannelSendError("Missing Access", "access_lost"));
    await deliver();
    expect(send).toHaveBeenCalledTimes(1);
    expect((await outbox()).map((row) => row.status)).toEqual(["failed", "failed"]);
    const connection = await db.query.channelConnections.findFirst({
      where: eq(channelConnections.id, connectionId),
    });
    expect(connection?.status).toBe("error");
  });

  it("keeps messages while the connection is paused", async () => {
    await reply("one");
    await connectionPatch({ status: "paused" });
    await deliver();
    expect(send).not.toHaveBeenCalled();
    await connectionPatch({ status: "active" });
    await deliver();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("posts the handoff line", async () => {
    vi.mocked(generateInboxAnswer).mockResolvedValue({
      ...answer(""),
      handoff: { reason: "visitor_request" },
    });
    await say("Get me a human", { mentionsBot: true });
    await runAi();
    await deliver();
    expect(send.mock.calls.map(([input]) => input.text)).toEqual([HANDOFF_COPY.im]);
  });
});

describe("typing", () => {
  it("shows from the question until the AI has its answer", async () => {
    await say("How do refunds work?", { mentionsBot: true });
    expect(showTyping).toHaveBeenCalledExactlyOnceWith({
      channelId: "help",
      conversationId: "thread-1",
      subject: "How do refunds work?",
    });

    await makeDue();
    let finish = (_: ReturnType<typeof answer>) => {};
    vi.mocked(generateInboxAnswer).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const run = processOneAiJob();
      await vi.waitFor(() => expect(generateInboxAnswer).toHaveBeenCalled());
      expect(showTyping).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(8_000);
      expect(showTyping).toHaveBeenCalledTimes(3);
      finish(answer("Like this."));
      await run;
      vi.advanceTimersByTime(60_000);
      expect(showTyping).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows for a follow-up, until a teammate has the thread", async () => {
    await say("How do refunds work?", { mentionsBot: true });
    await say("And for yearly plans?");
    expect(showTyping).toHaveBeenCalledTimes(2);
    await say("Unrelated chat", { author: OTHER });
    await say("I'll take this one", { author: STAFF });
    await say("Thanks!");
    expect(showTyping).toHaveBeenCalledTimes(2);
  });

  it("doesn't show when AI replies are off", async () => {
    await db.update(channelConnections).set({ autoReply: false });
    await say("How do refunds work?", { mentionsBot: true });
    await runAi();
    expect(showTyping).not.toHaveBeenCalled();
  });

  it("never gets in the way of the answer", async () => {
    showTyping.mockRejectedValue(new Error("Discord is down"));
    await say("How do refunds work?", { mentionsBot: true });
    await runAi();
    await deliver();
    expect(send).toHaveBeenCalledOnce();
  });
});
