import { z } from "zod";
import { channelSchema, channelStatusSchema } from "./channels";
import { chatSourceSchema } from "./chatbot";
import { textEditorContentSchema } from "./documents";
import { ticketToolCallSchema } from "./mcp-connections";

export const ticketStatusSchema = z.enum(["open", "pending", "resolved", "closed"]);
export const ticketSourceSchema = z.enum([
  "form",
  "chatbot",
  "api",
  "email",
  "discord",
]);
/** `system` lines record events in the thread, e.g. "Sam has joined". */
export const ticketMessageAuthorSchema = z.enum([
  "requester",
  "agent",
  "bot",
  "system",
]);

export const ticketAttachmentSchema = z.object({
  attachmentId: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
  url: z.string(),
  thumbnailUrl: z.string().nullable().optional(),
  createdAt: z.string().nullable(),
});

export const ticketMessageSchema = z.object({
  messageId: z.string(),
  author: ticketMessageAuthorSchema,
  authorAccountId: z.string().nullable().optional(),
  content: textEditorContentSchema,
  attachments: z.array(ticketAttachmentSchema).optional(),
  sources: z.array(chatSourceSchema).optional(),
  /** Visitor rating of a bot answer, from the chat widget. */
  feedback: z.enum(["up", "down"]).nullable().optional(),
  /** Who wrote it in the chat app. */
  externalAuthorName: z.string().nullable().optional(),
  /** Whether a reply has reached the chat app. Inbox reads only. */
  delivery: z
    .object({
      status: z.enum(["pending", "sent", "failed"]),
      error: z.string().nullable(),
    })
    .nullable()
    .optional(),
  createdAt: z.string().nullable(),
});

