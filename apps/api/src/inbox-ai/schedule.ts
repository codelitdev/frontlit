import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import type { Channel } from "@frontlit/api-contract";
import { inboxAiRuns } from "../db/schema";

export async function enqueueInboxAiRun(input: {
  teamId: string;
  ticketDbId: string;
  triggerMessageId: string;
  channel: Channel;
}): Promise<string> {
  try {
    const [run] = await db
      .insert(inboxAiRuns)
      .values({
        teamId: input.teamId,
        ticketId: input.ticketDbId,
        triggerMessageId: input.triggerMessageId,
        channel: input.channel,
        status: "queued",
      })
      .returning();
    return run.id;
  } catch {
    const existing = await db.query.inboxAiRuns.findFirst({
      where: and(
        eq(inboxAiRuns.ticketId, input.ticketDbId),
        eq(inboxAiRuns.triggerMessageId, input.triggerMessageId),
      ),
    });
    return existing?.id ?? "";
  }
}
