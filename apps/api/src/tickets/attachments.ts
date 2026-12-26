import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "../db/client";
import { ticketAttachments } from "../db/schema";
import {
  getMedia,
  getMediaUploadSignature,
  sealMedia,
  type MediaLitMedia,
} from "../media/service";
import { attachmentUploadGroup, withFreshLinks } from "./attachment-links";
import { generateTicketToken } from "./token";
import { seedLegacyGrant } from "../inbox-ai/grants";
import { tickets } from "../db/schema";
import { sessionTicketFields, type SupportSession } from "../support/sessions";
import { enqueueTicketContactSync } from "./queries";

export const ATTACHMENT_MAX_BYTES = 15 * 1024 * 1024;
export const ATTACHMENT_MAX_PER_MESSAGE = 5;

export async function signatureForTicketAttachments(teamId: string) {
  return getMediaUploadSignature(attachmentUploadGroup(teamId));
}

/** An empty chat ticket, for a file sent before any message. With an
 * in-app support session it carries the session's requester and context
 * and syncs the contact (docs/embedded-support.md §6.4). */
export async function createChatConversation(teamId: string, session?: SupportSession) {
  const { token, tokenHash } = generateTicketToken();
  const fields = session ? sessionTicketFields(session) : null;
  const [ticket] = await db
    .insert(tickets)
    .values({
      teamId,
      subject: "Chat conversation",
      requesterEmail: null,
      source: "chatbot",
      channel: "web",
      accessTokenHash: tokenHash,
      ...(fields ? { ...fields, requesterName: fields.requesterName ?? null } : {}),
    })
    .returning();
  await seedLegacyGrant(teamId, ticket.id, tokenHash);
  if (fields) {
    await enqueueTicketContactSync(teamId, {
      ...ticket,
      requesterEmail: fields.requesterEmail,
    });
  }
  return { ticket, token };
}

export function toPublicAttachment(row: typeof ticketAttachments.$inferSelect) {
  return {
    attachmentId: row.attachmentId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    size: row.size,
    url: row.url,
    thumbnailUrl: row.thumbnailUrl,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listAttachmentsForTicket(ticketDbId: string) {
  return db.query.ticketAttachments.findMany({
    where: eq(ticketAttachments.ticketId, ticketDbId),
  });
}

/** Whether a file was uploaded for this team's chats and isn't already on
 * another ticket. A file's ID is part of its link, so without this an expired
 * link could be turned into a working one by adding its file to a new chat. */
async function canAttach(
  file: MediaLitMedia,
  { teamId, ticketDbId }: { teamId: string; ticketDbId: string },
) {
  if (file.group !== attachmentUploadGroup(teamId)) return false;
  const elsewhere = await db.query.ticketAttachments.findFirst({
    where: and(
      eq(ticketAttachments.mediaLitId, file.mediaId),
      ne(ticketAttachments.ticketId, ticketDbId),
    ),
    columns: { id: true },
  });
  return !elsewhere;
}

export async function registerTicketAttachment(input: {
  teamId: string;
  ticketDbId: string;
  mediaLitId: string;
  fileName?: string;
  mimeType?: string;
  size?: number;
}) {
  let mediaLitId = input.mediaLitId;
  let fileName = input.fileName?.trim() || "file";
  let mimeType = input.mimeType?.trim() || "application/octet-stream";
  let size = input.size ?? 0;
  let url = "";
  let thumbnailUrl: string | null = null;
  // Draft metadata from the browser is enough until send seals the file.
  const media = await getMedia(input.mediaLitId).catch(() => null);
  if (media) {
    if (!(await canAttach(media, input))) throw new Error("attachment_not_allowed");
    mediaLitId = media.mediaId || mediaLitId;
    fileName = media.originalFileName || fileName;
    mimeType = media.mimeType || mimeType;
    size = media.size || size;
    url = media.file || "";
    thumbnailUrl = media.thumbnail || null;
  }
  if (size > ATTACHMENT_MAX_BYTES) {
    throw new Error("attachment_too_large");
  }
  const [row] = await db
    .insert(ticketAttachments)
    .values({
      teamId: input.teamId,
      ticketId: input.ticketDbId,
      mediaLitId,
      url,
      thumbnailUrl,
      fileName,
      mimeType,
      size,
    })
    .returning();
  return row;
}

export async function attachFilesToMessage(input: {
  teamId: string;
  ticketDbId: string;
  messageDbId: string;
  attachmentIds: string[];
}) {
  const ids = [...new Set(input.attachmentIds)].slice(0, ATTACHMENT_MAX_PER_MESSAGE);
  if (ids.length === 0) return [];

  const drafts = await db.query.ticketAttachments.findMany({
    where: and(
      eq(ticketAttachments.teamId, input.teamId),
      eq(ticketAttachments.ticketId, input.ticketDbId),
      isNull(ticketAttachments.messageId),
      inArray(ticketAttachments.attachmentId, ids),
    ),
  });

  const sealedIds: string[] = [];
  for (const draft of drafts) {
    const sealed = await sealMedia(draft.mediaLitId);
    if (sealed.size > ATTACHMENT_MAX_BYTES) continue;
    if (!(await canAttach(sealed, input))) continue;
    await db
      .update(ticketAttachments)
      .set({
        mediaLitId: sealed.mediaId,
        url: sealed.file,
        thumbnailUrl: sealed.thumbnail || null,
        fileName: sealed.originalFileName || draft.fileName,
        mimeType: sealed.mimeType || draft.mimeType,
        size: sealed.size,
        messageId: input.messageDbId,
      })
      .where(eq(ticketAttachments.id, draft.id));
    sealedIds.push(draft.id);
  }

  if (sealedIds.length === 0) return [];
  return db.query.ticketAttachments.findMany({
    where: inArray(ticketAttachments.id, sealedIds),
  });
}

/** The files on a ticket's messages, with links that open. */
export async function attachmentsByMessage(ticketDbId: string) {
  const sent = (await listAttachmentsForTicket(ticketDbId)).filter(
    (row) => row.messageId,
  );
  const rows = await withFreshLinks(sent);
  const map = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!row.messageId) continue;
    const list = map.get(row.messageId) ?? [];
    list.push(row);
    map.set(row.messageId, list);
  }
  return map;
}
