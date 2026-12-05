import type { Category } from "./categories";

type ConsentValue = "granted" | "denied";

/** The Google Consent Mode v2 consent types. */
export type GoogleConsentState = {
  ad_storage: ConsentValue;
  ad_user_data: ConsentValue;
  ad_personalization: ConsentValue;
  analytics_storage: ConsentValue;
  functionality_storage: ConsentValue;
  personalization_storage: ConsentValue;
  security_storage: ConsentValue;
};

/**
 * The Consent Mode state for the accepted categories: analytics →
 * `analytics_storage`; marketing → `ad_storage`, `ad_user_data`,
 * `ad_personalization`; preferences → `functionality_storage`,
 * `personalization_storage`. `security_storage` is always granted.
 */
export function consentModeState(accepted: readonly Category[]): GoogleConsentState {
  const value = (category: Category): ConsentValue =>
    accepted.includes(category) ? "granted" : "denied";
  return {
    ad_storage: value("marketing"),
    ad_user_data: value("marketing"),
    ad_personalization: value("marketing"),
    analytics_storage: value("analytics"),
    functionality_storage: value("preferences"),
    personalization_storage: value("preferences"),
    security_storage: "granted",
  };
}

type DataLayerWindow = { dataLayer?: unknown[] };

// Google's `gtag()` snippet: gtag.js reads an `arguments` object from the
// data layer, not an array.
function pushConsent(
  target: DataLayerWindow,
  action: "default" | "update",
  state: GoogleConsentState,
) {
  target.dataLayer = target.dataLayer || [];
  const dataLayer = target.dataLayer;
  function gtag(..._args: unknown[]) {
    // biome-ignore lint/complexity/noArguments: gtag.js needs the arguments object
    dataLayer.push(arguments);
  }
  gtag("consent", action, state);
}

/** `gtag("consent", "default", …)` with every type denied but security. */
export function applyConsentModeDefault(target: DataLayerWindow): void {
  pushConsent(target, "default", consentModeState([]));
}

/** `gtag("consent", "update", …)` for the accepted categories. */
export function applyConsentModeUpdate(
  target: DataLayerWindow,
  accepted: readonly Category[],
): void {
  pushConsent(target, "update", consentModeState(accepted));
}
