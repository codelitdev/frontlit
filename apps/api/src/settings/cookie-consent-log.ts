import { isIP } from "node:net";
import {
  canonicalDocsLocale,
  COOKIE_CATEGORIES,
  type CookieCategory,
  type CookieConsentRecord,
  type OptionalCookieCategory,
  type RecordCookieConsentBody,
} from "@frontlit/api-contract";
import { and, asc, count, desc, eq, inArray, lt, type SQL } from "drizzle-orm";
import { db } from "../db/client";
import { cookieConsentLog, cookieConsentRevisions } from "../db/schema";

/**
 * The consent log (docs/cookie-consent.md §10), ported from CourseLit: one
 * row per banner decision a visitor of a team's site made, so the team can
 * show that the visitor consented (GDPR Art. 7(1)). Visitors are anonymous;
 * the random id in their consent cookie is all that ties entries together.
 */

/** Log entries are deleted this many months after they were made (CookieHub). */
export const COOKIE_CONSENT_RETENTION_MONTHS = 12;
/** Decisions one address may record per site in the window (CourseLit). */
export const COOKIE_CONSENT_RATE_LIMIT = 30;
export const COOKIE_CONSENT_RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_USER_AGENT_LENGTH = 512;

export class CookieConsentRecordError extends Error {
  constructor(
    readonly code:
      | "UNKNOWN_REVISION"
      | "CATEGORIES_DO_NOT_MATCH_ACTION"
      | "UNKNOWN_LOCALE",
    message: string,
  ) {
    super(message);
  }
}

