export const VISITOR_HANDOFF_PHRASES = [
  "talk to a person",
  "talk to a human",
  "speak to a person",
  "speak to a human",
  "connect me to a person",
  "connect me to a human",
  "connect me to a teammate",
  "connect me to an agent",
  "connect me",
  "transfer me",
  "human",
  "agent",
] as const;

export const MAX_HISTORY_MESSAGES = 20;
export const MAX_MESSAGE_CHARS = 4_000;
/** Newer models think before they answer, and thinking counts towards this. */
export const MAX_OUTPUT_TOKENS = 1500;
export const MODEL_STEPS = 4;
/** How long a whole reply may take: while someone waits, or from the queue. */
export const CHAT_PROVIDER_TIMEOUT_MS = 20_000;
export const TICKET_PROVIDER_TIMEOUT_MS = 30_000;
/** The same with connected tools (docs/mcp-connections.md §9). */
export const MODEL_STEPS_WITH_TOOLS = 6;
export const CHAT_TIMEOUT_WITH_TOOLS_MS = 40_000;
export const TICKET_TIMEOUT_WITH_TOOLS_MS = 60_000;
export const MAX_LOOKUPS = 6;
/** Actions the AI does itself: in one reply, and in one channel. Beyond that a
 * teammate decides. */
export const MAX_OWN_ACTIONS = 2;
export const OWN_ACTIONS_PER_CHANNEL = { windowMs: 60 * 60_000, max: 30 };
export const TICKET_PROVIDER_RETRIES = 2;
export const RETRY_DELAY_MS = 15_000;
/** AI replies in chat apps, where anyone can ask (support-channels.md §10). */
export const REPLIES_PER_PERSON = { windowMs: 10 * 60_000, max: 10 };
export const REPLIES_PER_CONNECTION = { windowMs: 60 * 60_000, max: 60 };
export const GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_DAILY_TOKEN_BUDGET = 100_000;

export function inboxAiEnabled(): boolean {
  const raw = process.env.INBOX_AI_ENABLED;
  if (raw === undefined) return true;
  return raw !== "false" && raw !== "0";
}

export function dailyTokenBudget(): number {
  const raw = Number(process.env.INBOX_AI_DAILY_TOKEN_BUDGET);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_DAILY_TOKEN_BUDGET;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