export const ticketSchema = z.object({
  ticketId: z.string(),
  subject: z.string(),
  status: ticketStatusSchema,
  /** Chat conversations can start anonymously; form/API tickets always
   * provide an email address. */
  requesterEmail: z.string().nullable(),
  requesterName: z.string().nullable().optional(),
  source: ticketSourceSchema,
  channel: channelSchema,
  /** The chat app thread it mirrors. Inbox reads only. */
  thread: z
    .object({
      connectionId: z.string(),
      status: channelStatusSchema,
      /** The connected server's name. */
      server: z.string().nullable(),
      /** The chat app channel the thread is in. */
      channel: z.string().nullable(),
      url: z.string().nullable(),
      /** `public` when other people can read it. */
      audience: z.enum(["public", "private"]),
    })
    .nullable()
    .optional(),
  /** From an in-app support session (docs/embedded-support.md §6.4):
   * the requester's user ID and account in the host app. Inbox reads only. */
  requesterExternalId: z.string().nullable().optional(),
  requesterAccount: z
    .object({ id: z.string(), name: z.string().optional(), url: z.string().optional() })
    .nullable()
    .optional(),
  /** The customer's own server said who this is. Otherwise anyone could have
   * typed the email address. Inbox reads only. */
  requesterVerified: z.boolean().optional(),
  /** When the requester last had the conversation in front of them, so
   * replies after it are unread (and earlier ones show "Seen"). */
  requesterLastReadAt: z.string().nullable().optional(),
  /** On public thread reads: a person has the conversation (handed off or
   * taken over), so the chat stops offering "Talk to a human". */
  humanHandling: z.boolean().optional(),
  /** SendLit contact ID, once the contact sync has run. */
  contactId: z.string().nullable().optional(),
  /** Incident context from the host app (page, error, request ID...).
   * Untrusted: render as text. */
  context: z.record(z.unknown()).nullable().optional(),
  assigneeAccountId: z.string().nullable().optional(),
  /** Present on workspace inbox reads so the list can split escalated vs agent. */
  aiState: z
    .enum(["idle", "generating", "waiting", "escalated", "taken_over"])
    .optional(),
  /** AI was off or failed for the newest question, so the team has to answer. */
  aiUnanswered: z.boolean().optional(),
  lastMessageAt: z.string().nullable(),
  /** Plain text of the newest message, on list reads. */
  lastMessagePreview: z.string().nullable().optional(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const ticketAiRetrievalSchema = z.object({
  documentId: z.string(),
  slug: z.string(),
  title: z.string().nullable(),
  heading: z.string().nullable().optional(),
  anchor: z.string().nullable(),
  similarity: z.number().optional(),
  kind: z.enum(["blog", "doc", "changelog", "page", "api-operation"]).optional(),
});

export const ticketAiRunSchema = z.object({
  triggerMessageId: z.string(),
  status: z.string(),
  stopReason: z.string().nullable().optional(),
  lastError: z.string().nullable().optional(),
  retrieval: z.array(ticketAiRetrievalSchema),
  createdAt: z.string().nullable(),
});

/** Present only on authed inbox reads when the team has AI configured. */
export const ticketAiOpticsSchema = z.object({
  state: z.string(),
  stopReason: z.string().nullable(),
  runs: z.array(ticketAiRunSchema),
});

export const ticketWithMessagesSchema = ticketSchema.extend({
  messages: z.array(ticketMessageSchema),
  ai: ticketAiOpticsSchema.optional(),
  /** What the AI looked up in connected systems. Inbox reads only. */
  toolCalls: z.array(ticketToolCallSchema).optional(),
});

// ---- Workspace (authed) -----------------------------------------------------

export const listTicketsQuerySchema = z.object({
  status: ticketStatusSchema.optional(),
  assigneeAccountId: z.string().optional(),
  q: z.string().optional(),
  offset: z.coerce.number().int().min(1).optional(),
  itemsPerPage: z.coerce.number().int().min(1).optional(),
});

/** Headless API/MCP ticket creation (source: "api") — the third of the
 * three submission doors in architecture.md §11.2. */
export const createTicketBodySchema = z.object({
  subject: z.string().min(1),
  message: z.string().min(1),
  requesterEmail: z.string().email(),
  requesterName: z.string().optional(),
});

export const replyToTicketBodySchema = z.object({
  content: textEditorContentSchema.optional(),
  attachmentIds: z.array(z.string().min(1)).max(5).optional(),
});

export const completeTicketAttachmentBodySchema = z.object({
  mediaLitId: z.string().min(1),
  fileName: z.string().min(1).max(255).optional(),
  mimeType: z.string().max(200).optional(),
  size: z.number().int().nonnegative().optional(),
});

export const updateTicketBodySchema = z.object({
  status: ticketStatusSchema.optional(),
  assigneeAccountId: z.string().nullable().optional(),
});

// ---- Public submission + magic-link thread ----------------------------------

export const publicCreateTicketBodySchema = z.object({
  subject: z.string().min(1),
  message: z.string().min(1),
  email: z.string().email(),
  name: z.string().optional(),
  source: z.enum(["form", "chatbot"]).default("form"),
  /** Chatbot escalation attaches the conversation transcript as the
   * first message (architecture.md §11.2). */
  transcript: z.string().optional(),
  /** Honeypot field, same convention as lead capture (architecture.md
   * §13.3) — non-empty means bot, silently dropped with a 200. */
  website: z.string().optional(),
  turnstileToken: z.string().optional(),
});

export const publicCreateTicketResponseSchema = z.object({
  ticketId: z.string(),
  /** Only ever returned once, at creation — the caller uses it to build
   * the magic thread link immediately; it's also emailed for durable
   * access (architecture.md §11.2/§13.4). */
  token: z.string(),
});

export const publicTicketThreadQuerySchema = z.object({
  token: z.string().min(1),
});

export const publicMarkTicketReadBodySchema = z.object({
  token: z.string().min(1),
});

export const publicEscalateTicketBodySchema = z.object({
  token: z.string().min(1),
  /** An anonymous visitor's email, so the team can reply by email. Sets
   * the requester when the conversation has none yet. */
  email: z.string().trim().toLowerCase().email().max(320).optional(),
});

export const publicReplyToTicketBodySchema = z.object({
  token: z.string().min(1),
  message: z.string().min(1),
  turnstileToken: z.string().optional(),
});
