import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  fileURLToPath(new URL("../components/color-mode-provider.tsx", import.meta.url)),
  "utf8",
);

describe("color mode storage", () => {
  it("writes to the device only when the visitor picks a mode", () => {
    // Nothing may be stored before the visitor acts (docs/cookie-consent.md
    // §7.2): the only write is in the setter the theme switcher calls.
    const writes = source.match(/localStorage\.setItem\(/g) ?? [];
    expect(writes).toHaveLength(1);
    const setter = source.slice(source.indexOf("const setMode = useCallback"));
    expect(setter.indexOf("localStorage.setItem(")).toBeGreaterThan(0);
    expect(setter.indexOf("localStorage.setItem(")).toBeLessThan(
      setter.indexOf("}, []);"),
    );
  });
});
