import { CATEGORIES, type Category, sortCategories } from "./categories";

/** The visitor's decision, stored as URL-encoded JSON (CookieConsent's `cc_cookie` shape). */
export type ConsentCookie = {
  /** Accepted categories; always includes `necessary`. */
  categories: Category[];
  revision: number;
  consentId: string;
  /** First decision, ISO 8601. */
  consentTimestamp: string;
  /** Latest decision, ISO 8601. */
  lastConsentTimestamp: string;
};

/** CookieConsent's `expiresAfterDays` default. */
export const DEFAULT_EXPIRES_AFTER_DAYS = 182;

const DAY_MS = 24 * 60 * 60 * 1000;

export function serializeConsentCookie(cookie: ConsentCookie): string {
  return encodeURIComponent(
    JSON.stringify({
      categories: cookie.categories,
      revision: cookie.revision,
      consentId: cookie.consentId,
      consentTimestamp: cookie.consentTimestamp,
      lastConsentTimestamp: cookie.lastConsentTimestamp,
    }),
  );
}

const isTimestamp = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value));

/** The decision in a cookie value, or null when it is missing or malformed. */
export function parseConsentCookie(
  value: string | null | undefined,
): ConsentCookie | null {
  if (!value) return null;
  let data: Partial<Record<keyof ConsentCookie, unknown>> | null;
  try {
    data = JSON.parse(decodeURIComponent(value));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const { categories, revision, consentId, consentTimestamp, lastConsentTimestamp } =
    data;
  if (
    !Array.isArray(categories) ||
    typeof revision !== "number" ||
    !Number.isInteger(revision) ||
    typeof consentId !== "string" ||
    !consentId ||
    !isTimestamp(consentTimestamp) ||
    !isTimestamp(lastConsentTimestamp)
  ) {
    return null;
  }
  const known = categories.filter((id): id is Category =>
    CATEGORIES.includes(id as Category),
  );
  return {
    categories: sortCategories<Category>(["necessary", ...known]),
    revision,
    consentId,
    consentTimestamp,
    lastConsentTimestamp,
  };
}

/**
 * Whether a stored decision still counts: it was made for the current
 * `revision` and is younger than `expiresAfterDays`.
 */
export function isConsentValid(
  cookie: ConsentCookie | null | undefined,
  options: { revision: number; expiresAfterDays?: number; now?: Date },
): cookie is ConsentCookie {
  if (!cookie || cookie.revision !== options.revision) return false;
  const days = options.expiresAfterDays ?? DEFAULT_EXPIRES_AFTER_DAYS;
  const age =
    (options.now ?? new Date()).getTime() - Date.parse(cookie.lastConsentTimestamp);
  return age < days * DAY_MS;
}

/**
 * A `document.cookie` assignment that stores the decision: first-party,
 * `Path=/`, `SameSite=Lax`, `Secure` over HTTPS.
 */
export function consentCookieHeader(
  name: string,
  cookie: ConsentCookie,
  options: { expiresAfterDays?: number; secure?: boolean } = {},
): string {
  const days = options.expiresAfterDays ?? DEFAULT_EXPIRES_AFTER_DAYS;
  return [
    `${name}=${serializeConsentCookie(cookie)}`,
    "Path=/",
    `Max-Age=${Math.round(days * 24 * 60 * 60)}`,
    "SameSite=Lax",
    options.secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

/** The raw value of cookie `name` in a `document.cookie` string. */
export function readCookie(cookieString: string, name: string): string | undefined {
  for (const part of cookieString.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

/** The names of the cookies in a `document.cookie` string. */
export function cookieNames(cookieString: string): string[] {
  return cookieString
    .split(";")
    .map((part) => part.split("=")[0].trim())
    .filter(Boolean);
}

/** A random ID for the decision, used only to document it (Cookiebot's consent ID). */
export function createConsentId(): string {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === "function") {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
