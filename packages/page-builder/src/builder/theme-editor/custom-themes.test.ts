import { describe, expect, it } from "vitest";
import type { Theme } from "../../models";
import { withCustomTheme } from "./custom-themes";

const theme = (id: string, name: string) =>
  ({ id, name, theme: {} }) as unknown as Theme;

describe("withCustomTheme", () => {
  it("adds a theme the collection doesn't have yet, such as a system theme's first-edited copy", () => {
    const existing = [theme("a", "Mine")];
    expect(
      withCustomTheme(existing, theme("b", "Terminal - Copy")).map((t) => t.id),
    ).toEqual(["a", "b"]);
  });

  it("replaces a theme already in the collection in place", () => {
    const existing = [theme("a", "Mine"), theme("b", "Terminal - Copy")];
    const updated = withCustomTheme(existing, theme("b", "Ocean"));
    expect(updated.map((t) => t.name)).toEqual(["Mine", "Ocean"]);
    expect(updated).toHaveLength(2);
  });
});
