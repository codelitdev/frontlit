import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ThemeStyle } from "../models";
import { MessageBubble } from "./message-bubble";

describe("MessageBubble", () => {
  it("puts a visitor message on the given accent", () => {
    const html = renderToStaticMarkup(
      <MessageBubble
        from="visitor"
        accent={{ background: "#123456", foreground: "#fff" }}
      >
        Hi
      </MessageBubble>,
    );
    expect(html).toContain('data-from="visitor"');
    expect(html).toContain("background-color:#123456");
    expect(html).toContain("color:#fff");
  });

  it("follows the theme's card corners and body font", () => {
    const theme = {
      typography: { text2: { fontFamily: "font-serif" } },
      interactives: { card: { border: { radius: "rounded-none" } } },
    } as unknown as ThemeStyle;
    const html = renderToStaticMarkup(
      <MessageBubble from="team" theme={theme}>
        Hello
      </MessageBubble>,
    );
    expect(html).toContain("rounded-none");
    expect(html).toContain("font-serif");
    expect(html).toContain("bg-muted");
    expect(html).not.toContain("rounded-2xl");
  });
});
