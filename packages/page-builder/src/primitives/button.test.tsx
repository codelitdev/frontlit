import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ThemeStyle } from "../models";
import { Button } from "./button";
import { themes } from "./themes";

const classesOf = (html: string) =>
  (html.match(/class="([^"]*)"/)?.[1] ?? "").split(" ");

describe("Button", () => {
  it("keeps an outline button's border in every theme", () => {
    for (const theme of themes) {
      const classes = classesOf(
        renderToStaticMarkup(
          <Button theme={theme.theme} variant="outline">
            Copy
          </Button>,
        ),
      );
      expect(classes, theme.id).not.toContain("border-0");
      expect(classes, theme.id).not.toContain("border-none");
      expect(
        classes.some((c) => /^border(-[248])?$/.test(c)),
        theme.id,
      ).toBe(true);
    }
  });

  it("drops a borderless theme's border-style none on outline only", () => {
    const theme = {
      interactives: { button: { border: { width: "border-0", style: "border-none" } } },
    } as ThemeStyle;
    const outline = classesOf(
      renderToStaticMarkup(
        <Button theme={theme} variant="outline">
          A
        </Button>,
      ),
    );
    const filled = classesOf(renderToStaticMarkup(<Button theme={theme}>A</Button>));
    expect(outline).not.toContain("border-none");
    expect(outline).toContain("border");
    expect(filled).toContain("border-0");
    expect(filled).toContain("border-none");
  });
});
