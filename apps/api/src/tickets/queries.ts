import {
  and,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  notInArray,
  or,
} from "drizzle-orm";
import { db } from "../db/client";
import { authUser } from "../db/auth-schema";
import {
  accounts,
  teams,
  ticketMessages,
  tickets,
  type TicketSource,
  type TicketStatus,
  type TextEditorContentRow,
  type TicketMessageSource,
  type RequesterAccount,
} from "../db/schema";
import { generateTicketToken, hashTicketToken } from "./token";
import { enqueueOutboxJob } from "../email/outbox";
import { publishInboxUpdate, publishNeedsReply } from "./live";
import { withDbTransaction } from "../db/transaction";
import { raiseTicketCreated, raiseTicketEvent } from "../mcp-connections/events";
import { ticketMessageText } from "./message-text";
import {
  mintAccessGrant,
  seedLegacyGrant,
  verifyTicketAccessToken,
} from "../inbox-ai/grants";
import { enqueueInboxAiRun } from "../inbox-ai/schedule";
import { enqueueTicketMail, scheduleReplyEmail } from "../inbox-ai/mail";
import { enqueueNeedsReplyPush } from "../push/send";
import { CHANNEL_RULES, channelForSource, handoffCopy } from "../channels/rules";
import { enqueueChannelMessage } from "../channels/outbox";
import { parseDocsMarkdown } from "@frontlit/text-editor/docs";

function ticketContactSourcePath(source: TicketSource): string {
  if (source === "chatbot") return "/chat";
  if (source === "api") return "/api";
  if (source === "email") return "/email";
  return "/help";
}

export const textTicketMessage = (text: string): TextEditorContentRow => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

/** An AI answer, written in Markdown, as rich text. Falls back to plain text
 * when the parser refuses it (raw HTML, stray component tags). */
export function markdownTicketMessage(markdown: string): TextEditorContentRow {
  try {
    const { content } = parseDocsMarkdown(markdown, { frontmatter: false });
    if (Array.isArray(content.content) && content.content.length > 0)
      return content as TextEditorContentRow;
  } catch {
    // Not valid Markdown for our parser: keep the answer as written.
  }
  return textTicketMessage(markdown);
}

/** A message that came from a chat app. */
export type ExternalMessage = {
  messageId: string;
  authorId: string;
  authorName: string;
};

function externalColumns(external?: ExternalMessage) {
  return external
    ? {
        externalMessageId: external.messageId,
        externalAuthorId: external.authorId,
        externalAuthorName: external.authorName,
      }
    : {};
}

export async function createTicket(input: {
  teamId: string;
  subject: string;
  message: string;
  requesterEmail: string | null;
  requesterName?: string;
  source: TicketSource;
  scheduleAi?: boolean;
  /** From an in-app support session (docs/embedded-support.md §6.4). */
  requesterExternalId?: string | null;
  requesterAccount?: RequesterAccount | null;
  requesterVerified?: boolean;
  context?: Record<string, unknown> | null;
  /** Email the requester a receipt with the magic link. Default true;
   * in-app chats skip it, since the user is in the chat. */
  sendReceipt?: boolean;
  /** The chat app thread it belongs to (docs/support-channels.md §7). */
  conversation?: {
    connectionId: string;
    externalId: string;
    channelId?: string;
    url?: string;
    audience: "public" | "private";
  };
  external?: ExternalMessage;
}) {
  const { token, tokenHash } = generateTicketToken();
  const channel = channelForSource(input.source);

  const { ticket, firstMessage } = await withDbTransaction(async (tx) => {
    const [created] = await tx
      .insert(tickets)
      .values({
        teamId: input.teamId,
        subject: input.subject,
        requesterEmail: input.requesterEmail,
        requesterName: input.requesterName,
        requesterExternalId: input.requesterExternalId ?? null,
        requesterAccount: input.requesterAccount ?? null,
        requesterVerified: input.requesterVerified,
        context: input.context ?? null,
        source: input.source,
        channel,
        connectionId: input.conversation?.connectionId,
        externalConversationId: input.conversation?.externalId,
        externalChannelId: input.conversation?.channelId,
        externalUrl: input.conversation?.url,
        audience: input.conversation?.audience,
        accessTokenHash: tokenHash,
      })
      .returning();

    const [message] = await tx
      .insert(ticketMessages)
      .values({
        teamId: input.teamId,
        ticketId: created.id,
        author: "requester",
        content: textTicketMessage(input.message),
        ...externalColumns(input.external),
      })
      .returning();

    await tx
      .update(tickets)
      .set({
        aiGeneration: 1,
        aiTriggerMessageId: message.id,
        updatedAt: new Date(),
      })
      .where(eq(tickets.id, created.id));

    await seedLegacyGrant(input.teamId, created.id, tokenHash, tx);
    await raiseTicketCreated(created, input.message, tx);
    return {
      ticket: {
        ...created,
        aiGeneration: 1,
        aiTriggerMessageId: message.id,
      },
      firstMessage: message,
    };
  });

  if (input.requesterEmail) {
    await enqueueTicketContactSync(input.teamId, {
      ...ticket,
      requesterEmail: input.requesterEmail,
    });
  }
  if (input.requesterEmail && input.sendReceipt !== false) {
    await enqueueTicketMail({
      teamId: input.teamId,
      ticketDbId: ticket.id,
      sequence: 1,
      kind: "receipt",
      payload: { token },
    });
  }

  if (input.scheduleAi !== false && CHANNEL_RULES[channel].aiReply === "queued") {
    await enqueueInboxAiRun({
      teamId: input.teamId,
      ticketDbId: ticket.id,
      triggerMessageId: firstMessage.id,
      channel,
    });
  }

  publishInboxUpdate(input.teamId, ticket.ticketId);
  return { ticket, token, firstMessage };
}

