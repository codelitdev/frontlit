import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");

function read(rel: string) {
  return readFileSync(path.join(root, rel), "utf8");
}

describe("workspace layout bundle", () => {
  it("does not load the rich-text editor on every workspace page", () => {
    const layout = read("app/(workspace)/layout.tsx");
    const provider = read("components/media/media-library-provider.tsx");
    expect(layout).toContain("@/components/media/media-library-provider");
    expect(layout).not.toContain("image-picker-provider");
    expect(layout).not.toMatch(/from "@frontlit\/text-editor/);
    expect(provider).not.toMatch(/from "@frontlit\/text-editor/);
    expect(provider).not.toContain("image-picker-provider");
  });
});
