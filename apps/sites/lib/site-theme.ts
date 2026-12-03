import { generateThemeStyles, resolveTheme } from "@frontlit/page-builder/theme";
import type { Theme } from "@frontlit/page-builder/models";

/**
 * Site chrome (page, chat launcher + panel) follows the team-level FrontLit
 * theme. Falls back to Classic when the site has no explicit theme.
 */
export const resolveSiteTheme = resolveTheme;

/** Light-palette hex colors used by the floating launcher (inline styles). */
export function siteThemePalette(theme: Theme) {
  const light = theme.theme.colors.light;
  return {
    primary: light.primary,
    primaryForeground: light.primaryForeground,
    background: light.background,
    foreground: light.foreground,
    card: light.card,
    muted: light.muted,
    mutedForeground: light.mutedForeground,
    border: light.border,
    input: light.input,
    destructive: light.destructive,
  };
}

/**
 * Effective accent for the launcher/header: explicit chatbot accent wins,
 * otherwise the site theme primary (so the bot matches page buttons).
 */
export function resolveChatAccent(
  accentColor: string | null | undefined,
  theme: Theme,
): string {
  const trimmed = accentColor?.trim();
  if (trimmed) return trimmed;
  return theme.theme.colors.light.primary;
}

export function siteThemeStyleTag(theme: Theme, selector: string): string {
  return generateThemeStyles(theme, selector);
}

const DARK_TEXT = "#0a0a0a";
const LIGHT_TEXT = "#ffffff";

/** Text that reads on `color`: dark on light colours, white on dark ones.
 * Null for a colour that isn't hex. */
export function readableTextOn(color: string): string | null {
  const hex = color.trim().replace(/^#/, "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = Number.parseInt(full.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // White and near-black give the same contrast at about 0.18.
  return luminance > 0.18 ? DARK_TEXT : LIGHT_TEXT;
}

/** The chat's accent and the text on it. The team's own accent gets
 * whichever text reads on it; without one the theme's primary is used
 * through its CSS variables, so it follows dark mode too. */
export function resolveChatAccentColors(
  accentColor: string | null | undefined,
  theme: Theme,
): { background: string; foreground: string } {
  const trimmed = accentColor?.trim();
  if (trimmed) {
    return {
      background: trimmed,
      foreground: readableTextOn(trimmed) ?? theme.theme.colors.light.primaryForeground,
    };
  }
  return { background: "var(--primary)", foreground: "var(--primary-foreground)" };
}

/** Theme colours for the chat widget: the light palette, and the dark one
 * when the visitor's system is in dark mode (docs/chat-widget-docs.md §4.1).
 * A theme without dark colours stays light. */
export function chatThemeStyleTag(theme: Theme, selector: string): string {
  const base = generateThemeStyles(theme, selector);
  const dark = theme.theme.colors?.dark;
  if (!base || !dark) return base;
  const darkOnly = {
    ...theme,
    theme: { ...theme.theme, colors: { ...theme.theme.colors, light: dark } },
  } as Theme;
  return `${base}
@media (prefers-color-scheme: dark) {
  ${selector} { color-scheme: dark; }
  ${generateThemeStyles(darkOnly, selector)}
}`;
}
