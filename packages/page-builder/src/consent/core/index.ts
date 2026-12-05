// React-free cookie consent logic. Server-safe: no "use client" is added to
// this entry (see scripts/add-use-client.mjs).
export type { AutoClearCookie } from "./auto-clear";
export { autoClearHeaders } from "./auto-clear";
export { isBot } from "./bots";
export type { Category, OptionalCategory } from "./categories";
export {
  CATEGORIES,
  normalizeCategory,
  OPTIONAL_CATEGORIES,
  optionalCategories,
} from "./categories";
export type { GoogleConsentState } from "./consent-mode";
export {
  applyConsentModeDefault,
  applyConsentModeUpdate,
  consentModeState,
} from "./consent-mode";
export type { ConsentCookie } from "./cookie";
export {
  consentCookieHeader,
  cookieNames,
  createConsentId,
  DEFAULT_EXPIRES_AFTER_DAYS,
  isConsentValid,
  parseConsentCookie,
  readCookie,
  serializeConsentCookie,
} from "./cookie";
export type { ElementLike, FieldCategory, Gate } from "./markup";
export {
  gateFor,
  isCrossOrigin,
  prepareForActivation,
  scanMarkup,
  shouldActivate,
} from "./markup";
export type { CodeSnippet, SnippetLocation } from "./snippets";
export {
  CODE_SNIPPET_LIMITS,
  categoriesInUse,
  SNIPPET_LOCATIONS,
  servicesByCategory,
} from "./snippets";
export type {
  ConsentConfig,
  ConsentEnvironment,
  ConsentState,
  ConsentStore,
} from "./store";
export { browserEnvironment, createConsentStore, initialConsentState } from "./store";