/**
 * Upserts the ticket's requester as a SendLit contact (the CRM) and links
 * the ticket to it: the worker writes `tickets.contactId` back. External ID
 * and account go to SendLit as custom fields (docs/embedded-support.md §6.4).
 */
export async function enqueueTicketContactSync(
  teamId: string,
  ticket: {
    id: string;
    source: TicketSource;
    requesterEmail: string;
    requesterName?: string | null;
    requesterExternalId?: string | null;
    requesterAccount?: RequesterAccount | null;
  },
) {
  await enqueueOutboxJob(teamId, "contact_sync", {
    email: ticket.requesterEmail,
    ...(ticket.requesterName ? { name: ticket.requesterName } : {}),
    sourcePath: ticketContactSourcePath(ticket.source),
    ticketId: ticket.id,
    ...(ticket.requesterExternalId ? { externalId: ticket.requesterExternalId } : {}),
    ...(ticket.requesterAccount ? { account: ticket.requesterAccount } : {}),
  });
}

/** Inbox search: subject or requester email, or the host app's user ID
 * exactly (docs/embedded-support.md §6.4). */
function ticketSearch(q: string) {
  return or(
    ilike(tickets.subject, `%${q}%`),
    ilike(tickets.requesterEmail, `%${q}%`),
    eq(tickets.requesterExternalId, q.trim()),
  )!;
}

