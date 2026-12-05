"use client";

import * as React from "react";
import type { PageBuilderLabels } from "../labels";
import type { ThemeStyle } from "../models";
import type { Category, OptionalCategory } from "./core/categories";
import { optionalCategories } from "./core/categories";
import {
  type ConsentConfig,
  type ConsentState,
  type ConsentStore,
  createConsentStore,
  initialConsentState,
} from "./core/store";
import { ConsentUI } from "./ui";

// Shared through the global registry, like the labels context: a provider
// from one copy of this module must reach consumers from another.
const CONTEXT_KEY = Symbol.for("@frontlit/page-builder/consent-context");
const ACTIVE_STORE_KEY = Symbol.for("@frontlit/page-builder/consent-store");
const registry = globalThis as typeof globalThis & {
  [CONTEXT_KEY]?: React.Context<ConsentStore | null>;
  [ACTIVE_STORE_KEY]?: ConsentStore | null;
};
registry[CONTEXT_KEY] ??= React.createContext<ConsentStore | null>(null);
const ConsentContext = registry[CONTEXT_KEY];

/** The link that opens the preferences dialog from anywhere on the page. */
export const COOKIE_SETTINGS_HREF = "#cookie-settings";

/** Whether a click landed on a `#cookie-settings` link. */
export function isCookieSettingsClick(event: { target: EventTarget | null }): boolean {
  const target = event.target as Element | null;
  return Boolean(
    target &&
      typeof target.closest === "function" &&
      target.closest(`a[href="${COOKIE_SETTINGS_HREF}"]`),
  );
}

export type ConsentProviderProps = {
  config: ConsentConfig;
  /** The site theme; the banner and dialog are built from its primitives. */
  theme?: ThemeStyle;
  labels?: Partial<PageBuilderLabels>;
  children?: React.ReactNode;
};

/**
 * Asks visitors for cookie consent and gates `InjectedCode` and
 * `ConsentGate` below it. Renders the banner and preferences dialog itself.
 * With no categories in use it renders only `children`, writes no cookie
 * and sends no Consent Mode signals.
 */
export function ConsentProvider({
  config,
  theme,
  labels,
  children,
}: ConsentProviderProps) {
  const [store] = React.useState(() => createConsentStore(config));
  // Callbacks and text may change between renders; the cookie is read once.
  store.setConfig(config);
  const enabled = config.categories.length > 0;

  React.useEffect(() => {
    store.init();
    registry[ACTIVE_STORE_KEY] = store;
    return () => {
      if (registry[ACTIVE_STORE_KEY] === store) registry[ACTIVE_STORE_KEY] = null;
    };
  }, [store]);

  React.useEffect(() => {
    if (!enabled) return;
    const onClick = (event: MouseEvent) => {
      if (!isCookieSettingsClick(event)) return;
      event.preventDefault();
      store.showPreferences();
    };
    // Capture phase, so router links (Next.js `Link`) see the click as
    // handled and don't navigate to the hash.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [store, enabled]);

  return (
    <ConsentContext.Provider value={store}>
      {children}
      {enabled && <ConsentUI store={store} theme={theme} labels={labels} />}
    </ConsentContext.Provider>
  );
}

/** Opens the preferences dialog of the mounted `ConsentProvider`, from outside React. */
export function showPreferences(): void {
  registry[ACTIVE_STORE_KEY]?.showPreferences();
}

/** The nearest provider's store, or null outside one. */
export function useConsentStore(): ConsentStore | null {
  return React.useContext(ConsentContext);
}

// Without a provider the host doesn't manage consent: everything may run.
const UNMANAGED_STATE: ConsentState = { ...initialConsentState, ready: true };
const noopSubscribe = () => () => {};

export function useConsentState(store: ConsentStore | null): ConsentState {
  return React.useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    () => (store ? store.getState() : UNMANAGED_STATE),
    () => (store ? initialConsentState : UNMANAGED_STATE),
  );
}

export type UseConsent = {
  /** The cookie has been read (false during SSR). */
  ready: boolean;
  validConsent(): boolean;
  acceptedCategory(category: Category): boolean;
  /** `'all'`, `[]` (reject all), a list, or nothing to keep the current choice. */
  acceptCategory(categories?: "all" | OptionalCategory[]): void;
  show(): void;
  showPreferences(): void;
};

/**
 * The visitor's consent, with CookieConsent's API. Outside a
 * `ConsentProvider` consent isn't managed: every category counts as
 * accepted and the actions do nothing.
 */
export function useConsent(): UseConsent {
  const store = useConsentStore();
  const state = useConsentState(store);
  return React.useMemo<UseConsent>(() => {
    if (!store) {
      return {
        ready: true,
        validConsent: () => false,
        acceptedCategory: () => true,
        acceptCategory: () => {},
        show: () => {},
        showPreferences: () => {},
      };
    }
    return {
      ready: state.ready,
      validConsent: () => state.consent !== null,
      acceptedCategory: (category) =>
        category === "necessary" ||
        (state.consent?.categories.includes(category) ?? false),
      acceptCategory: (categories) => store.acceptCategory(categories),
      show: () => store.show(),
      showPreferences: () => store.showPreferences(),
    };
  }, [store, state]);
}

/**
 * Renders `children` once `category` (or every category in a list) is
 * accepted, and `fallback` until then.
 */
export function ConsentGate({
  category,
  fallback = null,
  children,
}: {
  category: Category | Category[];
  fallback?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const consent = useConsent();
  const allowed =
    consent.ready &&
    optionalCategories(category).every((id) => consent.acceptedCategory(id));
  return <>{allowed ? children : fallback}</>;
}
