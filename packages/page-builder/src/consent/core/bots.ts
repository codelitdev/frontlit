// CookieConsent's `hideFromBots` check.
const BOT_PATTERN = /bot|crawl|spider|slurp|teoma/i;

/** Whether `userAgent` belongs to a crawler, which gets no banner. */
export function isBot(userAgent: string | null | undefined): boolean {
  return Boolean(userAgent && BOT_PATTERN.test(userAgent));
}
