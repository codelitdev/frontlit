import { describe, expect, it } from "vitest";
import type { CookieConsentRecord } from "@frontlit/api-contract";
import { describeConsentRecord, normalizeConsentId } from "./consent-lookup";

describe("consent lookup", () => {
  it("accepts consent IDs as they appear in the cookie", () => {
    expect(normalizeConsentId(" 8F14E45F-CEEA-4E67-A3D5-1B2C3D4E5F60 ")).toBe(
      "8f14e45f-ceea-4e67-a3d5-1b2c3d4e5f60",
    );
    expect(normalizeConsentId("")).toBeNull();
    expect(normalizeConsentId("not-an-id")).toBeNull();
  });

  it("describes a decision in words", () => {
    const record: CookieConsentRecord = {
      id: "1",
      consentId: "8f14e45f-ceea-4e67-a3d5-1b2c3d4e5f60",
      revision: 2,
      categories: ["necessary", "analytics"],
      action: "custom",
      locale: "fr",
      anonymizedIp: "203.0.0.0",
      userAgent: "Mozilla/5.0",
      recordedAt: "2026-12-05T10:00:00.000Z",
      shown: null,
    };
    expect(describeConsentRecord(record)).toMatchObject({
      action: "Chose categories",
      categories: "Necessary, Analytics",
      language: "Français",
    });
    expect(
      describeConsentRecord({ ...record, action: "reject_all", locale: null }),
    ).toMatchObject({ action: "Rejected all", language: null });
  });
});
