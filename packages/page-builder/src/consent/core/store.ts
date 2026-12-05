import { type AutoClearCookie, autoClearHeaders } from "./auto-clear";
import { isBot } from "./bots";
import { type Category, type OptionalCategory, sortCategories } from "./categories";
import { applyConsentModeDefault, applyConsentModeUpdate } from "./consent-mode";
import {
  type ConsentCookie,
  consentCookieHeader,
  cookieNames,
  createConsentId,
  isConsentValid,
  parseConsentCookie,
  readCookie,
} from "./cookie";

/** Names and semantics follow CookieConsent v3. */
export type ConsentConfig = {
  /** Bump it to ask everyone again; a decision for another revision is invalid. */
  revision: number;
  /** The optional categories in use; an empty list turns consent off. */
  categories: Array<{
    id: OptionalCategory;
    /** Overrides the label's description. */
    description?: string;
    /** "Google Analytics, Meta Pixel" */
    services?: string;
    /** Cookies to delete when the visitor withdraws the category. */
    autoClear?: { cookies: AutoClearCookie[] };
  }>;
  /** The host's own cookies, listed under Necessary. */
  necessaryCookies?: Array<{ name: string; description: string }>;
  cookie: { name: string; expiresAfterDays?: number };
  policyUrl?: string;
  /** Overrides the banner's title and description labels. */
  text?: { title?: string; description?: string };
  /** Send Google Consent Mode v2 signals. Default true. */
  googleConsentMode?: boolean;
  /** No banner for crawlers. Default true. */
  hideFromBots?: boolean;
  onFirstConsent?: (cookie: ConsentCookie) => void;
  /** On the first decision and on every page load with a valid one. */
  onConsent?: (cookie: ConsentCookie) => void;
  onChange?: (cookie: ConsentCookie, changedCategories: OptionalCategory[]) => void;
};

/** The browser APIs the store uses; replaced in tests. */
export type ConsentEnvironment = {
  readCookies(): string;
  writeCookie(header: string): void;
  reload(): void;
  now(): Date;
  userAgent: string;
  hostname: string;
  secure: boolean;
  /** Receives the Consent Mode `dataLayer`. */
  dataLayerTarget: { dataLayer?: unknown[] };
};

export function browserEnvironment(): ConsentEnvironment {
  return {
    readCookies: () => document.cookie,
    writeCookie: (header) => {
      // biome-ignore lint/suspicious/noDocumentCookie: plain cookies keep the store synchronous
      document.cookie = header;
    },
    reload: () => window.location.reload(),
    now: () => new Date(),
    userAgent: navigator.userAgent,
    hostname: window.location.hostname,
    secure: window.location.protocol === "https:",
    dataLayerTarget: window as { dataLayer?: unknown[] },
  };
}

export type ConsentState = {
  /** The cookie has been read (false during SSR). */
  ready: boolean;
  /** The visitor's decision, when valid. */
  consent: ConsentCookie | null;
  bannerVisible: boolean;
  preferencesVisible: boolean;
};

export type ConsentStore = {
  getState(): ConsentState;
  subscribe(listener: () => void): () => void;
  /** Reads the cookie, sends Consent Mode signals and shows the banner if needed. */
  init(): void;
  /** Replaces the config (callbacks, text) without re-reading the cookie. */
  setConfig(config: ConsentConfig): void;
  getConfig(): ConsentConfig;
  validConsent(): boolean;
  acceptedCategory(category: Category): boolean;
  /** `'all'`, `[]` (reject all), a list, or nothing to keep the current choice. */
  acceptCategory(categories?: "all" | OptionalCategory[]): void;
  show(): void;
  hide(): void;
  showPreferences(): void;
  hidePreferences(): void;
};

export const initialConsentState: ConsentState = {
  ready: false,
  consent: null,
  bannerVisible: false,
  preferencesVisible: false,
};

/**
 * The consent state machine, without React. With no categories in use it
 * shows nothing, writes no cookie and sends no Consent Mode signals.
 */
