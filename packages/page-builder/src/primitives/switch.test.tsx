import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Switch } from "./switch";

describe("Switch", () => {
  it("draws off as an outline with a muted knob and on as a primary fill", () => {
    const off = renderToStaticMarkup(<Switch checked={false} />);
    const on = renderToStaticMarkup(<Switch checked />);
    expect(off).toContain('aria-checked="false"');
    expect(off).toContain("data-[state=unchecked]:border-muted-foreground");
    expect(off).toContain("data-[state=unchecked]:bg-transparent");
    expect(off).toContain("data-[state=unchecked]:bg-muted-foreground");
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain("data-[state=checked]:bg-primary");
    expect(on).toContain("data-[state=checked]:bg-primary-foreground");
    // Never the input color, which is a border tone in some themes and solid
    // foreground in others.
    expect(off).not.toContain("bg-input");
    // A theme's offset shadows (neobrutalism: 8px 8px 0) would land far off the knob.
    expect(off).toContain("shadow-none");
    expect(off).not.toMatch(/shadow-(sm|md|lg)/);
  });
});
