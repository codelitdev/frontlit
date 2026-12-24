import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmbedWidget } from "../blocks/embed/widget";
import { themes } from "../primitives/themes";
import { heightFromMessage, sandboxDocument } from "./sandboxed-embed";

const content = `<p>Hi</p><script>parent.document.title="x"</script>`;

function render(editing: boolean) {
  return renderToStaticMarkup(
    <EmbedWidget
      settings={{ contentType: "script", content }}
      state={{ theme: themes[0]! } as never}
      pageData={{}}
      editing={editing}
    />,
  );
}

describe("script embeds in the editor", () => {
  it("run in a frame without the admin app's origin", () => {
    const html = render(true);
    expect(html).toContain('sandbox="allow-scripts allow-popups allow-forms"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).not.toContain("<script>");
  });

  it("stay inline on the published site", () => {
    const html = render(false);
    expect(html).not.toContain("<iframe");
    expect(html).toContain('<template shadowrootmode="open">');
  });

  it("keep the snippet in its shadow root with the inherited styles", () => {
    const doc = sandboxDocument(content, "color:red;", true);
    expect(doc).toContain("html{color:red;}");
    expect(doc).toMatch(
      /<div id="embed" class="dark"><template shadowrootmode="open">/,
    );
  });

  it("take only a finite, capped height from their own frame", () => {
    const frame = {} as Window;
    const from = (source: unknown, data: unknown) =>
      heightFromMessage({ source, data } as MessageEvent, frame);
    expect(from(frame, { embedHeight: 120.4 })).toBe(121);
    expect(from(frame, { embedHeight: 1e9 })).toBe(10_000);
    expect(from({}, { embedHeight: 120 })).toBeNull();
    for (const data of [null, "120", { embedHeight: "120" }, { embedHeight: NaN }])
      expect(from(frame, data)).toBeNull();
  });
});
