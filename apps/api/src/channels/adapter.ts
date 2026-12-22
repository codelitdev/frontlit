import type { Channel } from "@frontlit/api-contract";
import type { ChannelConnection } from "./connections";

/** What is specific to one chat app (docs/support-channels.md §7.2). Tickets,
 * AI and permissions never appear in an adapter. */
export interface ChannelAdapter {
  /** The app's limit for one message, in characters. */
  maxLength: number;
  /** Posts Markdown to the thread, with mentions disabled. Throws a
   * `ChannelSendError` when the app refuses it. */
  send(input: {
    connection: ChannelConnection;
    conversationId: string;
    text: string;
    /** The same for every attempt, so the app can drop a repeat. */
    nonce: string;
  }): Promise<{ externalMessageId: string }>;
}

/** Chat apps this server can post to. */
export const channelAdapters: Partial<Record<Channel, ChannelAdapter>> = {};

export class ChannelSendError extends Error {
  constructor(
    message: string,
    /** `rejected`: this message can't be posted, e.g. the thread is gone.
     * `access_lost`: nothing can, e.g. the bot was removed. */
    public readonly kind: "retry" | "rejected" | "access_lost",
    /** How long the app asked us to wait. */
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ChannelSendError";
  }
}
