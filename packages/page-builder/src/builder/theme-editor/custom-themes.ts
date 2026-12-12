import type { Theme } from "../../models";

/**
 * The custom themes with `theme` saved in them: replaced in place when it is
 * already there, otherwise added. A system theme's copy ("X - Copy") reaches
 * the collection this way on its first edit or when it is used, never just
 * because the editor was opened.
 */
export function withCustomTheme(customThemes: Theme[], theme: Theme): Theme[] {
  return customThemes.some((t) => t.id === theme.id)
    ? customThemes.map((t) => (t.id === theme.id ? theme : t))
    : [...customThemes, theme];
}
