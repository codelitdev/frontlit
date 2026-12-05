"use client";

import type { CodeSnippet, PublicCookieConsent } from "@frontlit/api-contract";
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

const NO_SNIPPETS: CodeSnippet[] = [];

/**
 * The team's code snippets, behind its cookie banner
 * (docs/cookie-consent.md §10). Each snippet waits for the category the
 * owner chose for it; tagged markup (`type="text/plain"` plus
 * `data-category`) waits for its own. The banner lists the categories the
 * snippets use, with their names as its services. With the banner off, or
 * nothing to gate, the code runs at once.
 *
 * The banner speaks the language of the page: `/<locale>/…` for a
 * translation language, else the default language (this layout sits above
 * both route trees, so it reads the language from the URL as the proxy
 * does). Decisions go to the site's consent log.
 */
export function SiteConsent({
  teamId,
  publicApiBaseUrl,
  snippets,
  cookieConsent,
  defaultLocale,
  locales,
  theme,
  chatEnabled = false,
}: {
  teamId: string;
  publicApiBaseUrl: string;
  snippets?: CodeSnippet[] | null;
  cookieConsent?: PublicCookieConsent | null;
  defaultLocale?: string | null;
  locales?: string[] | null;
  theme: ThemeStyle;
  /** The chat widget remembers a started conversation on the device. */
  chatEnabled?: boolean;
}) {
  const pathname = usePathname();
  const locale = pageLocale(pathname, { defaultLocale, locales });
  const list = snippets ?? NO_SNIPPETS;
  const consent = cookieConsentActive(cookieConsent, list) ? cookieConsent : null;
  const config = useConsentConfig(consent, {
    snippets: list,
    locale,
    chatEnabled,
    teamId,
    publicApiBaseUrl,
  });
  const labels = useMemo(() => consentStrings(locale).labels, [locale]);
  const injected = <InjectedCode snippets={list} />;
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
    snippets: readonly CodeSnippet[];
    locale: string;
    chatEnabled: boolean;
    teamId: string;
    publicApiBaseUrl: string;
  },
): ConsentConfig | null {
  // Read on the client, where the consent store is created and the cookie set.
  const secure = typeof window === "undefined" || window.location.protocol === "https:";
  const { snippets, locale, chatEnabled, teamId, publicApiBaseUrl } = options;
  // The provider takes the latest config on every render, so the callback
  // always logs the current page's language and categories.
  return useMemo(() => {
    if (!consent) return null;
    const config = siteConsentConfig(consent, {
      snippets,
      locale,
      secure,
      chatEnabled,
      onDecision: (cookie: ConsentCookie) =>
        void recordCookieConsentDecision(
          publicApiBaseUrl,
          teamId,
          consentDecision(
            cookie,
            config.categories.map((category) => category.id),
            locale,
          ),
        ),
    });
    return config;
  }, [consent, snippets, locale, secure, chatEnabled, teamId, publicApiBaseUrl]);
}
