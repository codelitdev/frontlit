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

export const channelConnectionSchema = z.object({
  connectionId: z.string(),
  channel: channelSchema,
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
  /** The docs sections a channel's `contentScope` can choose from. */
  docSections: z.array(z.object({ sectionId: z.string(), name: z.string() })),
});

export const updateChannelBodySchema = z.object({
  autoReply: z.boolean().optional(),
  escalateOnVisitorRequest: z.boolean().optional(),
  escalateWhenUnsure: z.boolean().optional(),
  escalateTopics: z.array(z.string()).optional(),
  escalateAfterBotTurns: z.number().int().nullable().optional(),
  contentScope: contentScopeSchema.nullable().optional(),
});
