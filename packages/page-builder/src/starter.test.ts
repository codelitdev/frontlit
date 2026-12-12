import { describe, expect, it } from "vitest";
import { blockDefaults } from "./schema";
import { createDefaultLayout, createWidgetInstance } from "./starter";

describe("block starter settings", () => {
  it("seeds a new block with the defaults when the app gives no starter copy", () => {
    const hero = createWidgetInstance("hero");
    expect(hero.settings.title).toBe(blockDefaults.hero.title);
  });

  it("puts the app's starter copy over the defaults, and overrides over both", () => {
    const starter = {
      hero: { title: "Teach what you know", buttonCaption: "Browse courses" },
    };
    const hero = createWidgetInstance("hero", { buttonCaption: "Enroll" }, starter);
    expect(hero.settings.title).toBe("Teach what you know");
    expect(hero.settings.buttonCaption).toBe("Enroll");
    // Settings the app doesn't give keep their defaults.
    expect(hero.settings.alignment).toBe(blockDefaults.hero.alignment);
  });

  it("leaves blocks without starter copy alone", () => {
    const faq = createWidgetInstance("faq", undefined, { hero: { title: "Hi" } });
    expect(faq.settings.title).toBe(blockDefaults.faq.title);
  });

  it("applies starter copy to the starter layout of a blank page", () => {
    const layout = createDefaultLayout({
      faq: { title: "Questions about the course" },
    });
    const faq = layout.find((block) => block.name === "faq");
    expect(faq?.settings.title).toBe("Questions about the course");
  });
});
