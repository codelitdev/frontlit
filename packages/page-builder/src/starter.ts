import type { Theme, WidgetInstance } from "./models";
import { generateUniqueId } from "./utils";
import { themes } from "./primitives";
import { blockRegistry } from "./registry";

/**
 * Starter copy an app gives new blocks, keyed by block name, such as its own
 * hero title or FAQ questions. It's written into a block when the block is
 * added, so it's stored with the page like text the author typed. Block
 * defaults stay neutral and the same in every app.
 */
export type BlockStarterSettings = Partial<Record<string, Record<string, unknown>>>;

/**
 * Creates a new widget instance for the given block name, seeded with that
 * block's default settings, then the app's starter copy, then `overrides`.
 */
export function createWidgetInstance(
  name: string,
  overrides?: Record<string, unknown>,
  starter?: BlockStarterSettings,
): WidgetInstance {
  const definition = blockRegistry[name];
  return {
    widgetId: generateUniqueId(),
    name,
    deletable: !["header", "footer", "data-slot"].includes(name),
    moveable: !["header", "footer"].includes(name),
    shared: ["header", "footer"].includes(name),
    settings: {
      ...(definition?.getDefaultSettings?.() ?? {}),
      ...(starter?.[name] ?? {}),
      ...(overrides ?? {}),
    },
  };
}

/** Fills each block's unset settings with its defaults. Saved layouts omit
 * settings equal to a default (the renderer merges them back), so the
 * builder's panels need them filled in to show what's on the canvas. */
export function withDefaultSettings(layout: WidgetInstance[]): WidgetInstance[] {
  return layout.map((widget) => {
    const defaults = blockRegistry[widget.name]?.getDefaultSettings?.();
    return defaults
      ? { ...widget, settings: { ...defaults, ...widget.settings } }
      : widget;
  });
}

/** Ensures a builder layout always has one locked header and footer.
 * API validation remains the hard boundary; this repair keeps legacy/empty
 * initial layouts usable and prevents the UI from ever presenting a page
 * without its shared navigation shell. */
export function ensureRequiredSharedWidgets(
  layout: WidgetInstance[],
): WidgetInstance[] {
  const header =
    layout.find((widget) => widget.name === "header") ?? createWidgetInstance("header");
  const footer =
    layout.find((widget) => widget.name === "footer") ?? createWidgetInstance("footer");
  const body = layout.filter((widget) => !["header", "footer"].includes(widget.name));

  return [
    {
      ...header,
      name: "header",
      deletable: false,
      moveable: false,
      shared: true,
    },
    ...body,
    {
      ...footer,
      name: "footer",
      deletable: false,
      moveable: false,
      shared: true,
    },
  ];
}

/** The default theme new pages start out with. */
export function getDefaultTheme(): Theme {
  return themes[0];
}

/**
 * A complete, ready-to-render landing page layout showcasing every
 * available block — used both as the FrontLit marketing landing page and
 * as the page builder demo's starting point.
 */
export function createDefaultLayout(starter?: BlockStarterSettings): WidgetInstance[] {
  return ensureRequiredSharedWidgets([
    createWidgetInstance("header", { ctaHref: "/builder" }, starter),
    createWidgetInstance("hero", { buttonAction: "/builder" }, starter),
    createWidgetInstance("featured", undefined, starter),
    createWidgetInstance("content", undefined, starter),
    createWidgetInstance("pricing", undefined, starter),
    createWidgetInstance("faq", undefined, starter),
    createWidgetInstance("email-form", undefined, starter),
    createWidgetInstance("footer", undefined, starter),
  ]);
}
