import type { CookieConsentRecord } from "@frontlit/api-contract";
import { docsLocaleName } from "@frontlit/api-contract";
import { CATEGORY_LABELS } from "@/lib/cookie-consent";

/** A consent ID as visitors find it in their consent cookie: trimmed, and
 * only when it looks like one (a UUID). */
export function normalizeConsentId(value: string): string | null {
  const id = value.trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
    ? id
    : null;
}

const ACTION_LABELS: Record<CookieConsentRecord["action"], string> = {
  accept_all: "Accepted all",
  reject_all: "Rejected all",
  custom: "Chose categories",
};

/** One logged decision, in words for the owner. */
export function describeConsentRecord(record: CookieConsentRecord) {
  return {
    action: ACTION_LABELS[record.action],
    categories: record.categories.map((id) => CATEGORY_LABELS[id]).join(", "),
    language: record.locale ? docsLocaleName(record.locale) : null,
    recordedAt: new Date(record.recordedAt).toLocaleString(),
  };
}