export function createConsentStore(
  initialConfig: ConsentConfig,
  environment?: ConsentEnvironment,
): ConsentStore {
  let config = initialConfig;
  let state = initialConsentState;
  /** The last decision read from the cookie, even if no longer valid: a
   * re-ask keeps its consent ID so the log follows one visitor. */
  let storedId: string | undefined;
  const listeners = new Set<() => void>();
  let envCache = environment;
  const env = () => (envCache ??= browserEnvironment());

  const set = (patch: Partial<ConsentState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const inUse = () => config.categories.map((category) => category.id);
  const enabled = () => inUse().length > 0;
  const consentModeOn = () => config.googleConsentMode !== false && enabled();

  const store: ConsentStore = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setConfig(next) {
      config = next;
    },
    getConfig: () => config,
    init() {
      if (state.ready) return;
      if (!enabled()) {
        set({ ready: true });
        return;
      }
      const e = env();
      const stored = parseConsentCookie(
        readCookie(e.readCookies(), config.cookie.name),
      );
      const consent = isConsentValid(stored, {
        revision: config.revision,
        expiresAfterDays: config.cookie.expiresAfterDays,
        now: e.now(),
      })
        ? stored
        : null;
      storedId = stored?.consentId;
      if (consentModeOn()) {
        applyConsentModeDefault(e.dataLayerTarget);
        if (consent) applyConsentModeUpdate(e.dataLayerTarget, consent.categories);
      }
      const hiddenFromBot = config.hideFromBots !== false && isBot(e.userAgent);
      set({ ready: true, consent, bannerVisible: !consent && !hiddenFromBot });
      if (consent) config.onConsent?.(consent);
    },
    validConsent: () => state.consent !== null,
    acceptedCategory(category) {
      // With no categories in use, consent is off and everything may run.
      if (category === "necessary" || !enabled()) return true;
      return state.consent?.categories.includes(category) ?? false;
    },
    acceptCategory(categories) {
      if (!enabled()) return;
      const e = env();
      const previous = state.consent;
      const accepted: OptionalCategory[] =
        categories === "all"
          ? inUse()
          : Array.isArray(categories)
            ? inUse().filter((id) => categories.includes(id))
            : inUse().filter((id) => previous?.categories.includes(id));
      const now = e.now().toISOString();
      const consent: ConsentCookie = {
        categories: sortCategories<Category>(["necessary", ...accepted]),
        revision: config.revision,
        consentId: previous?.consentId ?? storedId ?? createConsentId(),
        consentTimestamp: previous?.consentTimestamp ?? now,
        lastConsentTimestamp: now,
      };
      e.writeCookie(
        consentCookieHeader(config.cookie.name, consent, {
          expiresAfterDays: config.cookie.expiresAfterDays,
          secure: e.secure,
        }),
      );
      set({ consent, bannerVisible: false, preferencesVisible: false });

      if (!previous) {
        if (consentModeOn())
          applyConsentModeUpdate(e.dataLayerTarget, consent.categories);
        config.onFirstConsent?.(consent);
        config.onConsent?.(consent);
        return;
      }
      const withdrawn = inUse().filter(
        (id) => previous.categories.includes(id) && !accepted.includes(id),
      );
      const changed = inUse().filter(
        (id) => previous.categories.includes(id) !== accepted.includes(id),
      );
      if (!changed.length) return;
      if (consentModeOn())
        applyConsentModeUpdate(e.dataLayerTarget, consent.categories);
      config.onChange?.(consent, changed);
      if (withdrawn.length) {
        // Scripts that already ran can't be unloaded: clear what they stored
        // and start over (CookieConsent `autoClear` and `reloadPage`).
        const rules = config.categories
          .filter((category) => withdrawn.includes(category.id))
          .flatMap((category) => category.autoClear?.cookies ?? []);
        for (const header of autoClearHeaders(
          rules,
          cookieNames(e.readCookies()),
          e.hostname,
        )) {
          e.writeCookie(header);
        }
        e.reload();
      }
    },
    show() {
      if (enabled()) set({ bannerVisible: true });
    },
    hide() {
      set({ bannerVisible: false });
    },
    showPreferences() {
      if (enabled()) set({ preferencesVisible: true });
    },
    hidePreferences() {
      set({ preferencesVisible: false });
    },
  };
  return store;
}
