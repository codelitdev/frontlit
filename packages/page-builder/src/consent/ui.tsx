"use client";

import * as React from "react";
import { usePageBuilderLabels } from "../components/labels-provider";
import type { PageBuilderLabels } from "../labels";
import type { ThemeStyle } from "../models";
import { Badge } from "../primitives/badge";
import { Button } from "../primitives/button";
import { Caption } from "../primitives/caption";
import { PageCard, PageCardContent } from "../primitives/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../primitives/dialog";
import { Drawer } from "../primitives/drawer";
import { Header4 } from "../primitives/header4";
import { InlineCode } from "../primitives/inline-code";
import { Label } from "../primitives/label";
import { Link } from "../primitives/link";
import { Switch } from "../primitives/switch";
import { Text2 } from "../primitives/text2";
import { generateThemeStyles } from "../renderer/generate-theme-styles";
import type { OptionalCategory } from "./core/categories";
import type { ConsentConfig, ConsentStore } from "./core/store";
import { initialConsentState } from "./core/store";

type CategoryConfig = ConsentConfig["categories"][number];

const CATEGORY_LABELS: Record<
  OptionalCategory | "necessary",
  { title: keyof PageBuilderLabels; description: keyof PageBuilderLabels }
> = {
  necessary: {
    title: "categoryNecessary",
    description: "categoryNecessaryDescription",
  },
  preferences: {
    title: "categoryPreferences",
    description: "categoryPreferencesDescription",
  },
  analytics: {
    title: "categoryAnalytics",
    description: "categoryAnalyticsDescription",
  },
  marketing: {
    title: "categoryMarketing",
    description: "categoryMarketingDescription",
  },
};

const label = (labels: PageBuilderLabels, key: keyof PageBuilderLabels) =>
  labels[key] as string;

/** Tailwind's `sm` breakpoint: phones get the bottom bar and a drawer. */
const SMALL_SCREEN = "(max-width: 639px)";

function useSmallScreen(): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(SMALL_SCREEN);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(SMALL_SCREEN).matches,
    () => false,
  );
}

/**
 * Accept all, Reject all and Manage preferences, with equal weight (same
 * variant and size), as CookieConsent's `equalWeightButtons` and the EDPB ask.
 */
function ChoiceButtons({
  theme,
  labels,
  onAcceptAll,
  onRejectAll,
  third,
  stacked = false,
}: {
  theme?: ThemeStyle;
  labels: PageBuilderLabels;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  third: { label: string; onClick: () => void };
  /** One full-width button per row, for the narrow banner. */
  stacked?: boolean;
}) {
  return (
    <div
      className={
        stacked
          ? "grid grid-cols-1 gap-2"
          : "flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end"
      }
    >
      <Button theme={theme} onClick={onAcceptAll}>
        {labels.acceptAll}
      </Button>
      <Button theme={theme} onClick={onRejectAll}>
        {labels.rejectAll}
      </Button>
      <Button theme={theme} onClick={third.onClick}>
        {third.label}
      </Button>
    </div>
  );
}

export type ConsentBannerProps = {
  theme?: ThemeStyle;
  labels: PageBuilderLabels;
  title?: string;
  description?: string;
  policyUrl?: string;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onManagePreferences: () => void;
};

/**
 * The first layer: a box at the bottom right, a full-width bar at the
 * bottom on phones, with no overlay so the site stays usable.
 */
export function ConsentBanner({
  theme,
  labels,
  title,
  description,
  policyUrl,
  onAcceptAll,
  onRejectAll,
  onManagePreferences,
}: ConsentBannerProps) {
  const id = React.useId();
  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      className="fixed inset-x-0 bottom-0 z-40 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-full sm:max-w-md"
    >
      <PageCard theme={theme}>
        <PageCardContent theme={theme} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Header4 theme={theme} as="h2" id={`${id}-title`}>
              {title || labels.cookieBannerTitle}
            </Header4>
            <Text2 theme={theme} id={`${id}-description`}>
              {description || labels.cookieBannerDescription}
              {policyUrl ? (
                <>
                  {" "}
                  <a href={policyUrl}>
                    {/* Part of the sentence: the theme's link style at the text's size. */}
                    <Link
                      theme={theme}
                      className="text-[length:inherit] leading-[inherit]"
                    >
                      {labels.privacyPolicy}
                    </Link>
                  </a>
                </>
              ) : null}
            </Text2>
          </div>
          <ChoiceButtons
            theme={theme}
            labels={labels}
            onAcceptAll={onAcceptAll}
            onRejectAll={onRejectAll}
            third={{ label: labels.managePreferences, onClick: onManagePreferences }}
            stacked
          />
        </PageCardContent>
      </PageCard>
    </div>
  );
}

export type PreferencesBodyProps = {
  theme?: ThemeStyle;
  labels: PageBuilderLabels;
  categories: CategoryConfig[];
  necessaryCookies?: ConsentConfig["necessaryCookies"];
  selected: OptionalCategory[];
  onToggle: (category: OptionalCategory, checked: boolean) => void;
};

/**
 * One row per category: Necessary first with an "Always active" badge and
 * the host's own cookies, then a switch for each category in use.
 */
