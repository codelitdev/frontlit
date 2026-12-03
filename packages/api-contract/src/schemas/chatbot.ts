import { z } from "zod";

/** Floating launcher style on the public site (architecture.md §7.3). */
export const chatbotWidgetVariantSchema = z.enum(["bubble", "text_input"]);
export type ChatbotWidgetVariant = z.infer<typeof chatbotWidgetVariantSchema>;

/**
 * Visual knobs for the public launcher. Bubble fields apply when
 * `variant === "bubble"`; input fields when `variant === "text_input"`.
 * All keys are optional on write; reads always return a fully-defaulted object.
 */
export const chatbotWidgetStyleSchema = z.object({
  /** Bubble launcher shape. */
  bubbleShape: z.enum(["circle", "rounded", "square"]).default("circle"),
  /** Icon drawn inside the bubble. */
  bubbleIcon: z.enum(["chat", "message", "sparkles", "bot", "help"]).default("chat"),
  /** Bubble diameter. */
  bubbleSize: z.enum(["sm", "md", "lg"]).default("md"),
  /** Corner radius of the text-input launcher. */
  inputRadius: z.enum(["none", "sm", "md", "lg", "full"]).default("full"),
  /** Placeholder shown in the text-input launcher. */
  inputPlaceholder: z.string().max(80).nullable().optional().default(null),
  /** Width of the text-input launcher. */
  inputWidth: z.enum(["sm", "md", "lg"]).default("md"),
});
export type ChatbotWidgetStyle = z.infer<typeof chatbotWidgetStyleSchema>;

export const DEFAULT_CHATBOT_WIDGET_STYLE: ChatbotWidgetStyle =
  chatbotWidgetStyleSchema.parse({});

/** Partial style patch accepted on update — missing keys keep previous values. */
export const chatbotWidgetStylePatchSchema = chatbotWidgetStyleSchema.partial();

/** At most this many starter questions, each at most this long. */
export const MAX_STARTER_QUESTIONS = 3;
export const MAX_STARTER_QUESTION_LENGTH = 120;

/** Questions the team wrote for a new conversation. Blank entries (an empty
 * input on the settings page) are allowed here and dropped on save. */
export const starterQuestionsInputSchema = z
  .array(z.string().trim().max(MAX_STARTER_QUESTION_LENGTH))
  .max(MAX_STARTER_QUESTIONS);

export const chatbotSettingsSchema = z.object({
  enabled: z.boolean(),
  name: z.string(),
  greeting: z.string().nullable().optional(),
  accentColor: z.string().nullable().optional(),
  /** Offer "talk to a human" (creates a help-desk ticket, §11.3) when the
   * bot can't answer. Independent of `enabled`. */
  escalationEnabled: z.boolean(),
  /** Public launcher chrome: floating bubble button vs text-input bar. */
  variant: chatbotWidgetVariantSchema,
  /** Style knobs for the selected variant. */
  widgetStyle: chatbotWidgetStyleSchema,
  /** Shown as buttons on a new conversation; clicking one sends it. */
  starterQuestions: z.array(z.string()),
  /** What the embed snippet needs (docs/embedded-support.md §6.3): the
   * team's public ID and this environment's widget host. Read-only. */
  embed: z.object({ teamId: z.string(), origin: z.string() }).optional(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const updateChatbotSettingsBodySchema = z.object({
  enabled: z.boolean().optional(),
  name: z.string().optional(),
  greeting: z.string().optional(),
  /** Pass `null` to clear and fall back to the site theme primary. */
  accentColor: z.string().nullable().optional(),
  escalationEnabled: z.boolean().optional(),
  variant: chatbotWidgetVariantSchema.optional(),
  widgetStyle: chatbotWidgetStylePatchSchema.optional(),
  starterQuestions: starterQuestionsInputSchema.optional(),
});

export const chatSourceSchema = z.object({
  revisionId: z.string().optional(),
  publicationId: z.string().nullable().optional(),
  policyEpoch: z.number().optional(),
  evidenceId: z.string().optional(),
  url: z.string().optional(),
  documentId: z.string(),
  slug: z.string(),
  title: z.string().nullable(),
  anchor: z.string().nullable(),
  kind: z.enum(["blog", "doc", "changelog", "page", "api-operation"]).optional(),
});

/** What `apps/sites` needs to decide whether to mount the floating widget
 * and how to skin it (architecture.md §7.3) — never the escalation flag or
 * timestamps, which are workspace-only concerns. */
export const publicChatbotSettingsSchema = z.object({
  enabled: z.boolean(),
  name: z.string(),
  greeting: z.string().nullable(),
  accentColor: z.string().nullable(),
  variant: chatbotWidgetVariantSchema,
  widgetStyle: chatbotWidgetStyleSchema,
  starterQuestions: z.array(z.string()),
  /** The chatbot channel's AI auto-reply is on, so the widget can say
   * answers come from AI. */
  aiAnswers: z.boolean(),
});

export const chatRequestBodySchema = z
  .object({
    message: z.string().trim().max(4000).optional().default(""),
    /** Returned by the first response. Supplying both values appends the
     * message to the same persisted chatbot conversation. */
    conversationId: z.string().optional(),
    conversationToken: z.string().optional(),
    /** An in-app support session token (docs/embedded-support.md §6.2).
     * Without a conversation, the first message starts the requester's
     * ticket from the session, or continues their open one. */
    sessionToken: z.string().optional(),
    attachmentIds: z.array(z.string().min(1)).max(5).optional(),
  })
  .refine(
    (value) => Boolean(value.conversationId) === Boolean(value.conversationToken),
    {
      message: "conversationId and conversationToken must be provided together",
    },
  )
  .refine(
    (value) => Boolean(value.message?.trim()) || Boolean(value.attachmentIds?.length),
    { message: "A message or at least one attachment is required" },
  );

export const chatAttachmentPresignBodySchema = z
  .object({
    conversationId: z.string().optional(),
    conversationToken: z.string().optional(),
    /** Same as on the chat body: a file sent first starts the session's
     * ticket. */
    sessionToken: z.string().optional(),
  })
  .refine(
    (value) => Boolean(value.conversationId) === Boolean(value.conversationToken),
    {
      message: "conversationId and conversationToken must be provided together",
    },
  );

export const chatAttachmentCompleteBodySchema = z.object({
  conversationId: z.string().min(1),
  conversationToken: z.string().min(1),
  mediaLitId: z.string().min(1),
  fileName: z.string().min(1).max(255).optional(),
  mimeType: z.string().max(200).optional(),
  size: z.number().int().nonnegative().optional(),
});

export const chatOutcomeSchema = z.enum(["answered", "human_only", "escalated"]);

/** A visitor's thumbs up/down on one bot answer in their conversation. */
export const chatFeedbackBodySchema = z
  .object({
    conversationId: z.string().min(1),
    conversationToken: z.string().min(1),
    messageId: z.string().min(1),
    rating: z.enum(["up", "down"]),
  })
  .strict();

export const chatFeedbackResponseSchema = z.object({
  messageId: z.string(),
  feedback: z.enum(["up", "down"]),
});

export const chatResponseSchema = z.object({
  outcome: chatOutcomeSchema,
  answer: z.string().nullable(),
  /** `answer` as rich text (TipTap JSON), as it is saved in the thread. */
  answerContent: z.unknown().nullable().optional(),
  sources: z.array(chatSourceSchema),
  conversationId: z.string(),
  /** Opaque capability used by the visitor widget to read agent replies
   * without requiring an account. */
  conversationToken: z.string(),
  /** Deprecated compatibility field: true only when outcome is escalated. */
  escalate: z.boolean(),
});