function expandIpv6(address: string): number[] | null {
  let text = address.toLowerCase();
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  // An embedded IPv4 tail (::ffff:1.2.3.4) becomes two groups.
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4) {
    const parts = v4[1]!.split(".").map(Number);
    text = `${text.slice(0, -v4[1]!.length)}${((parts[0]! << 8) | parts[1]!).toString(16)}:${((parts[2]! << 8) | parts[3]!).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [
    ...head,
    ...Array(halves.length === 2 ? missing : 0).fill("0"),
    ...tail,
  ];
  const numbers = groups.map((group) => Number.parseInt(group, 16));
  return numbers.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff) ? null : numbers;
}

/**
 * The address with its host part removed, as Cookiebot stores it: the last
 * 16 bits of IPv4 (`203.0.113.7` → `203.0.0.0`) and the last 96 bits of IPv6
 * (`2001:db8:85a3::7` → `2001:db8::`). An IPv4-mapped IPv6 address is
 * treated as IPv4. Null for anything that isn't an IP address.
 */
export function anonymizeIp(raw: string | null | undefined): string | null {
  const address = raw?.trim();
  if (!address) return null;
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".");
    return `${a}.${b}.0.0`;
  }
  if (version !== 6) return null;
  const groups = expandIpv6(address);
  if (!groups) return null;
  const mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (mapped) return `${groups[6]! >> 8}.${groups[6]! & 0xff}.0.0`;
  return `${groups[0]!.toString(16)}:${groups[1]!.toString(16)}::`;
}

/** The user agent as stored: trimmed and cut to 512 characters. */
export function truncateUserAgent(raw: string | null | undefined): string | null {
  return raw?.trim().slice(0, MAX_USER_AGENT_LENGTH) || null;
}

/** The accepted categories as stored: `necessary` first, our order, no repeats. */
export function normalizeConsentCategories(
  categories: readonly CookieCategory[],
): CookieCategory[] {
  const accepted = new Set<CookieCategory>(["necessary", ...categories]);
  return COOKIE_CATEGORIES.filter((category) => accepted.has(category));
}

/**
 * Whether the decision matches its action: rejecting all accepts nothing
 * optional, and accepting all accepts every category the banner listed.
 */
export function consentDecisionIsConsistent(
  decision: { action: RecordCookieConsentBody["action"]; categories: CookieCategory[] },
  listed: readonly OptionalCookieCategory[],
): boolean {
  if (decision.action === "reject_all") {
    return decision.categories.every((category) => category === "necessary");
  }
  if (decision.action === "accept_all") {
    return listed.every((category) => decision.categories.includes(category));
  }
  return true;
}

/**
 * Records one banner decision. The revision must be one the team's banner
 * really had, and the language one it was shown in. The address is
 * anonymized before it is stored. Rate limiting is the route's job.
 */
export async function recordCookieConsent(input: {
  teamId: string;
  body: RecordCookieConsentBody;
  clientIp: string | null;
  userAgent: string | null;
}): Promise<void> {
  const [revision] = await db
    .select({ snapshot: cookieConsentRevisions.snapshot })
    .from(cookieConsentRevisions)
    .where(
      and(
        eq(cookieConsentRevisions.teamId, input.teamId),
        eq(cookieConsentRevisions.revision, input.body.revision),
      ),
    )
    .limit(1);
  if (!revision) {
    throw new CookieConsentRecordError(
      "UNKNOWN_REVISION",
      "This banner revision doesn't exist for the site.",
    );
  }
  const categories = normalizeConsentCategories(input.body.categories);
  if (
    !consentDecisionIsConsistent(
      { action: input.body.action, categories },
      revision.snapshot.categories,
    )
  ) {
    throw new CookieConsentRecordError(
      "CATEGORIES_DO_NOT_MATCH_ACTION",
      "The accepted categories don't match the action.",
    );
  }
  let locale: string | null = null;
  if (input.body.locale !== undefined) {
    locale = canonicalDocsLocale(input.body.locale);
    if (
      !locale ||
      !revision.snapshot.languages.some((item) => item.locale === locale)
    ) {
      throw new CookieConsentRecordError(
        "UNKNOWN_LOCALE",
        "The banner wasn't shown in this language at this revision.",
      );
    }
  }
  await db.insert(cookieConsentLog).values({
    teamId: input.teamId,
    consentId: input.body.consentId,
    revision: input.body.revision,
    categories,
    action: input.body.action,
    locale,
    anonymizedIp: anonymizeIp(input.clientIp),
    userAgent: truncateUserAgent(input.userAgent),
  });
}

/**
 * The team's decisions with what the banner showed for each, newest first:
 * one visitor's when `consentId` is given, else the most recent. `offset`
 * is a 1-based page number, as in the other list operations.
 */
export async function listCookieConsents(input: {
  teamId: string;
  consentId?: string;
  offset?: number;
  itemsPerPage?: number;
}): Promise<{ items: CookieConsentRecord[]; total: number }> {
  const itemsPerPage = Math.min(Math.max(input.itemsPerPage ?? 20, 1), 100);
  const page = Math.max(input.offset ?? 1, 1);
  const conditions: SQL[] = [eq(cookieConsentLog.teamId, input.teamId)];
  const consentId = input.consentId?.trim();
  if (consentId) conditions.push(eq(cookieConsentLog.consentId, consentId));
  const where = and(...conditions);
  const [rows, [totals]] = await Promise.all([
    db
      .select({ entry: cookieConsentLog, snapshot: cookieConsentRevisions.snapshot })
      .from(cookieConsentLog)
      .leftJoin(
        cookieConsentRevisions,
        and(
          eq(cookieConsentRevisions.teamId, cookieConsentLog.teamId),
          eq(cookieConsentRevisions.revision, cookieConsentLog.revision),
        ),
      )
      .where(where)
      .orderBy(desc(cookieConsentLog.createdAt), desc(cookieConsentLog.id))
      .limit(itemsPerPage)
      .offset((page - 1) * itemsPerPage),
    db.select({ total: count() }).from(cookieConsentLog).where(where),
  ]);
  return {
    items: rows.map(({ entry, snapshot }) => ({
      id: entry.id,
      consentId: entry.consentId,
      revision: entry.revision,
      categories: entry.categories,
      action: entry.action,
      locale: entry.locale,
      anonymizedIp: entry.anonymizedIp,
      userAgent: entry.userAgent,
      recordedAt: entry.createdAt.toISOString(),
      shown: snapshot ?? null,
    })),
    total: Number(totals?.total ?? 0),
  };
}

/** The moment before which log entries are deleted. */
export function cookieConsentRetentionCutoff(now: Date): Date {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - COOKIE_CONSENT_RETENTION_MONTHS);
  return cutoff;
}

/**
 * Retention (hourly maintenance): deletes log entries 12 months after they
 * were made, one bounded batch per call like the other maintenance jobs.
 * Revision snapshots stay: they are small, and the current one must.
 */
export async function deleteExpiredCookieConsents(
  now = new Date(),
  limit = 500,
): Promise<number> {
  const candidates = await db
    .select({ id: cookieConsentLog.id })
    .from(cookieConsentLog)
    .where(lt(cookieConsentLog.createdAt, cookieConsentRetentionCutoff(now)))
    .orderBy(asc(cookieConsentLog.createdAt))
    .limit(Math.min(Math.max(limit, 1), 500));
  if (candidates.length === 0) return 0;
  const deleted = await db
    .delete(cookieConsentLog)
    .where(
      inArray(
        cookieConsentLog.id,
        candidates.map((candidate) => candidate.id),
      ),
    )
    .returning({ id: cookieConsentLog.id });
  return deleted.length;
}