export async function listTickets(input: {
  teamId: string;
  status?: TicketStatus;
  assigneeAccountId?: string;
  q?: string;
  offset?: number;
  itemsPerPage?: number;
}) {
  const conditions = [eq(tickets.teamId, input.teamId)];
  if (input.status) conditions.push(eq(tickets.status, input.status));
  if (input.assigneeAccountId)
    conditions.push(eq(tickets.assigneeAccountId, input.assigneeAccountId));
  if (input.q) conditions.push(ticketSearch(input.q));

  const offset = ((input.offset ?? 1) - 1) * (input.itemsPerPage ?? 20);
  const limit = input.itemsPerPage ?? 20;

  const rows = await db.query.tickets.findMany({
    where: and(...conditions),
    limit,
    offset,
    orderBy: desc(tickets.lastMessageAt),
  });
  if (rows.length === 0) return [];

  // The newest message of each listed ticket, for the inbox row preview.
  const latest = await db
    .selectDistinctOn([ticketMessages.ticketId], {
      ticketId: ticketMessages.ticketId,
      content: ticketMessages.content,
    })
    .from(ticketMessages)
    .where(
      inArray(
        ticketMessages.ticketId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(ticketMessages.ticketId, desc(ticketMessages.createdAt));
  const previews = new Map(
    latest.map((row) => [row.ticketId, ticketMessageText(row.content).slice(0, 200)]),
  );
  return rows.map((row) => ({
    ...row,
    lastMessagePreview: previews.get(row.id) ?? null,
  }));
}

export async function countTickets(input: {
  teamId: string;
  status?: TicketStatus;
  assigneeAccountId?: string;
  q?: string;
}) {
  const conditions = [eq(tickets.teamId, input.teamId)];
  if (input.status) conditions.push(eq(tickets.status, input.status));
  if (input.assigneeAccountId)
    conditions.push(eq(tickets.assigneeAccountId, input.assigneeAccountId));
  if (input.q) conditions.push(ticketSearch(input.q));

  const [{ value }] = await db
    .select({ value: count() })
    .from(tickets)
    .where(and(...conditions));
  return value;
}

export async function getTicketByTicketId(teamId: string, ticketId: string) {
  return db.query.tickets.findFirst({
    where: and(eq(tickets.ticketId, ticketId), eq(tickets.teamId, teamId)),
  });
}

export async function getTicketMessages(ticketDbId: string) {
  return db.query.ticketMessages.findMany({
    where: eq(ticketMessages.ticketId, ticketDbId),
    orderBy: ticketMessages.createdAt,
  });
}

export async function addTicketMessage(input: {
  teamId: string;
  ticketDbId: string;
  author: "requester" | "agent" | "bot" | "system";
  authorAccountId?: string;
  content: TextEditorContentRow;
  sources?: TicketMessageSource[];
  /** Set when it was written in the chat app, so it isn't sent back there. */
  external?: ExternalMessage;
  /** False for a requester message that gets no reply, like other people
   * talking in the thread. Default true. */
  triggersAi?: boolean;
}) {
  const asks = input.author === "requester" && input.triggersAi !== false;
  // A teammate's first reply takes the conversation over: say so first. In
  // the chat app itself, everyone can see who wrote it.
  if (input.author === "agent" && !input.external) {
    const current = await db.query.tickets.findFirst({
      where: eq(tickets.id, input.ticketDbId),
    });
    if (current && current.status !== "closed" && current.aiState !== "taken_over") {
      await addJoinedMessage(input.teamId, current, input.authorAccountId);
    }
  }

  const [message] = await db
    .insert(ticketMessages)
    .values({
      teamId: input.teamId,
      ticketId: input.ticketDbId,
      author: input.author,
      authorAccountId: input.authorAccountId,
      content: input.content,
      sources: input.sources ?? [],
      ...externalColumns(input.external),
    })
    .returning();

  const existing = await db.query.tickets.findFirst({
    where: eq(tickets.id, input.ticketDbId),
  });
  const rules = existing && CHANNEL_RULES[existing.channel];

  const patch: Record<string, unknown> = {
    lastMessageAt: new Date(),
    updatedAt: new Date(),
  };
  if (existing && existing.status !== "closed") {
    if (input.author === "agent") {
      patch.status = "pending";
      patch.aiState = "taken_over";
      patch.aiStopReason = "agent_takeover";
      patch.aiStoppedAt = new Date();
      patch.aiGeneration = existing.aiGeneration + 1;
    } else if (asks) {
      patch.status = "open";
      patch.aiGeneration = existing.aiGeneration + 1;
      patch.aiTriggerMessageId = message.id;
      if (existing.aiState === "waiting") patch.aiState = "idle";
    }
  }

  await db.update(tickets).set(patch).where(eq(tickets.id, input.ticketDbId));

  if (
    existing &&
    asks &&
    rules?.aiReply === "queued" &&
    existing.aiState !== "escalated" &&
    existing.aiState !== "taken_over"
  ) {
    await enqueueInboxAiRun({
      teamId: input.teamId,
      ticketDbId: existing.id,
      triggerMessageId: message.id,
      channel: existing.channel,
    });
  }

  // A chat reply reaches the requester in the widget if they're there, or
  // by email a little later if not (docs/embedded-support.md §6.7). Email
  // tickets are answered by email straight away instead.
  if (
    existing &&
    rules?.replyEmail === "if_unread" &&
    existing.requesterEmail &&
    existing.status !== "closed" &&
    (input.author === "agent" || input.author === "bot")
  ) {
    await scheduleReplyEmail(input.teamId, existing.id);
  }

  if (existing?.connectionId && input.author !== "requester" && !input.external) {
    await enqueueChannelMessage({
      teamId: input.teamId,
      ticketDbId: existing.id,
      messageDbId: message.id,
    });
  }

  if (existing) {
    publishInboxUpdate(input.teamId, existing.ticketId);
    // A human already owns the conversation and no AI run follows: alert
    // agents now. Chat messages always go through the AI run, which alerts
    // when it does not answer (notifyUnanswered).
    if (
      asks &&
      rules?.aiReply === "queued" &&
      (existing.aiState === "escalated" || existing.aiState === "taken_over")
    ) {
      await notifyUnanswered(input.teamId, existing.id, message.id);
    }
  }
  return message;
}

async function teammateName(accountId?: string) {
  if (!accountId) return null;
  const [row] = await db
    .select({ name: authUser.name })
    .from(accounts)
    .innerJoin(authUser, eq(accounts.authUserId, authUser.id))
    .where(eq(accounts.id, accountId));
  return row?.name.trim() || null;
}

/** Records "<name> has joined" in a chat, seen by agents and the visitor.
 * Email threads have no such moment, so they get no line. */
async function addJoinedMessage(
  teamId: string,
  ticket: Pick<typeof tickets.$inferSelect, "id" | "channel">,
  accountId?: string,
) {
  if (!CHANNEL_RULES[ticket.channel].showsJoined) return;
  const name = (await teammateName(accountId)) ?? "A teammate";
  await addTicketMessage({
    teamId,
    ticketDbId: ticket.id,
    author: "system",
    authorAccountId: accountId,
    content: textTicketMessage(`${name} has joined`),
  });
}

/**
 * A teammate takes the conversation from the AI on purpose (the inbox's
 * Take over button). The AI stops, including an answer it is writing, and
 * the thread records who joined. No-op once a person owns it or it's closed.
 */
export async function takeOverTicket(
  teamId: string,
  ticket: typeof tickets.$inferSelect,
  accountId?: string,
) {
  if (ticket.status === "closed" || ticket.aiState === "taken_over") return;
  await db
    .update(tickets)
    .set({
      aiState: "taken_over",
      aiStopReason: "agent_takeover",
      aiStoppedAt: new Date(),
      aiGeneration: ticket.aiGeneration + 1,
      updatedAt: new Date(),
    })
    .where(eq(tickets.id, ticket.id));
  await addJoinedMessage(teamId, ticket, accountId);
}

/** The requester has the conversation on screen: earlier replies are read,
 * and agents see "Seen". */
export async function markRequesterRead(
  teamId: string,
  ticket: { id: string; ticketId: string },
) {
  await db
    .update(tickets)
    .set({ requesterLastReadAt: new Date() })
    .where(eq(tickets.id, ticket.id));
  publishInboxUpdate(teamId, ticket.ticketId);
}

/**
 * "Talk to a human" (docs/embedded-support.md §6.6): stops the assistant
 * and alerts the team, the same outcome as an AI handoff for a visitor
 * request, without asking the AI. Bumping `aiGeneration` discards any answer
 * still being generated. Does nothing once a person has the conversation.
 */
export async function escalateByRequester(
  teamId: string,
  ticket: typeof tickets.$inferSelect,
) {
  const escalated = await withDbTransaction(async (tx) => {
    const [updated] = await tx
      .update(tickets)
      .set({
        status: "open",
        aiState: "escalated",
        aiStopReason: "visitor_request",
        aiStoppedAt: new Date(),
        aiGeneration: ticket.aiGeneration + 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tickets.id, ticket.id),
          notInArray(tickets.aiState, ["escalated", "taken_over"]),
        ),
      )
      .returning();
    if (updated) await raiseTicketEvent("ticket.escalated", updated, tx);
    return updated;
  });
  if (!escalated) return;
  await addTicketMessage({
    teamId,
    ticketDbId: ticket.id,
    author: "bot",
    content: textTicketMessage(handoffCopy(ticket.channel)),
  });
  const latest = await db.query.ticketMessages.findFirst({
    where: and(
      eq(ticketMessages.ticketId, ticket.id),
      eq(ticketMessages.author, "requester"),
    ),
    orderBy: desc(ticketMessages.createdAt),
  });
  if (latest) await notifyUnanswered(teamId, ticket.id, latest.id);
}

/**
 * Gives an anonymous conversation its requester's email, so the team can
 * reply by email, and links them as a contact. A ticket that already has
 * a requester keeps it. Returns whether the email was set.
 */
export async function setAnonymousRequesterEmail(
  teamId: string,
  ticket: typeof tickets.$inferSelect,
  email: string,
): Promise<boolean> {
  if (ticket.requesterEmail) return false;
  const [updated] = await db
    .update(tickets)
    .set({ requesterEmail: email, updatedAt: new Date() })
    .where(and(eq(tickets.id, ticket.id), isNull(tickets.requesterEmail)))
    .returning();
  if (!updated) return false;
  await enqueueTicketContactSync(teamId, { ...updated, requesterEmail: email });
  return true;
}

/**
 * Alerts agents that a requester message is waiting for a human. Called when
 * the AI did not answer it (no AI, auto-reply off, handed off) or a human
 * already owns the conversation. Answered messages never alert, like
 * AI-first help desks.
 */
export async function notifyUnanswered(
  teamId: string,
  ticketDbId: string,
  messageDbId: string,
) {
  const [ticket, message] = await Promise.all([
    db.query.tickets.findFirst({ where: eq(tickets.id, ticketDbId) }),
    db.query.ticketMessages.findFirst({ where: eq(ticketMessages.id, messageDbId) }),
  ]);
  if (!ticket || !message || message.author !== "requester") return;
  const alert = {
    from:
      message.externalAuthorName ||
      ticket.requesterName ||
      ticket.requesterEmail ||
      "Website visitor",
    text: ticketMessageText(message.content),
  };
  publishNeedsReply(teamId, ticket.ticketId, alert);
  await enqueueNeedsReplyPush(teamId, ticket.ticketId, alert);
}

/** Reopening would leave a chat app thread with two active tickets. */
export class TicketReopenError extends Error {
  constructor() {
    super("This thread already has a newer conversation. Continue there instead.");
    this.name = "TicketReopenError";
  }
}

const DONE: TicketStatus[] = ["resolved", "closed"];

export async function updateTicket(
  teamId: string,
  ticketId: string,
  patch: Partial<{ status: TicketStatus; assigneeAccountId: string | null }>,
) {
  const existing = await getTicketByTicketId(teamId, ticketId);
  if (!existing) return null;
  if (
    existing.status === "closed" &&
    patch.status &&
    patch.status !== "closed" &&
    existing.connectionId &&
    existing.externalConversationId
  ) {
    const newer = await db.query.tickets.findFirst({
      where: and(
        eq(tickets.connectionId, existing.connectionId),
        eq(tickets.externalConversationId, existing.externalConversationId),
        ne(tickets.status, "closed"),
      ),
    });
    if (newer) throw new TicketReopenError();
  }

  const ticket = await withDbTransaction(async (tx) => {
    // The inbox marks a conversation as `resolved`, and the API may close it.
    if (patch.status && DONE.includes(patch.status)) {
      const [done] = await tx
        .update(tickets)
        .set({ ...patch, updatedAt: new Date() })
        .where(and(eq(tickets.id, existing.id), notInArray(tickets.status, DONE)))
        .returning();
      if (done) {
        await raiseTicketEvent("ticket.closed", done, tx);
        return done;
      }
    }
    const [updated] = await tx
      .update(tickets)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(tickets.id, existing.id))
      .returning();
    return updated;
  });
  if (ticket) publishInboxUpdate(teamId, ticket.ticketId);
  return ticket;
}

/** Verifies a visitor-supplied magic-link token against any unrevoked,
 * unexpired grant, falling back to the ticket's original hash. */
export async function verifyTicketAccess(
  ticket: { id: string; teamId: string; accessTokenHash: string },
  token: string,
): Promise<boolean> {
  return verifyTicketAccessToken(ticket, token);
}

/** Mints an additional access grant. Does not revoke earlier grants. */
export async function reissueTicketAccessToken(
  teamId: string,
  ticketDbId: string,
): Promise<string> {
  return mintAccessGrant(teamId, ticketDbId);
}

export { hashTicketToken, ticketMessageText };

/** Resolves who to notify for a ticket event: the assignee if set, else the
 * team's owner (architecture.md §11.2 — "assignee or team owner"). */
export async function getTicketNotificationRecipient(
  teamId: string,
  assigneeAccountId: string | null,
): Promise<string | null> {
  if (assigneeAccountId) {
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, assigneeAccountId),
    });
    if (account) return account.email;
  }

  const [row] = await db
    .select({ email: accounts.email })
    .from(teams)
    .innerJoin(accounts, eq(teams.ownerAccountId, accounts.id))
    .where(eq(teams.id, teamId))
    .limit(1);
  return row?.email ?? null;
}
