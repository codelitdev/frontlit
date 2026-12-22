import { z } from "zod";

/** Where support conversations happen (docs/support-channels.md). */
export const channelSchema = z.enum(["web", "email", "discord"]);
export type Channel = z.infer<typeof channelSchema>;

/** Published content other than docs pages that AI can answer from. */
export const contentScopeKindSchema = z.enum([
  "page",
  "blog",
  "changelog",
  "api-operation",
]);
export type ContentScopeKind = z.infer<typeof contentScopeKindSchema>;

/** The published content a channel's AI answers from (§6.1). */
export const contentScopeSchema = z.object({
  docSectionIds: z.array(z.string()).max(200),
  /** Docs pages that aren't in any section. */
  unsectionedDocs: z.boolean(),
  kinds: z.array(contentScopeKindSchema),
});
export type ContentScope = z.infer<typeof contentScopeSchema>;

/** `error`: the chat app no longer lets us in, e.g. the bot was removed. */
export const channelStatusSchema = z.enum([
  "active",
  "paused",
  "error",
  "disconnected",
]);
export type ChannelStatus = z.infer<typeof channelStatusSchema>;

export const channelConnectionSchema = z.object({
  connectionId: z.string(),
  channel: channelSchema,
  status: channelStatusSchema,
  /** The connected server's name. Null for Web and Email. */
  name: z.string().nullable(),
  /** The chat app channels the bot listens in. */
  listensIn: z.array(z.object({ id: z.string(), name: z.string() })),
  /** The chat app roles whose members are teammates. */
  staffRoleIds: z.array(z.string()),
  autoReply: z.boolean(),
  escalateOnVisitorRequest: z.boolean(),
  escalateWhenUnsure: z.boolean(),
  escalateTopics: z.array(z.string()),
  escalateAfterBotTurns: z.number().int().nullable(),
  /** Null means everything published. */
  contentScope: contentScopeSchema.nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const channelsSchema = z.object({
  aiConfigured: z.boolean(),
  items: z.array(channelConnectionSchema),
  /** Chat apps that can be connected on this server. */
  connectable: z.array(channelSchema),
  /** The docs sections a channel's `contentScope` can choose from. */
  docSections: z.array(z.object({ sectionId: z.string(), name: z.string() })),
});

export const updateChannelBodySchema = z.object({
  /** Chat apps only: pause it, or start it again. */
  status: z.enum(["active", "paused"]).optional(),
  /** Chat apps only. */
  listensInIds: z.array(z.string()).max(100).optional(),
  staffRoleIds: z.array(z.string()).max(100).optional(),
  autoReply: z.boolean().optional(),
  escalateOnVisitorRequest: z.boolean().optional(),
  escalateWhenUnsure: z.boolean().optional(),
  escalateTopics: z.array(z.string()).optional(),
  escalateAfterBotTurns: z.number().int().nullable().optional(),
  contentScope: contentScopeSchema.nullable().optional(),
});

/** What a connected chat app server has to choose from. */
export const channelOptionsSchema = z.object({
  channels: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.enum(["text", "forum"]),
      /** The category it's listed under. */
      group: z.string().nullable(),
      /** What the bot isn't allowed to do there. Empty when it can work. */
      missingPermissions: z.array(z.string()),
    }),
  ),
  roles: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type ChannelOptions = z.infer<typeof channelOptionsSchema>;

export const connectDiscordBodySchema = z.object({
  code: z.string().min(1).max(1024),
  state: z.string().min(1).max(1024),
});
