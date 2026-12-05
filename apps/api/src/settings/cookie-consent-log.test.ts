import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));

import { db as testDb } from "../db/client";
import { cookieConsentLog, cookieConsentRevisions, teams } from "../db/schema";
import { deleteTeam } from "../team/queries";
import { runAuthorizationMaintenance } from "../team/maintenance";
import { updateSiteLanguages } from "../site/languages";
import { updateTeamSettings } from "./queries";
import {
  anonymizeIp,
  consentDecisionIsConsistent,
  CookieConsentRecordError,
  cookieConsentRetentionCutoff,
  deleteExpiredCookieConsents,
  listCookieConsents,
  normalizeConsentCategories,
  recordCookieConsent,
  truncateUserAgent,
} from "./cookie-consent-log";

const GA = '<script src="https://www.googletagmanager.com/gtag/js"></script>';
const CONSENT_ID = "8f14e45f-ceea-4e67-a3d5-1b2c3d4e5f60";
const OTHER_ID = "1f0e3dad-9990-4345-b743-6a2b7c1d2e3f";

describe("anonymizeIp", () => {
  it("removes the last 16 bits of IPv4 and the last 96 bits of IPv6 (Cookiebot)", () => {
    expect(anonymizeIp("203.0.113.7")).toBe("203.0.0.0");
    expect(anonymizeIp(" 198.51.100.254 ")).toBe("198.51.0.0");
    expect(anonymizeIp("2001:db8:85a3::8a2e:370:7334")).toBe("2001:db8::");
    expect(anonymizeIp("2001:0db8:0000:0000:0000:0000:0000:0001")).toBe("2001:db8::");
    expect(anonymizeIp("fe80::1%eth0")).toBe("fe80:0::");
    // IPv4-mapped IPv6 is stored as IPv4.
    expect(anonymizeIp("::ffff:203.0.113.7")).toBe("203.0.0.0");
  });

  it("stores nothing for anything that isn't an address", () => {
    for (const value of [null, undefined, "", "unknown", "300.1.1.1", "not-an-ip"]) {
      expect(anonymizeIp(value)).toBeNull();
    }
  });
});

describe("decision rules", () => {
  it("stores necessary first, in banner order, without repeats", () => {
    expect(normalizeConsentCategories([])).toEqual(["necessary"]);
    expect(normalizeConsentCategories(["marketing", "analytics", "marketing"])).toEqual(
      ["necessary", "analytics", "marketing"],
    );
  });

  it("checks that the categories match the action", () => {
    const listed = ["analytics", "marketing"] as const;
    expect(
      consentDecisionIsConsistent(
        { action: "reject_all", categories: ["necessary"] },
        listed,
      ),
    ).toBe(true);
    expect(
      consentDecisionIsConsistent(
        { action: "reject_all", categories: ["necessary", "analytics"] },
        listed,
      ),
    ).toBe(false);
    expect(
      consentDecisionIsConsistent(
        { action: "accept_all", categories: ["necessary", "analytics"] },
        listed,
      ),
    ).toBe(false);
    expect(
      consentDecisionIsConsistent(
        { action: "accept_all", categories: ["necessary", "analytics", "marketing"] },
        listed,
      ),
    ).toBe(true);
    expect(
      consentDecisionIsConsistent(
        { action: "custom", categories: ["necessary"] },
        listed,
      ),
    ).toBe(true);
  });

  it("cuts long user agents and drops empty ones", () => {
    expect(truncateUserAgent("x".repeat(600))).toHaveLength(512);
    expect(truncateUserAgent("  ")).toBeNull();
    expect(truncateUserAgent(undefined)).toBeNull();
  });

  it("keeps entries for 12 months", () => {
    expect(
      cookieConsentRetentionCutoff(new Date("2026-12-05T10:00:00Z")).toISOString(),
    ).toBe("2025-12-05T10:00:00.000Z");
  });
});

