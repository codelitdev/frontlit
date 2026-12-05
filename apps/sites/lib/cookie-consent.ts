import type {
  CodeSnippet,
  CookieBannerLanguage,
  CookieConsentAction,
  OptionalCookieCategory,
  PublicCookieConsent,
  RecordCookieConsentBody,
} from "@frontlit/api-contract";
import type { ConsentConfig, ConsentCookie } from "@frontlit/page-builder/consent";
import {
  categoriesInUse,
  servicesByCategory,
} from "@frontlit/page-builder/consent/core";
import type { WidgetInstance } from "@frontlit/page-builder/models";
import { consentStrings } from "@/lib/consent-locale";

/**
 * Site glue for the shared consent package (`@frontlit/page-builder/consent`,
 * docs/cookie-consent.md §10): the cookie name, when the banner is on, and
 * the footer's "Cookie settings" link.
 */

/** The consent cookie. Neutral (no product name) because it shows up in the
 * visitor's browser for the team's own site. Host-only (`__Host-`) over HTTPS. */
export const CONSENT_COOKIE = "site_consent";

export function consentCookieName(secure: boolean): string {
  return secure ? `__Host-${CONSENT_COOKIE}` : CONSENT_COOKIE;
}

/** Whether the banner is on and the team's snippets need consent. */
export function cookieConsentActive(
  consent: PublicCookieConsent | null | undefined,
  snippets: readonly CodeSnippet[] | null | undefined,
): consent is PublicCookieConsent {
  return Boolean(consent?.enabled && categoriesInUse(snippets ?? []).length > 0);
}

/**
 * The owner's banner text in `locale`. A language without its own entry
 * gets none, so the banner shows the built-in text in that language rather
 * than another language's custom text.
 */
export function bannerText(
  consent: PublicCookieConsent,
  locale: string,
): CookieBannerLanguage {
  return (
    consent.languages?.find((language) => language.locale === locale) ?? {
      locale,
      title: null,
      description: null,
      categories: [],
    }
  );
}

/** The log's name for a decision, from the categories accepted out of those
 * the banner listed (CourseLit's `decisionAction`). */
export function decisionAction(
  accepted: readonly string[],
  inUse: readonly OptionalCookieCategory[],
): CookieConsentAction {
  const optional = inUse.filter((id) => accepted.includes(id));
  if (optional.length === 0) return "reject_all";
  if (optional.length === inUse.length) return "accept_all";
  return "custom";
}

/** The consent log entry for a decision stored in the visitor's cookie. */
export function consentDecision(
  cookie: ConsentCookie,
  inUse: readonly OptionalCookieCategory[],
  locale: string,
): RecordCookieConsentBody {
  return {
    consentId: cookie.consentId,
    revision: cookie.revision,
    categories: cookie.categories,
    action: decisionAction(cookie.categories, inUse),
    locale,
  };
}

/**
 * Sends a visitor's decision to the site's consent log, the way page blocks
 * call the public API from the browser. The API adds the anonymized address
 * and the browser. `keepalive`, because withdrawing consent reloads the page
 * right after. Failures are swallowed: the decision is already in the
 * cookie, and the log must never break the site.
 */
export async function recordCookieConsentDecision(
  apiBaseUrl: string,
  teamId: string,
  decision: RecordCookieConsentBody,
): Promise<boolean> {
  try {
    const response = await fetch(
      `${apiBaseUrl.replace(/\/+$/, "")}/public/${encodeURIComponent(teamId)}/cookie-consent`,
      {
        method: "POST",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(decision),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * The consent package's config for the page's language: the categories the
 * snippets use, each listing the snippets' names as its services; the
 * owner's text in that language, the built-in words for the rest
 * (`consentStrings`); the site's own necessary storage; and `onDecision`
 * for the first decision and every change.
 */
export function siteConsentConfig(
  consent: PublicCookieConsent,
  options: {
    snippets: readonly CodeSnippet[];
    locale: string;
    secure: boolean;
    chatEnabled: boolean;
    onDecision?: (cookie: ConsentCookie) => void;
  },
): ConsentConfig {
  const text = bannerText(consent, options.locale);
  const { site } = consentStrings(options.locale);
  const cookie = consentCookieName(options.secure);
  const services = servicesByCategory(options.snippets);
  return {
    revision: consent.revision,
    categories: categoriesInUse(options.snippets).map((id) => ({
      id,
      description:
        text.categories.find((category) => category.id === id)?.description ??
        undefined,
      services: services[id],
    })),
    necessaryCookies: [
      { name: cookie, description: site.consentCookie },
      ...(options.chatEnabled
        ? [{ name: site.chatStorageName, description: site.chatStorage }]
        : []),
    ],
    cookie: { name: cookie },
    policyUrl: consent.policyUrl ?? undefined,
    text: {
      title: text.title ?? undefined,
      description: text.description ?? undefined,
    },
    ...(options.onDecision
      ? { onFirstConsent: options.onDecision, onChange: options.onDecision }
      : {}),
  };
}

/** The link that opens the cookie preferences (handled by the consent package). */
export const COOKIE_SETTINGS_HREF = "#cookie-settings";
const COOKIE_SETTINGS_LINK_ID = "site-footer-cookie-settings";
const LEGAL_COLUMN_ID = "site-footer-legal";

type FooterLink = { id: string; label: string; href: string };
type FooterColumn = { id: string; title: string; links: FooterLink[] };

/**
 * The layout with a "Cookie settings" link in the footer, so visitors can
 * change their choice from every page. It joins the column with the privacy
 * policy link (a new team's Legal column), else the last column, else a new
 * Legal column. A footer that already links to `#cookie-settings` is left
 * alone.
 */
export function withCookieSettingsLink(
  layout: WidgetInstance[],
  labels: { cookieSettings: string; legal: string } = consentStrings("en").site,
): WidgetInstance[] {
  return layout.map((instance) => {
    if (instance.name !== "footer") return instance;
    const settings = (instance.settings ?? {}) as { columns?: FooterColumn[] };
    const columns = Array.isArray(settings.columns) ? settings.columns : [];
    if (
      columns.some((column) =>
        column.links?.some((link) => link.href === COOKIE_SETTINGS_HREF),
      )
    ) {
      return instance;
    }
    const link: FooterLink = {
      id: COOKIE_SETTINGS_LINK_ID,
      label: labels.cookieSettings,
      href: COOKIE_SETTINGS_HREF,
    };
    let index = columns.findIndex((column) =>
      column.links?.some((l) => l.href === "/privacy"),
    );
    if (index < 0) index = columns.length - 1;
    const nextColumns =
      index < 0
        ? [{ id: LEGAL_COLUMN_ID, title: labels.legal, links: [link] }]
        : columns.map((column, i) =>
            i === index
              ? { ...column, links: [...(column.links ?? []), link] }
              : column,
          );
    return { ...instance, settings: { ...settings, columns: nextColumns } };
  });
}
