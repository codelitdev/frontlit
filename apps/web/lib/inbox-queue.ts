import type { Channels, Ticket, TicketStatus } from "./api";

/** With AI on, "people" holds what a person owns: chats the AI handed off,
 * chats a teammate took over, and channels where AI doesn't reply. "ai"
 * holds what the AI is handling. */
export type InboxFilter = "open" | "people" | "ai" | "closed";

type Channel = Ticket["channel"];

/** Channels where AI replies. Empty when the team has no AI provider. */
export function aiReplyChannels(settings: Channels): ReadonlySet<Channel> {
  if (!settings.aiConfigured) return new Set();
  return new Set(
    settings.items.filter((item) => item.autoReply).map((item) => item.channel),
  );
}

export function isClosed(status: TicketStatus) {
  return status === "resolved" || status === "closed";
}

export function ticketQueue(
  ticket: Pick<Ticket, "status" | "channel" | "aiState">,
  aiChannels: ReadonlySet<Channel>,
): InboxFilter {
  if (isClosed(ticket.status)) return "closed";
  if (aiChannels.size === 0) return "open";
  if (ticket.aiState === "escalated" || ticket.aiState === "taken_over")
    return "people";
  return aiChannels.has(ticket.channel) ? "ai" : "people";
}

/** Waiting on the team: the count beside Inbox in the sidebar and in the
 * inbox heading. */
export function needsTeamReply(
  ticket: Pick<Ticket, "status" | "channel" | "aiState">,
  aiChannels: ReadonlySet<Channel>,
) {
  return ticket.status === "open" && ticketQueue(ticket, aiChannels) !== "ai";
}
