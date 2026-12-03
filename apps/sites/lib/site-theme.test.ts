import { describe, expect, it } from "vitest";
import { themes } from "@frontlit/page-builder/primitives";
import {
  chatThemeStyleTag,
  readableTextOn,
  resolveChatAccentColors,
  siteThemeStyleTag,
} from "./site-theme";
import { resolveSiteTheme } from "./site-theme";

describe("resolveSiteTheme", () => {
  it("resolves a built-in team theme by its logical id", () => {
    expect(resolveSiteTheme("studio", null).id).toBe("studio");
  });

  it("uses a saved custom team theme style", () => {
    const style = {
      colors: {
        light: { primary: "#123456" },
        dark: { primary: "#abcdef" },
      },
    };

    expect(resolveSiteTheme("thm_custom", style)).toMatchObject({
      id: "thm_custom",
      name: "Custom",
      theme: style,
    });
  });

  it("falls back to Classic for a missing or unknown reference", () => {
    expect(resolveSiteTheme(null, null).id).toBe("classic");
    expect(resolveSiteTheme("unknown", null).id).toBe("classic");
  });
});

describe("siteThemeStyleTag", () => {
  it("emits complete CSS colors under the requested scope", () => {
    const css = siteThemeStyleTag(
      themes.find((theme) => theme.id === "midnight")!,
      '[data-theme-scope="chat"]',
    );

    expect(css).toContain('[data-theme-scope="chat"] {');
    expect(css).toContain("--primary: hsl(207 82% 66%);");
    expect(css).not.toContain(".pb-theme {");
  });
});

describe("readableTextOn", () => {
  it("puts dark text on light accents and white on dark ones", () => {
    expect(readableTextOn("#fde047")).toBe("#0a0a0a");
    expect(readableTextOn("#fff")).toBe("#0a0a0a");
    expect(readableTextOn("#1d4ed8")).toBe("#ffffff");
    expect(readableTextOn("#18181b")).toBe("#ffffff");
  });

  it("returns null for colours it can't read", () => {
    expect(readableTextOn("oklch(0.7 0.1 200)")).toBeNull();
  });
});

describe("resolveChatAccentColors", () => {
  const theme = resolveSiteTheme("classic", null);

  it("uses the team's accent with readable text on it", () => {
    expect(resolveChatAccentColors("#facc15", theme)).toEqual({
      background: "#facc15",
      foreground: "#0a0a0a",
    });
  });

  it("follows the theme's primary, light or dark, without an accent", () => {
    expect(resolveChatAccentColors(null, theme)).toEqual({
      background: "var(--primary)",
      foreground: "var(--primary-foreground)",
    });
  });
});

describe("chatThemeStyleTag", () => {
  it("adds the dark colours under the visitor's dark mode", () => {
    const theme = resolveSiteTheme("classic", null);
    const css = chatThemeStyleTag(theme, "[data-chat-panel]");
    const [light, dark] = css.split("@media (prefers-color-scheme: dark)");
    expect(light).toContain("--background");
    expect(dark).toContain("color-scheme: dark");
    // Classic's dark background, not its light one.
    expect(dark).toContain(
      siteThemeStyleTag(theme, "x").match(
        /:is\(\.dark, \.dark \*\) \{\s*--background: ([^;]+);/,
      )?.[1],
    );
  });
});
