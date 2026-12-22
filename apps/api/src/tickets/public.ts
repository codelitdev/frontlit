import { omitInternal, serializeDates } from "../utils/public";

/** The columns of a ticket that no API returns. MCP clients fail the whole
 * call on a field its schema doesn't declare. */
export const INTERNAL_TICKET_COLUMNS = [
  "teamId",
  "accessTokenHash",
  "aiGeneration",
  "aiTriggerMessageId",
  "aiStopReason",
  "aiStoppedAt",
  "connectionId",
  "audience",
  "externalConversationId",
  "externalUrl",
] as const;

/** A ticket as teammates see it, over REST and MCP. */
export function toPublicTicket<T extends Record<string, unknown>>(ticket: T) {
  return serializeDates(omitInternal(ticket, ...INTERNAL_TICKET_COLUMNS));
}

export function toPublicMessage<T extends Record<string, unknown>>(message: T) {
  return serializeDates(
    omitInternal(
      message,
      "teamId",
      "ticketId",
      "externalMessageId",
      "externalAuthorId",
      "externalAuthorName",
    ),
  );
}
