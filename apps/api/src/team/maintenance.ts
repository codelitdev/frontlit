import { logger } from "../services/log";
import { deleteExpiredAuditEvents } from "./audit";
import { expirePendingInvitations } from "./membership";
import { deleteOldAutomationRuns } from "../mcp-connections/automations";
import { clearOldToolCalls } from "../mcp-connections/calls";
import { deleteExpiredCookieConsents } from "../settings/cookie-consent-log";

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;

/** The hourly maintenance pass: invitation expiry, audit retention, what
 * old tool calls returned, old automation runs, and the 12-month retention of site visitors'
 * cookie consent log. */
export async function runAuthorizationMaintenance(): Promise<{
  expiredInvitations: number;
  deletedAuditEvents: number;
  deletedCookieConsents: number;
  clearedToolCalls: number;
  deletedAutomationRuns: number;
}> {
  const now = new Date();
  const expiredInvitations = await expirePendingInvitations({ limit: 500 });
  const deletedAuditEvents = await deleteExpiredAuditEvents(now, 500);
  const deletedCookieConsents = await deleteExpiredCookieConsents(now, 500);
  const clearedToolCalls = await clearOldToolCalls(now);
  const deletedAutomationRuns = await deleteOldAutomationRuns(now);
  return {
    expiredInvitations,
    deletedAuditEvents,
    deletedCookieConsents,
    clearedToolCalls,
    deletedAutomationRuns,
  };
}

/** Runs one bounded batch per tick so cleanup cannot monopolize an API process.
 * Additional expired rows are picked up by later ticks or another instance. */
export function startAuthorizationMaintenance(
  intervalMs = DEFAULT_INTERVAL_MS,
): () => void {
  let stopped = false;

  async function tick() {
    if (stopped) return;
    try {
      const result = await runAuthorizationMaintenance();
      if (
        result.expiredInvitations ||
        result.deletedAuditEvents ||
        result.deletedCookieConsents ||
        result.clearedToolCalls ||
        result.deletedAutomationRuns
      ) {
        logger.info(result, "Authorization maintenance completed");
      }
    } catch (error) {
      logger.error(
        {
          error: error instanceof Error ? error.message : String(error),
        },
        "Authorization maintenance failed",
      );
    }
    if (!stopped) setTimeout(tick, intervalMs);
  }

  setTimeout(tick, Math.min(intervalMs, 30_000));
  return () => {
    stopped = true;
  };
}
