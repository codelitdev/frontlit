import { describe, expect, it } from "vitest";
import type { Category } from "./categories";
import {
  categoriesInUse,
  type Gate,
  gateFor,
  isCrossOrigin,
  prepareForActivation,
  shouldActivate,
} from "./markup";

/** Just enough of a DOM element for the gating rules. */
class FakeElement {
  tagName: string;
  attrs: Map<string, string>;
  textContent: string;
  text = "";
  descendants: string[];
  constructor(
    tag: string,
    attrs: Record<string, string> = {},
    options: { text?: string; descendants?: string[] } = {},
  ) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map(Object.entries(attrs));
    this.textContent = options.text ?? "";
    this.descendants = options.descendants ?? [];
  }
  get attributes() {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  querySelector(selectors: string) {
    const tags = selectors.split(",").map((s) => s.trim().replace(/\[.*$/, ""));
    return this.descendants.some((tag) => tags.includes(tag)) ? {} : null;
  }
}

const el = (...args: ConstructorParameters<typeof FakeElement>) =>
  new FakeElement(...args);
const fakeDocument = {
  createElement: (tag: string) => new FakeElement(tag),
} as unknown as Document;
const prepare = (element: FakeElement) =>
  prepareForActivation(
    element as unknown as Element,
    fakeDocument,
  ) as unknown as FakeElement;

const ORIGIN = "https://school.example.com";
const both: Category[] = ["analytics", "marketing"];

describe("untagged markup", () => {
  it("gates elements that load or run something by the field category", () => {
    for (const tag of ["script", "iframe", "img", "noscript", "object", "embed"]) {
      expect(gateFor(el(tag), "analytics", ORIGIN)).toEqual({
        categories: ["analytics"],
        negate: false,
      });
    }
    expect(gateFor(el("script", { src: "https://x.test/a.js" }), both, ORIGIN)).toEqual(
      {
        categories: ["analytics", "marketing"],
        negate: false,
      },
    );
  });

  it("never gates inline styles and meta tags", () => {
    expect(gateFor(el("style"), "marketing", ORIGIN)).toBeNull();
    expect(
      gateFor(el("meta", { name: "x", content: "y" }), "marketing", ORIGIN),
    ).toBeNull();
  });

  it("gates links only to other origins", () => {
    const fonts = el("link", {
      rel: "stylesheet",
      href: "https://fonts.googleapis.com/css",
    });
    expect(gateFor(fonts, "preferences", ORIGIN)).toEqual({
      categories: ["preferences"],
      negate: false,
    });
    expect(
      gateFor(
        el("link", { rel: "stylesheet", href: "/site.css" }),
        "analytics",
        ORIGIN,
      ),
    ).toBeNull();
    expect(
      gateFor(el("link", { href: `${ORIGIN}/a.css` }), "analytics", ORIGIN),
    ).toBeNull();
    expect(isCrossOrigin("//cdn.test/a.css", ORIGIN)).toBe(true);
    expect(isCrossOrigin("https://cdn.test/a.css")).toBe(true);
    expect(isCrossOrigin("/a.css")).toBe(false);
    expect(isCrossOrigin(null, ORIGIN)).toBe(false);
  });

  it("gates containers holding something that loads", () => {
    expect(
      gateFor(el("div", {}, { descendants: ["img"] }), "marketing", ORIGIN),
    ).toEqual({
      categories: ["marketing"],
      negate: false,
    });
    expect(
      gateFor(el("div", {}, { descendants: ["p"] }), "marketing", ORIGIN),
    ).toBeNull();
  });

  it("runs necessary code at once", () => {
    expect(gateFor(el("script"), "necessary", ORIGIN)).toBeNull();
    expect(gateFor(el("iframe"), ["necessary"], ORIGIN)).toBeNull();
  });
});

describe("tagged markup", () => {
  it("uses data-category over the field category, with aliases", () => {
    const script = el("script", { type: "text/plain", "data-category": "statistics" });
    expect(gateFor(script, "necessary", ORIGIN)).toEqual({
      categories: ["analytics"],
      negate: false,
    });
    expect(
      gateFor(el("iframe", { "data-category": "ads" }), "analytics", ORIGIN),
    ).toEqual({
      categories: ["marketing"],
      negate: false,
    });
    expect(
      gateFor(el("script", { "data-category": "essential" }), both, ORIGIN),
    ).toBeNull();
  });

  it("reads the ! prefix as 'runs when the category is off'", () => {
    expect(
      gateFor(
        el("script", { type: "text/plain", "data-category": "!analytics" }),
        both,
        ORIGIN,
      ),
    ).toEqual({ categories: ["analytics"], negate: true });
  });

  it("falls back to the field category for unknown names", () => {
    expect(
      gateFor(el("img", { "data-category": "social" }), "marketing", ORIGIN),
    ).toEqual({
      categories: ["marketing"],
      negate: false,
    });
  });

  it("activates scripts with data-type and data-src", () => {
    const script = el(
      "script",
      {
        type: "text/plain",
        "data-category": "analytics",
        "data-type": "module",
        "data-src": "https://x.test/a.js",
        async: "",
      },
      { text: "console.log(1)" },
    );
    const active = prepare(script);
    expect(active).not.toBe(script);
    expect(active.getAttribute("type")).toBe("module");
    expect(active.getAttribute("src")).toBe("https://x.test/a.js");
    expect(active.getAttribute("data-src")).toBeNull();
    expect(active.getAttribute("data-type")).toBeNull();
    expect(active.getAttribute("async")).toBe("");
    expect(active.text).toBe("console.log(1)");

    const inline = prepare(
      el("script", { type: "text/plain", "data-category": "analytics" }),
    );
    expect(inline.getAttribute("type")).toBe("text/javascript");
  });

  it("moves data-src to src on iframes and images", () => {
    const iframe = el("iframe", {
      "data-category": "marketing",
      "data-src": "https://y.test",
    });
    const active = prepare(iframe);
    expect(active).toBe(iframe);
    expect(active.getAttribute("src")).toBe("https://y.test");
    expect(active.getAttribute("data-src")).toBeNull();
  });

  it("recreates untagged scripts unchanged", () => {
    const script = el(
      "script",
      { type: "text/plain", "data-src": "x" },
      { text: "a()" },
    );
    const active = prepare(script);
    expect(active).not.toBe(script);
    expect(active.getAttribute("type")).toBe("text/plain");
    expect(active.getAttribute("data-src")).toBe("x");
    expect(active.text).toBe("a()");
  });
});

describe("shouldActivate", () => {
  const consent = (valid: boolean, accepted: Category[]) => ({
    validConsent: () => valid,
    acceptedCategory: (category: Category) =>
      category === "necessary" || accepted.includes(category),
  });

  it("needs every category of the gate", () => {
    const g: Gate = { categories: ["analytics", "marketing"], negate: false };
    expect(shouldActivate(null, consent(false, []))).toBe(true);
    expect(shouldActivate(g, consent(false, []))).toBe(false);
    expect(shouldActivate(g, consent(true, ["analytics"]))).toBe(false);
    expect(shouldActivate(g, consent(true, ["analytics", "marketing"]))).toBe(true);
  });

  it("runs negated nodes only after a decision without the category", () => {
    const gate: Gate = { categories: ["analytics"], negate: true };
    expect(shouldActivate(gate, consent(false, []))).toBe(false);
    expect(shouldActivate(gate, consent(true, []))).toBe(true);
    expect(shouldActivate(gate, consent(true, ["analytics"]))).toBe(false);
  });
});

describe("categoriesInUse", () => {
  it("collects field categories and data-category attributes", () => {
    expect(
      categoriesInUse([
        {
          html: '<script src="https://www.googletagmanager.com/gtag/js"></script>',
          category: "analytics",
        },
        {
          html: `<style>a{}</style><script type="text/plain" data-category='ads'>x</script><img data-category=functional data-src="p.gif">`,
          category: "necessary",
        },
      ]),
    ).toEqual(["preferences", "analytics", "marketing"]);
  });

  it("ignores empty fields, necessary code and fields with nothing to gate", () => {
    expect(
      categoriesInUse([
        { html: "  ", category: "marketing" },
        { html: null, category: "analytics" },
        { html: "<script>x()</script>", category: "necessary" },
        {
          html: "<style>body{}</style><meta name=a content=b>",
          category: ["analytics", "marketing"],
        },
        { html: '<script data-category="!essential"></script>', category: "necessary" },
      ]),
    ).toEqual([]);
  });

  it("adds both categories of 'Analytics and marketing'", () => {
    expect(
      categoriesInUse([{ html: "<iframe src=x></iframe>", category: both }]),
    ).toEqual(["analytics", "marketing"]);
  });

  it("ignores comments and script bodies, and same-origin links", () => {
    expect(
      categoriesInUse([
        {
          html: `<!-- <script src="x"></script> --><link rel="stylesheet" href="/site.css">`,
          category: "analytics",
        },
        {
          html: `<script type="text/plain" data-category="marketing">document.write("<img src=p>")</script>`,
          category: "analytics",
        },
      ]),
    ).toEqual(["marketing"]);
  });

  it("counts a cross-origin link and an image nested in a container", () => {
    expect(
      categoriesInUse([
        {
          html: '<link rel="stylesheet" href="//fonts.example.com/a.css">',
          category: "preferences",
        },
        {
          html: '<div><img src="https://px.example.com/p.gif"></div>',
          category: "marketing",
        },
      ]),
    ).toEqual(["preferences", "marketing"]);
  });
});
