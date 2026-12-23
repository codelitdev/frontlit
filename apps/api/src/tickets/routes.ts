import { recordDocumentationEvidence } from "../documentation/improvements";
import { Router } from "express";
import { createExpressEndpoints, initServer } from "@ts-rest/express";
import { contract } from "@frontlit/api-contract";
import { requireAuth } from "../auth/middleware";
import { requireTeam } from "../auth/require-team";
import { authorizeHandlers } from "../auth/authorize";
import {
  addTicketMessage,
  countTickets,
  createTicket,
  getTicketByTicketId,
  getTicketMessages,
  listTickets,
  reissueTicketAccessToken,
  takeOverTicket,
  ticketMessageText,
  updateTicket,
  TicketReopenError,
} from "./queries";
import {
  attachFilesToMessage,
  attachmentsByMessage,
  registerTicketAttachment,
  signatureForTicketAttachments,
  toPublicAttachment,
} from "./attachments";
import { notifyRequesterOfReply } from "./notify";
import { CHANNEL_RULES } from "../channels/rules";
import {
  publicMessagesOf,
  replyBlockedReason,
  toPublicTicket,
  toPublicTickets,
} from "./public";
import { retryChannelMessage } from "../channels/outbox";
import { ticketAiOptics } from "../inbox-ai/optics";
import {
  dismissToolCall,
  runToolCall,
  ticketToolCalls,
} from "../mcp-connections/calls";
import { McpConnectionError } from "../mcp-connections/connections";
import { publishInboxUpdate } from "./live";

const router = Router();
router.use("/tickets", requireAuth, requireTeam);

const s = initServer();

async function toTicketWithMessages(ticket: any) {
  const [publicTicket, messages, byMessage, toolCalls] = await Promise.all([
    toPublicTicket(ticket),
    publicMessagesOf(ticket),
    attachmentsByMessage(ticket.id),
    ticketToolCalls(ticket.id),
  ]);
  return {
    ...publicTicket,
    messages: messages.map(({ row, message }) => ({
      ...message,
      attachments: (byMessage.get(row.id) ?? []).map(toPublicAttachment),
    })),
    ai: await ticketAiOptics(
      ticket.teamId,
      ticket,
      messages.map(({ row }) => row),
    ),
    toolCalls,
  } as any;
}

/** Decides about a lookup or action that waits for a teammate. */
async function decideToolCall(
  req: any,
  { ticketId, callId }: { ticketId: string; callId: string },
  decide: typeof runToolCall,
  args?: Record<string, unknown>,
) {
  const ticket = await getTicketByTicketId(req.teamId, ticketId);
  if (!ticket) return { status: 404, body: { error: "Not found" } } as const;
  try {
    await decide(ticket, callId, req.accountId, args);
    publishInboxUpdate(ticket.teamId, ticket.ticketId);
    return { status: 200, body: await toTicketWithMessages(ticket) } as const;
  } catch (error) {
    if (!(error instanceof McpConnectionError)) throw error;
    return {
      status: error.status === 404 ? 404 : 409,
      body: { error: error.code, error_description: error.message },
    } as const;
  }
}

