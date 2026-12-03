import { eq } from "drizzle-orm";
import {
  DEFAULT_CHATBOT_WIDGET_STYLE,
  MAX_STARTER_QUESTIONS,
  MAX_STARTER_QUESTION_LENGTH,
  chatbotWidgetStyleSchema,
  chatbotWidgetVariantSchema,
  type ChatbotWidgetStyle,
  type ChatbotWidgetVariant,
} from "@frontlit/api-contract";
import { db } from "../db/client";
import { invalidateSiteCache, siteTags } from "../services/site-cache";
import { chatbotSettings, type ChatbotWidgetStyleRow } from "../db/schema";

export type ChatbotSettingsRow = typeof chatbotSettings.$inferSelect;

export function normalizeWidgetStyle(raw: unknown): ChatbotWidgetStyle {
  const parsed = chatbotWidgetStyleSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_CHATBOT_WIDGET_STYLE;
}

export function normalizeVariant(raw: unknown): ChatbotWidgetVariant {
  const parsed = chatbotWidgetVariantSchema.safeParse(raw);
  return parsed.success ? parsed.data : "bubble";
}

/** Trimmed, non-blank, at most three, each at most 120 characters. */
export function normalizeStarterQuestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, MAX_STARTER_QUESTION_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_STARTER_QUESTIONS);
}

/** Shape returned to routes/MCP — style always fully defaulted. */
export type NormalizedChatbotSettings = Omit<
  ChatbotSettingsRow,
  "variant" | "widgetStyle"
> & {
  variant: ChatbotWidgetVariant;
  widgetStyle: ChatbotWidgetStyle;
};

function normalize(row: ChatbotSettingsRow): NormalizedChatbotSettings {
  return {
    ...row,
    variant: normalizeVariant(row.variant),
    widgetStyle: normalizeWidgetStyle(row.widgetStyle),
    starterQuestions: normalizeStarterQuestions(row.starterQuestions),
  };
}

export async function getChatbotSettings(
  teamId: string,
): Promise<NormalizedChatbotSettings> {
  const existing = await db.query.chatbotSettings.findFirst({
    where: eq(chatbotSettings.teamId, teamId),
  });
  if (existing) return normalize(existing);

  // Settings are created lazily on first read, defaulting to disabled —
  // no dashboard visit is needed before a team can query its own defaults.
  const [created] = await db.insert(chatbotSettings).values({ teamId }).returning();
  return normalize(created);
}

export async function updateChatbotSettings(
  teamId: string,
  patch: Partial<{
    enabled: boolean;
    name: string;
    greeting: string;
    /** `null` clears the override so the public widget uses the site theme primary. */
    accentColor: string | null;
    escalationEnabled: boolean;
    variant: ChatbotWidgetVariant;
    widgetStyle: Partial<ChatbotWidgetStyleRow>;
    starterQuestions: string[];
  }>,
): Promise<NormalizedChatbotSettings> {
  const existing = await getChatbotSettings(teamId);
  const nextStyle =
    patch.widgetStyle === undefined
      ? existing.widgetStyle
      : normalizeWidgetStyle({
          ...existing.widgetStyle,
          ...patch.widgetStyle,
        });

  const [updated] = await db
    .update(chatbotSettings)
    .set({
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.greeting !== undefined ? { greeting: patch.greeting } : {}),
      ...(patch.accentColor !== undefined ? { accentColor: patch.accentColor } : {}),
      ...(patch.escalationEnabled !== undefined
        ? { escalationEnabled: patch.escalationEnabled }
        : {}),
      ...(patch.variant !== undefined ? { variant: patch.variant } : {}),
      ...(patch.starterQuestions !== undefined
        ? { starterQuestions: normalizeStarterQuestions(patch.starterQuestions) }
        : {}),
      widgetStyle: nextStyle,
      updatedAt: new Date(),
    })
    .where(eq(chatbotSettings.id, existing.id))
    .returning();
  // Every public page mounts the widget from these settings.
  await invalidateSiteCache(teamId, (publicTeamId) => [siteTags.shell(publicTeamId)]);
  return normalize(updated);
}
