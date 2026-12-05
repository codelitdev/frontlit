"use client";

import type { CookieCategory, PublicCookieConsent } from "@frontlit/api-contract";
import {
  type ConsentConfig,
  type ConsentCookie,
  ConsentProvider,
  InjectedCode,
} from "@frontlit/page-builder/consent";
import type { ThemeStyle } from "@frontlit/page-builder/models";
import { usePathname } from "next/navigation";
import { useMemo } from "react";
import { consentStrings, pageLocale } from "@/lib/consent-locale";
import {
  consentDecision,
  cookieConsentActive,
  recordCookieConsentDecision,
  siteConsentConfig,
} from "@/lib/cookie-consent";

const DEFAULT_CATEGORIES: CookieCategory[] = ["analytics", "marketing"];

/**
 * The team's code injection, behind its cookie banner
 * (docs/cookie-consent.md §10). Each field waits for the categories the
 * owner chose for it; tagged markup (`type="text/plain"` plus
 * `data-category`) waits for its own. With the banner off, or nothing to
 * gate, the code runs at once, as before.
 *
 * The banner speaks the language of the page: `/<locale>/…` for a
 * translation language, else the default language (this layout sits above
 * both route trees, so it reads the language from the URL as the proxy
 * does). Decisions go to the site's consent log.
 */
export function SiteConsent({
  teamId,
  publicApiBaseUrl,
  head,
  body,
  headCategories,
  bodyCategories,
  cookieConsent,
  defaultLocale,
  locales,
  theme,
  chatEnabled = false,
}: {
  teamId: string;
  publicApiBaseUrl: string;
  head?: string | null;
  body?: string | null;
  headCategories?: CookieCategory[] | null;
  bodyCategories?: CookieCategory[] | null;
  cookieConsent?: PublicCookieConsent | null;
  defaultLocale?: string | null;
  locales?: string[] | null;
  theme: ThemeStyle;
  /** The chat widget remembers a started conversation on the device. */
  chatEnabled?: boolean;
}) {
  const pathname = usePathname();
  const locale = pageLocale(pathname, { defaultLocale, locales });
  const consent = cookieConsentActive(cookieConsent) ? cookieConsent : null;
  const config = useConsentConfig(consent, {
    locale,
    chatEnabled,
    teamId,
    publicApiBaseUrl,
  });
  const labels = useMemo(() => consentStrings(locale).labels, [locale]);
  const injected = (
    <>
      <InjectedCode head={head} category={headCategories ?? DEFAULT_CATEGORIES} />
      <InjectedCode body={body} category={bodyCategories ?? DEFAULT_CATEGORIES} />
    </>
  );
  if (!config) return injected;
  return (
    <ConsentProvider config={config} theme={theme} labels={labels}>
      {injected}
    </ConsentProvider>
  );
}

function useConsentConfig(
  consent: PublicCookieConsent | null,
  options: {
    locale: string;
    chatEnabled: boolean;
    teamId: string;
    publicApiBaseUrl: string;
  },
): ConsentConfig | null {
  // Read on the client, where the consent store is created and the cookie set.
  const secure = typeof window === "undefined" || window.location.protocol === "https:";
  const { locale, chatEnabled, teamId, publicApiBaseUrl } = options;
  // The provider takes the latest config on every render, so the callback
  // always logs the current page's language and categories.
  return useMemo(() => {
    if (!consent) return null;
    const onDecision = (cookie: ConsentCookie) =>
      void recordCookieConsentDecision(
        publicApiBaseUrl,
        teamId,
        consentDecision(cookie, consent.categories, locale),
      );
    return siteConsentConfig(consent, { locale, secure, chatEnabled, onDecision });
  }, [consent, locale, secure, chatEnabled, teamId, publicApiBaseUrl]);
}
