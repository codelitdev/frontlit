import type { Channel, ChannelOptions } from "@frontlit/api-contract";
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
    /** The app's channel the thread is in. */
    channelId: string | null;
    conversationId: string;
    /** Names a thread that `send` has to open. */
    subject: string;
    text: string;
    /** The same for every attempt, so the app can drop a repeat. */
    nonce: string;
  }): Promise<{ externalMessageId: string }>;
  /** Shows "typing" in the thread for a few seconds, opening it like `send`. */
  showTyping(input: {
    channelId: string | null;
    conversationId: string;
    subject: string;
  }): Promise<void>;
  /** What a teammate can choose from for this connection. */
  options(connection: ChannelConnection): Promise<ChannelOptions>;
  /** Leaves the server. Best effort: the team may have removed us already. */
  leave(connection: ChannelConnection): Promise<void>;
}

/** Chat apps this server can post to, added at startup. */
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
