import type { Channels, Ticket, TicketStatus } from "./api";

/** With AI on, "people" holds what a person owns: chats the AI handed off or
 * didn't answer, chats a teammate took over, and channels where AI doesn't
 * reply. "ai" holds what the AI is handling. */
export type InboxFilter = "open" | "people" | "ai" | "closed";

type QueuedTicket = Pick<
  Ticket,
  "status" | "channel" | "aiState" | "aiUnanswered" | "thread"
>;

/** Channels where AI replies: "web", "email", or the connection ID of a chat
 * app server. Empty when the team has no AI provider. */
export function aiReplyChannels(settings: Channels): ReadonlySet<string> {
  if (!settings.aiConfigured) return new Set();
  return new Set(
    settings.items
      .filter((item) => item.autoReply)
      .map((item) =>
        item.channel === "web" || item.channel === "email"
          ? item.channel
          : item.connectionId,
      ),
  );
}

export function isClosed(status: TicketStatus) {
  return status === "resolved" || status === "closed";
}

export function ticketQueue(
  ticket: QueuedTicket,
  aiChannels: ReadonlySet<string>,
): InboxFilter {
  if (isClosed(ticket.status)) return "closed";
  if (aiChannels.size === 0) return "open";
  if (
    ticket.aiState === "escalated" ||
    ticket.aiState === "taken_over" ||
    ticket.aiUnanswered
  )
    return "people";
  return aiChannels.has(ticket.thread?.connectionId ?? ticket.channel)
    ? "ai"
    : "people";
}

/** Waiting on the team: the count beside Inbox in the sidebar and in the
 * inbox heading. */
export function needsTeamReply(ticket: QueuedTicket, aiChannels: ReadonlySet<string>) {
  return ticket.status === "open" && ticketQueue(ticket, aiChannels) !== "ai";
}
