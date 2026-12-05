// `@frontlit/page-builder/consent`: the cookie consent banner, preferences
// dialog and gated code injection. The React-free logic is also exported
// from `@frontlit/page-builder/consent/core`, which is server-safe.
export * from "./core";
export { INJECTED_CODE_ATTRIBUTE, InjectedCode } from "./injected-code";
export {
  COOKIE_SETTINGS_HREF,
  ConsentGate,
  ConsentProvider,
  type ConsentProviderProps,
  isCookieSettingsClick,
  showPreferences,
  type UseConsent,
  useConsent,
} from "./provider";
export {
  ConsentBanner,
  type ConsentBannerProps,
  PreferencesBody,
  type PreferencesBodyProps,
} from "./ui";
