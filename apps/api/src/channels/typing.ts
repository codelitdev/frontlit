import type { tickets } from "../db/schema";
import { logger } from "../services/log";
import { channelAdapters } from "./adapter";

/** Discord shows "typing" for 10 seconds, or until the bot posts. */
const REPEAT_MS = 8_000;

type TypingTicket = Pick<
  typeof tickets.$inferSelect,
  "channel" | "externalConversationId" | "externalChannelId" | "subject"
>;

/** Shows that an answer is on its way, where the chat app can. It never
 * fails: the answer matters more. */
export async function showTyping(ticket: TypingTicket): Promise<void> {
  if (!ticket.externalConversationId) return;
  try {
    await channelAdapters[ticket.channel]?.showTyping({
      channelId: ticket.externalChannelId,
      conversationId: ticket.externalConversationId,
      subject: ticket.subject,
    });
  } catch (error) {
    logger.debug(
      { error: error instanceof Error ? error.message : String(error) },
      "Typing not shown",
    );
  }
}

/** Shows typing for as long as `work` takes. */
export async function typingDuring<T>(
  ticket: TypingTicket,
  work: () => Promise<T>,
): Promise<T> {
  void showTyping(ticket);
  const timer = setInterval(() => void showTyping(ticket), REPEAT_MS);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}
