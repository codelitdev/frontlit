import { beforeEach, describe, expect, it, vi } from "vitest";

const RENDERER = "@frontlit/text-editor/renderer";

describe("loadRichText", () => {
  beforeEach(() => vi.resetModules());

  it("imports the renderer once", async () => {
    const TextRenderer = () => null;
    const imported = vi.fn(() => ({ TextRenderer }));
    vi.doMock(RENDERER, imported);
    const { loadRichText, renderRichText } = await import("./rich-text");
    const props = { json: { type: "doc" as const, content: [] } };
    expect(renderRichText(props)).toBeNull();
    expect(await Promise.all([loadRichText(), loadRichText()])).toEqual([true, true]);
    expect(imported).toHaveBeenCalledTimes(1);
    expect(renderRichText(props)?.type).toBe(TextRenderer);
  });

  it("tries again after a failure", async () => {
    vi.doMock(RENDERER, () => {
      throw new Error("offline");
    });
    const { loadRichText } = await import("./rich-text");
    expect(await loadRichText()).toBe(false);
    vi.doMock(RENDERER, () => ({ TextRenderer: () => null }));
    expect(await loadRichText()).toBe(true);
  });
});