const impl = s.router(
  contract.tickets,
  authorizeHandlers(
    {
      documentationFeedback: async ({ params, body, req }) => {
        const teamId = (req as any).teamId;
        const ticket = await getTicketByTicketId(teamId, params.ticketId);
        const message = ticket
          ? (await getTicketMessages(ticket.id)).find(
              (m) => m.messageId === body.messageId,
            )
          : null;
        if (!ticket || !message) return { status: 404, body: { error: "Not found" } };
        const value = await recordDocumentationEvidence({
          teamId,
          ticketDbId: ticket.id,
          messageDbId: message.id,
          trigger: body.trigger,
          eventId: body.eventId,
          targetDocumentId: body.targetDocumentId,
        });
        return value
          ? { status: 201, body: value }
          : { status: 404, body: { error: "Not found" } };
      },
      list: async ({ query, req }) => {
        const teamId = (req as any).teamId;
        const [items, total] = await Promise.all([
          listTickets({
            teamId,
            status: query.status,
            assigneeAccountId: query.assigneeAccountId,
            q: query.q,
            offset: query.offset,
            itemsPerPage: query.itemsPerPage,
          }),
          countTickets({
            teamId,
            status: query.status,
            assigneeAccountId: query.assigneeAccountId,
            q: query.q,
          }),
        ]);
        return {
          status: 200,
          body: { items: await toPublicTickets(items), total },
        };
      },
      create: async ({ body, req }) => {
        const teamId = (req as any).teamId;
        const { ticket } = await createTicket({
          teamId,
          ...body,
          source: "api",
        });
        return {
          status: 201,
          body: await toTicketWithMessages(ticket),
        };
      },
      get: async ({ params, req }) => {
        const ticket = await getTicketByTicketId((req as any).teamId, params.ticketId);
        if (!ticket) return { status: 404, body: { error: "Not found" } };
        return {
          status: 200,
          body: await toTicketWithMessages(ticket),
        };
      },
      reply: async ({ params, body, req }) => {
        const teamId = (req as any).teamId;
        const ticket = await getTicketByTicketId(teamId, params.ticketId);
        if (!ticket) return { status: 404, body: { error: "Not found" } };

        const blocked = await replyBlockedReason(ticket);
        if (blocked)
          return {
            status: 409,
            body: { error: "channel_unavailable", error_description: blocked },
          };

        const accountId = (req as any).accountId;
        const content = body.content ?? {
          type: "doc",
          content: [{ type: "paragraph", content: [] }],
        };
        if (
          !ticketMessageText(content).trim() &&
          !(body.attachmentIds && body.attachmentIds.length)
        ) {
          return {
            status: 400,
            body: { error: "A message or attachment is required" },
          };
        }
        const message = await addTicketMessage({
          teamId,
          ticketDbId: ticket.id,
          author: "agent",
          authorAccountId: accountId,
          content,
        });
        if (body.attachmentIds?.length) {
          await attachFilesToMessage({
            teamId,
            ticketDbId: ticket.id,
            messageDbId: message.id,
            attachmentIds: body.attachmentIds,
          });
        }

        // Rotate the access token and email the fresh link to the requester
        // (architecture.md §13.4 — "every requester email re-sends a fresh
        // link"). Best-effort: notification failure never blocks the reply.
        // Chat replies are emailed later, only if unread (addTicketMessage).
        if (
          ticket.requesterEmail &&
          CHANNEL_RULES[ticket.channel].replyEmail === "immediate"
        ) {
          const token = await reissueTicketAccessToken(teamId, ticket.id);
          notifyRequesterOfReply({
            teamId,
            ticketId: ticket.ticketId,
            token,
            requesterEmail: ticket.requesterEmail,
            subject: ticket.subject,
            replyText: ticketMessageText(content),
          }).catch(() => {});
        }

        const updated = await getTicketByTicketId(teamId, params.ticketId);
        return {
          status: 201,
          body: await toTicketWithMessages(updated ?? ticket),
        };
      },
      retryMessage: async ({ params, req }) => {
        const ticket = await getTicketByTicketId((req as any).teamId, params.ticketId);
        if (!ticket) return { status: 404, body: { error: "Not found" } };
        const blocked = await replyBlockedReason(ticket);
        if (blocked)
          return {
            status: 409,
            body: { error: "channel_unavailable", error_description: blocked },
          };
        if (!(await retryChannelMessage(ticket.id, params.messageId)))
          return { status: 404, body: { error: "Not found" } };
        return { status: 200, body: await toTicketWithMessages(ticket) };
      },
      takeOver: async ({ params, req }) => {
        const teamId = (req as any).teamId;
        const ticket = await getTicketByTicketId(teamId, params.ticketId);
        if (!ticket) return { status: 404, body: { error: "Not found" } };
        await takeOverTicket(teamId, ticket, (req as any).accountId);
        const updated = await getTicketByTicketId(teamId, params.ticketId);
        return { status: 200, body: await toTicketWithMessages(updated ?? ticket) };
      },
      update: async ({ params, body, req }) => {
        try {
          const ticket = await updateTicket((req as any).teamId, params.ticketId, body);
          if (!ticket) return { status: 404, body: { error: "Not found" } };
          return { status: 200, body: await toPublicTicket(ticket) };
        } catch (error) {
          if (error instanceof TicketReopenError)
            return {
              status: 409,
              body: { error: "newer_conversation", error_description: error.message },
            };
          throw error;
        }
      },
      runToolCall: ({ params, body, req }) =>
        decideToolCall(req, params, runToolCall, body.args),
      dismissToolCall: ({ params, req }) =>
        decideToolCall(req, params, dismissToolCall) as any,
      presignAttachment: async ({ params, req }) => {
        const ticket = await getTicketByTicketId((req as any).teamId, params.ticketId);
        if (!ticket) return { status: 404, body: { error: "Not found" } };
        try {
          return {
            status: 200,
            body: await signatureForTicketAttachments((req as any).teamId),
          };
        } catch {
          return {
            status: 400,
            body: { error: "Failed to create upload signature" },
          };
        }
      },
      completeAttachment: async ({ params, body, req }) => {
        const teamId = (req as any).teamId;
        const ticket = await getTicketByTicketId(teamId, params.ticketId);
        if (!ticket) return { status: 404, body: { error: "Not found" } };
        try {
          const row = await registerTicketAttachment({
            teamId,
            ticketDbId: ticket.id,
            mediaLitId: body.mediaLitId,
            fileName: body.fileName,
            mimeType: body.mimeType,
            size: body.size,
          });
          return {
            status: 201,
            body: toPublicAttachment(row),
          };
        } catch (error) {
          const code = error instanceof Error ? error.message : "failed";
          return {
            status: 400,
            body: {
              error:
                code === "attachment_too_large"
                  ? "File is too large"
                  : "Failed to save attachment",
            },
          };
        }
      },
    },
    {
      documentationFeedback: "tickets.documentationFeedback",
      list: "tickets.list",
      create: "tickets.create",
      get: "tickets.get",
      reply: "tickets.reply",
      retryMessage: "tickets.retryMessage",
      takeOver: "tickets.takeOver",
      update: "tickets.update",
      runToolCall: "tickets.runToolCall",
      dismissToolCall: "tickets.dismissToolCall",
      presignAttachment: "tickets.presignAttachment",
      completeAttachment: "tickets.completeAttachment",
    },
  ),
);

createExpressEndpoints(contract.tickets, impl, router);

export default router;
