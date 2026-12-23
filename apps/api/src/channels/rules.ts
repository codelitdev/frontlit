import type { Channel } from "@frontlit/api-contract";
import type { TicketAiStopReason, TicketSource } from "../db/schema";

/** How replies read (docs/support-channels.md §6): `im` for live chat,
 * `email` where each reply has to stand on its own. */
export type ReplyStyle = "im" | "email";

type ChannelRules = {
  /** The AI answers while the requester waits, or from the job queue. */
  aiReply: "sync" | "queued";
  /** Record "Sam has joined" in the thread when a teammate takes over. */
  showsJoined: boolean;
  /** Email replies as they are sent, or only those left unread. */
  replyEmail: "immediate" | "if_unread" | "never";
  style: ReplyStyle;
  /** Wait this long before the AI answers. People split a question over
   * several quick messages, and only the last one gets a reply. */
  aiDelayMs: number;
  /** Tell the requester a teammate will reply when the AI doesn't answer. */
  acknowledges: boolean;
};

export const CHANNEL_RULES: Record<Channel, ChannelRules> = {
  web: {
    aiReply: "sync",
    showsJoined: true,
    replyEmail: "if_unread",
    style: "im",
    aiDelayMs: 0,
    acknowledges: false,
  },
  email: {
    aiReply: "queued",
    showsJoined: false,
    replyEmail: "immediate",
    style: "email",
    aiDelayMs: 0,
    acknowledges: false,
  },
  discord: {
    aiReply: "queued",
    showsJoined: true,
    replyEmail: "never",
    style: "im",
    aiDelayMs: 4_000,
    acknowledges: true,
  },
};

export function channelForSource(source: TicketSource): Channel {
  if (source === "chatbot") return "web";
  return source === "discord" ? "discord" : "email";
}

/** What the requester reads when a teammate takes over from the AI. */
export const HANDOFF_COPY: Record<ReplyStyle, string> = {
  im: "I'm handing this conversation to our team. A teammate will join here.",
  email: "I'm handing this conversation to our team. A teammate will reply by email.",
};

/** The same when the AI prepared something that a teammate has to approve. It
 * must not sound as if it already happened. */
const ACTION_COPY: Record<ReplyStyle, string> = {
  im: "I've passed your request to our team. A teammate will review it and reply here.",
  email:
    "I've passed your request to our team. A teammate will review it and reply by email.",
};

/** Posted when the AI doesn't answer and nobody has the conversation yet. */
export const ACKNOWLEDGEMENT_COPY = "Thanks, a teammate will reply here.";

export function handoffCopy(channel: Channel, reason?: TicketAiStopReason): string {
  const copy = reason === "action" ? ACTION_COPY : HANDOFF_COPY;
  return copy[CHANNEL_RULES[channel].style];
}

/** The reply when published content doesn't back an answer. It offers a
 * teammate only if asking for one would hand the conversation over. */
export function cantVerifyCopy(style: ReplyStyle, offerTeammate: boolean): string {
  const start = "I couldn't verify this from the published documentation.";
  if (style === "email")
    return offerTeammate
      ? `${start} Reply with any details that could help, or ask for a teammate and we'll pass this on.`
      : `${start} Please reply with any details that could help.`;
  return offerTeammate
    ? `${start} Could you tell me a bit more, or would you like to talk to a teammate?`
    : `${start} Could you tell me a bit more about what you need?`;
}