describe("the consent log", () => {
  const db = testDb as unknown as TestDb;
  let teamId: string;

  beforeEach(async () => {
    teamId = (await seedTeam(db)).team.id;
    await updateSiteLanguages(teamId, { locales: ["fr"] });
    await updateTeamSettings(teamId, {
      codeSnippets: [
        { name: "Google Analytics", code: GA, location: "head", category: "analytics" },
        { name: "Ads", code: GA, location: "body", category: "marketing" },
      ],
    });
  });

  const record = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    recordCookieConsent({
      teamId,
      body: {
        consentId: CONSENT_ID,
        revision: 1,
        categories: ["analytics", "marketing"],
        action: "accept_all",
        ...body,
      } as never,
      clientIp: "203.0.113.7",
      userAgent: "Mozilla/5.0 Test",
      ...extra,
    });

  it("records a decision with its language, an anonymized address and the browser", async () => {
    await record({ locale: "fr" });
    const [entry] = await db
      .select()
      .from(cookieConsentLog)
      .where(eq(cookieConsentLog.teamId, teamId));
    expect(entry).toMatchObject({
      consentId: CONSENT_ID,
      revision: 1,
      categories: ["necessary", "analytics", "marketing"],
      action: "accept_all",
      locale: "fr",
      anonymizedIp: "203.0.0.0",
      userAgent: "Mozilla/5.0 Test",
    });
  });

  it("refuses unknown revisions, mismatched categories and languages the banner didn't have", async () => {
    const reasons: Array<[Record<string, unknown>, string]> = [
      [{ revision: 2 }, "UNKNOWN_REVISION"],
      [{ action: "reject_all" }, "CATEGORIES_DO_NOT_MATCH_ACTION"],
      [{ categories: ["analytics"] }, "CATEGORIES_DO_NOT_MATCH_ACTION"],
      [{ locale: "de" }, "UNKNOWN_LOCALE"],
      [{ locale: "xx" }, "UNKNOWN_LOCALE"],
    ];
    for (const [body, code] of reasons) {
      await expect(record(body)).rejects.toMatchObject({ code });
      await expect(record(body)).rejects.toBeInstanceOf(CookieConsentRecordError);
    }
    // Another team's revision doesn't count either.
    const other = (await seedTeam(db)).team.id;
    await expect(
      recordCookieConsent({
        teamId: other,
        body: {
          consentId: CONSENT_ID,
          revision: 1,
          categories: [],
          action: "reject_all",
        },
        clientIp: null,
        userAgent: null,
      }),
    ).rejects.toMatchObject({ code: "UNKNOWN_REVISION" });
    expect((await listCookieConsents({ teamId })).total).toBe(0);
    expect((await listCookieConsents({ teamId: other })).total).toBe(0);
  });

  it("lets the owner look decisions up by consent ID, newest first, with what was shown", async () => {
    await record({ action: "reject_all", categories: [] });
    await record({ action: "custom", categories: ["analytics"], locale: "fr" });
    await record({ consentId: OTHER_ID });
    // Changing the French text is a new revision, and a new decision on it.
    await updateTeamSettings(teamId, {
      cookieConsent: { localized: { fr: { title: "Témoins" } } },
    });
    await record({ revision: 2, locale: "fr" });

    const visitor = await listCookieConsents({ teamId, consentId: CONSENT_ID });
    expect(visitor.total).toBe(3);
    expect(
      visitor.items.map((item) => [item.revision, item.action, item.locale]),
    ).toEqual([
      [2, "accept_all", "fr"],
      [1, "custom", "fr"],
      [1, "reject_all", null],
    ]);
    expect(visitor.items[0]!.shown?.languages[1]).toMatchObject({
      locale: "fr",
      title: "Témoins",
    });
    expect(visitor.items[1]!.shown?.languages[1]).toMatchObject({
      locale: "fr",
      title: null,
    });
    expect(visitor.items[0]!.anonymizedIp).toBe("203.0.0.0");
    expect(typeof visitor.items[0]!.recordedAt).toBe("string");

    const all = await listCookieConsents({ teamId, itemsPerPage: 2, offset: 2 });
    expect(all.total).toBe(4);
    expect(all.items).toHaveLength(2);
    // Another team sees none of them.
    const other = (await seedTeam(db)).team.id;
    expect(
      (await listCookieConsents({ teamId: other, consentId: CONSENT_ID })).total,
    ).toBe(0);
  });

  it("deletes entries older than 12 months in the hourly maintenance", async () => {
    await record({});
    await record({ consentId: OTHER_ID });
    const old = new Date();
    old.setUTCMonth(old.getUTCMonth() - 13);
    await db
      .update(cookieConsentLog)
      .set({ createdAt: old })
      .where(
        and(
          eq(cookieConsentLog.teamId, teamId),
          eq(cookieConsentLog.consentId, OTHER_ID),
        ),
      );

    const result = await runAuthorizationMaintenance();
    expect(result.deletedCookieConsents).toBe(1);
    const left = await listCookieConsents({ teamId });
    expect(left.items.map((entry) => entry.consentId)).toEqual([CONSENT_ID]);
    expect(await deleteExpiredCookieConsents()).toBe(0);
  });

  it("goes with the team when the team is deleted", async () => {
    await record({});
    await deleteTeam(teamId);
    expect(await db.select().from(teams).where(eq(teams.id, teamId))).toHaveLength(0);
    expect(
      await db
        .select()
        .from(cookieConsentLog)
        .where(eq(cookieConsentLog.teamId, teamId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(cookieConsentRevisions)
        .where(eq(cookieConsentRevisions.teamId, teamId)),
    ).toHaveLength(0);
  });
});