export function PreferencesBody({
  theme,
  labels,
  categories,
  necessaryCookies,
  selected,
  onToggle,
}: PreferencesBodyProps) {
  const id = React.useId();
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-4">
          <Label theme={theme}>{labels.categoryNecessary}</Label>
          <Badge theme={theme} variant="secondary" className="shrink-0">
            {labels.alwaysActive}
          </Badge>
        </div>
        <Text2 theme={theme} className="text-muted-foreground">
          {labels.categoryNecessaryDescription}
        </Text2>
        {necessaryCookies?.length ? (
          <ul className="flex flex-col">
            {necessaryCookies.map((cookie) => (
              <li key={cookie.name}>
                <Caption theme={theme}>
                  {/* Cookie names are literal: never the theme's uppercase captions. */}
                  <InlineCode theme={theme} variant="muted">
                    {cookie.name}
                  </InlineCode>
                  : {cookie.description}
                </Caption>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {categories.map((category) => {
        const keys = CATEGORY_LABELS[category.id];
        const switchId = `${id}-${category.id}`;
        return (
          <div key={category.id} className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-4">
              <Label theme={theme} htmlFor={switchId}>
                {label(labels, keys.title)}
              </Label>
              <Switch
                theme={theme}
                id={switchId}
                aria-describedby={`${switchId}-description`}
                checked={selected.includes(category.id)}
                onCheckedChange={(checked) => onToggle(category.id, checked)}
                className="shrink-0"
              />
            </div>
            <Text2
              theme={theme}
              id={`${switchId}-description`}
              className="text-muted-foreground"
            >
              {category.description || label(labels, keys.description)}
            </Text2>
            {category.services ? (
              <Caption theme={theme}>{labels.servicesUsed(category.services)}</Caption>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

type ConsentPreferencesProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  theme?: ThemeStyle;
  themeScope: string;
  labels: PageBuilderLabels;
  categories: CategoryConfig[];
  necessaryCookies?: ConsentConfig["necessaryCookies"];
  /** The categories accepted so far; switches start off without a decision. */
  accepted: OptionalCategory[];
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onSave: (categories: OptionalCategory[]) => void;
};

/** The second layer: a dialog, or a bottom drawer on phones. */
export function ConsentPreferences({
  open,
  onOpenChange,
  theme,
  themeScope,
  labels,
  categories,
  necessaryCookies,
  accepted,
  onAcceptAll,
  onRejectAll,
  onSave,
}: ConsentPreferencesProps) {
  const small = useSmallScreen();
  const [selected, setSelected] = React.useState(accepted);
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSelected(accepted);
  }

  const content = (
    <>
      <DialogHeader>
        <DialogTitle theme={theme}>{labels.cookiePreferencesTitle}</DialogTitle>
        <DialogDescription theme={theme}>
          {labels.cookiePreferencesDescription}
        </DialogDescription>
      </DialogHeader>
      {/* Only the categories scroll, so the choices stay in view. */}
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <PreferencesBody
          theme={theme}
          labels={labels}
          categories={categories}
          necessaryCookies={necessaryCookies}
          selected={selected}
          onToggle={(category, checked) =>
            setSelected((current) =>
              checked
                ? [...current.filter((id) => id !== category), category]
                : current.filter((id) => id !== category),
            )
          }
        />
      </div>
      <ChoiceButtons
        theme={theme}
        labels={labels}
        onAcceptAll={onAcceptAll}
        onRejectAll={onRejectAll}
        third={{ label: labels.savePreferences, onClick: () => onSave(selected) }}
      />
    </>
  );

  if (small) {
    return (
      <Drawer
        side="bottom"
        open={open}
        setOpen={onOpenChange}
        theme={theme}
        closeLabel={labels.close}
        trigger={<span hidden />}
        className="flex max-h-[85vh] flex-col gap-4 overflow-hidden"
      >
        {content}
      </Drawer>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} theme={theme}>
      <DialogContent
        data-pb-theme={themeScope}
        closeLabel={labels.close}
        className="pb-theme flex max-h-[85vh] flex-col overflow-hidden"
      >
        {content}
      </DialogContent>
    </Dialog>
  );
}

/** The banner and dialog wired to a store, inside the site theme's scope. */
export function ConsentUI({
  store,
  theme,
  labels: labelsProp,
}: {
  store: ConsentStore;
  theme?: ThemeStyle;
  labels?: Partial<PageBuilderLabels>;
}) {
  const state = React.useSyncExternalStore(
    store.subscribe,
    store.getState,
    () => initialConsentState,
  );
  const labels = usePageBuilderLabels(labelsProp);
  const themeScope = `pb-consent-${React.useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  if (!state.ready) return null;

  const config = store.getConfig();
  const accepted = config.categories
    .map((category) => category.id)
    .filter((id) => state.consent?.categories.includes(id));
  return (
    <div data-pb-theme={themeScope} className="pb-theme">
      {theme ? (
        <style>
          {generateThemeStyles(
            { id: themeScope, name: themeScope, theme },
            `[data-pb-theme="${themeScope}"]`,
          )}
        </style>
      ) : null}
      {state.bannerVisible && !state.preferencesVisible ? (
        <ConsentBanner
          theme={theme}
          labels={labels}
          title={config.text?.title}
          description={config.text?.description}
          policyUrl={config.policyUrl}
          onAcceptAll={() => store.acceptCategory("all")}
          onRejectAll={() => store.acceptCategory([])}
          onManagePreferences={() => store.showPreferences()}
        />
      ) : null}
      <ConsentPreferences
        open={state.preferencesVisible}
        onOpenChange={(open) =>
          open ? store.showPreferences() : store.hidePreferences()
        }
        theme={theme}
        themeScope={themeScope}
        labels={labels}
        categories={config.categories}
        necessaryCookies={config.necessaryCookies}
        accepted={accepted}
        onAcceptAll={() => store.acceptCategory("all")}
        onRejectAll={() => store.acceptCategory([])}
        onSave={(categories) => store.acceptCategory(categories)}
      />
    </div>
  );
}
