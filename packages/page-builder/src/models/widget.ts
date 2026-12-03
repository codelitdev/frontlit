import type { ComponentType, ReactNode } from "react";
import type { Theme } from "./theme";
import type { ThemeStyle } from "./theme-style";
import type { SectionBackground } from "./section-background";
import type { PageBuilderLabels } from "../labels";

/**
 * The kind of page a widget/block can be placed on. Kept intentionally
 * generic (unlike CourseLit's LMS-specific page types) since FrontLit pages
 * can be a marketing site, a blog post, a changelog entry, etc.
 */
export interface WidgetMetadata {
  name: string;
  displayName: string;
  description?: string;
  compatibleWith?: string[];
  icon?: string;
}

/**
 * A single block placed on a page, as persisted in a page's layout.
 */
export interface WidgetInstance {
  widgetId: string;
  name: string;
  /** Whether the instance can be removed from its page. */
  deletable: boolean;
  /** Whether the instance can be repositioned within its page. */
  moveable: boolean;
  shared: boolean;
  settings?: Record<string, unknown>;
}

/**
 * One of the alternate visual arrangements a block can render its data in.
 * Declared per block via `Widget.layouts`; the user's pick is stored in the
 * instance's `settings.layout` and chosen from the panel's Design tab.
 */
export interface BlockLayout {
  id: string;
  name: string;
}

/**
 * Settings shared by every block, mirroring the common layout controls
 * (max width / vertical padding / background) that CourseLit's theme system
 * exposes to each section.
 */
export interface WidgetDefaultSettings {
  cssId?: string;
  verticalPadding?: ThemeStyle["structure"]["section"]["padding"]["y"];
  maxWidth?: ThemeStyle["structure"]["page"]["width"];
  background?: SectionBackground;
  /** Selected layout id from the block's `layouts`; first layout when unset. */
  layout?: string;
}

export interface PageData extends Record<string, unknown> {
  pageType?: string;
  /** Branding from site settings. Required so a host can't silently drop
   * it; pass `null` for an unset one. Hosts build these with
   * `toSiteBranding` from `@frontlit/api-contract`. */
  siteTitle: string | null;
  siteSubtitle: string | null;
  siteLogoUrl: string | null;
  siteLogoAlt: string | null;
  /** The page's team (public id) and slug, plus the base URL of FrontLit's
   * public API — threaded through so blocks that make unauthenticated
   * public calls (e.g. the email-form block's lead capture, architecture.md
   * §10.2) know where to send them. Left unset in contexts with no live
   * backend (e.g. a bare component-library preview), in which case those
   * blocks degrade to a local-only success state. */
  teamId?: string;
  pageSlug?: string;
  publicApiBaseUrl?: string;
  /** The site's languages, each linking to the current page in it (pages
   * i18n PRD P5). The footer lists them when there are two or more. */
  languageLinks?: LanguageLink[];
}

export interface LanguageLink {
  /** BCP 47 code, for `hreflang` and `lang`. */
  locale: string;
  /** The language's own name, e.g. "Français". */
  label: string;
  href: string;
  current: boolean;
}

export interface WidgetProps<T extends WidgetDefaultSettings = WidgetDefaultSettings> {
  settings: T;
  /**
   * `labels`: built-in text set by the renderer's `labels` prop. Without it,
   * blocks use English, and their client islands the nearest
   * `PageBuilderLabelsProvider`.
   */
  state: { theme: Theme; labels?: PageBuilderLabels };
  pageData: PageData;
  /** Host-resolved data rendered by a generic `data-slot` block. */
  data?: ReactNode;
  editing?: boolean;
  /**
   * Host-wired light/dark control shown by the footer. A ready element
   * (rather than callbacks) so server-rendered pages can supply a client
   * component that owns the colour-mode state.
   */
  themeSwitcher?: ReactNode;
}

export interface WidgetEditorProps<
  T extends WidgetDefaultSettings = WidgetDefaultSettings,
> {
  settings: T;
  theme: Theme;
  onChange: (settings: T) => void;
}

export interface Widget<T extends WidgetDefaultSettings = WidgetDefaultSettings> {
  metadata: WidgetMetadata;
  widget: ComponentType<WidgetProps<T>>;
  editor?: ComponentType<WidgetEditorProps<T>>;
  /**
   * Block-specific design controls rendered on the panel's Design tab
   * alongside layouts and common section styling.
   */
  designEditor?: ComponentType<WidgetEditorProps<T>>;
  getDefaultSettings?: () => Partial<T>;
  /** Offer per-device title sizes (`settings.titleSize`) on the Design tab. */
  titleSize?: boolean;
  /**
   * Alternate layouts this block can render its data in, selectable from
   * the Design tab. The widget reads `settings.layout` while rendering
   * and should treat the first entry as the default.
   */
  layouts?: BlockLayout[];
}
