import { and, desc, eq } from "drizzle-orm";
import type { Channel } from "@frontlit/api-contract";
import { db } from "../db/client";
import { channelConnections, ticketMessages, tickets } from "../db/schema";
import {
  addTicketMessage,
  createTicket,
  textTicketMessage,
  type ExternalMessage,
} from "../tickets/queries";
import { isUniqueConstraintViolation } from "../utils/slug";
import { showTyping } from "./typing";

/** A chat app message in the shape every adapter produces. Adapters leave
 * out messages written by bots, and pass a thread's messages one at a time:
 * the second must not arrive before the first has made its ticket. */
export type IncomingMessage = {
  /** Internal ID of the channel connection. */
  connectionId: string;
  /** The thread it belongs to. For one that starts a thread, the ID the
   * thread will have. */
  conversationId: string;
  /** The app's channel the thread is in, if it can be left unselected. */
  channelId?: string;
  externalMessageId: string;
  author: { id: string; name: string; isStaff: boolean };
  text: string;
  /** The message this one replies to, if any. */
  quoted?: { externalMessageId: string; text: string };
  mentionsBot: boolean;
  /** A new forum post or direct message: a question without a mention. */
  startsConversation: boolean;
  audience: "public" | "private";
  /** Link to the thread. */
  url?: string;
};

export type IngestResult = "ignored" | "duplicate" | "saved";

function subjectOf(text: string) {
  const line = text.trim().split("\n")[0];
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/** The tickets of one thread, newest first. At most one isn't closed. */
function conversationTickets(connectionId: string, conversationId: string) {
  return db.query.tickets.findMany({
    where: and(
      eq(tickets.connectionId, connectionId),
      eq(tickets.externalConversationId, conversationId),
    ),
    orderBy: desc(tickets.createdAt),
  });
}

async function alreadySaved(message: IncomingMessage, externalMessageId: string) {
  const [row] = await db
    .select({ id: ticketMessages.id })
    .from(ticketMessages)
    .innerJoin(tickets, eq(tickets.id, ticketMessages.ticketId))
    .where(
      and(
        eq(tickets.connectionId, message.connectionId),
        eq(tickets.externalConversationId, message.conversationId),
        eq(ticketMessages.externalMessageId, externalMessageId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Saves a chat app message to its ticket and queues an AI reply if it should
 * get one (docs/support-channels.md §5.1 and §7.3). The person who asked is
 * always answered, anyone else only when they mention the bot. A teammate
 * writing in the thread takes it over.
 */
export async function ingestChannelMessage(
  message: IncomingMessage,
): Promise<IngestResult> {
  const text = message.text.trim();
  if (!text && !message.quoted) return "ignored";
  const connection = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, message.connectionId),
  });
  if (!connection || connection.status !== "active") return "ignored";
  if (
    message.channelId !== undefined &&
    !connection.config.channels?.some(({ id }) => id === message.channelId)
  )
    return "ignored";
  if (await alreadySaved(message, message.externalMessageId)) return "duplicate";

  // A quote of something in the thread is in the AI's history already.
  const quoted =
    message.quoted && !(await alreadySaved(message, message.quoted.externalMessageId))
      ? message.quoted.text.trim()
      : "";
  const body = quoted ? `${quoted.replace(/^/gm, "> ")}\n\n${text}`.trim() : text;
  if (!body) return "ignored";

  const external: ExternalMessage = {
    messageId: message.externalMessageId,
    authorId: message.author.id,
    authorName: message.author.name,
  };
  const asks = message.startsConversation || message.mentionsBot;

  try {
    const [latest] = await conversationTickets(connection.id, message.conversationId);
    const isAsker = latest?.requesterExternalId === message.author.id;
    if (!latest || latest.status === "closed") {
      if (!asks && !isAsker) return "ignored";
      const { ticket } = await createTicket({
        teamId: connection.teamId,
        subject: subjectOf(text || quoted),
        message: body,
        requesterEmail: null,
        requesterName: message.author.name,
        requesterExternalId: message.author.id,
        source: connection.channel as Exclude<Channel, "web">,
        conversation: {
          connectionId: connection.id,
          externalId: message.conversationId,
          channelId: message.channelId,
          url: message.url,
          audience: message.audience,
        },
        external,
      });
      if (connection.autoReply) void showTyping(ticket);
      return "saved";
    }

    const takesOver = message.author.isStaff && !asks && !isAsker;
    await addTicketMessage({
      teamId: connection.teamId,
      ticketDbId: latest.id,
      author: takesOver ? "agent" : "requester",
      content: textTicketMessage(body),
      external,
      triggersAi: asks || isAsker,
    });
    const aiAnswers =
      connection.autoReply &&
      !takesOver &&
      (asks || isAsker) &&
      latest.aiState !== "escalated" &&
      latest.aiState !== "taken_over";
    if (aiAnswers) void showTyping(latest);
    return "saved";
  } catch (error) {
    // The same event, delivered twice at once.
    if (isUniqueConstraintViolation(error)) return "duplicate";
    throw error;
  }
}
