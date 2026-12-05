import { describe, expect, it } from "vitest";
import { categoriesInUse, servicesByCategory } from "./snippets";

describe("categoriesInUse", () => {
  it("collects snippet categories and data-category attributes", () => {
    expect(
      categoriesInUse([
        {
          code: '<script src="https://www.googletagmanager.com/gtag/js"></script>',
          category: "analytics",
        },
        {
          code: `<style>a{}</style><script type="text/plain" data-category='ads'>x</script><img data-category=functional data-src="p.gif">`,
          category: "necessary",
        },
      ]),
    ).toEqual(["preferences", "analytics", "marketing"]);
  });

  it("ignores empty snippets, necessary code and snippets with nothing to gate", () => {
    expect(
      categoriesInUse([
        { code: "  ", category: "marketing" },
        { code: "<script>x()</script>", category: "necessary" },
        { code: "<style>body{}</style><meta name=a content=b>", category: "analytics" },
        { code: '<script data-category="!essential"></script>', category: "necessary" },
      ]),
    ).toEqual([]);
  });

  it("ignores comments and script bodies, and same-origin links", () => {
    expect(
      categoriesInUse([
        {
          code: `<!-- <script src="x"></script> --><link rel="stylesheet" href="/site.css">`,
          category: "analytics",
        },
        {
          code: `<script type="text/plain" data-category="marketing">document.write("<img src=p>")</script>`,
          category: "analytics",
        },
      ]),
    ).toEqual(["marketing"]);
  });

  it("counts a cross-origin link and an image nested in a container", () => {
    expect(
      categoriesInUse([
        {
          code: '<link rel="stylesheet" href="//fonts.example.com/a.css">',
          category: "preferences",
        },
        {
          code: '<div><img src="https://px.example.com/p.gif"></div>',
          category: "marketing",
        },
      ]),
    ).toEqual(["preferences", "marketing"]);
  });
});

describe("servicesByCategory", () => {
  it("lists snippet names under their category, in order and without repeats", () => {
    expect(
      servicesByCategory([
        {
          name: "PostHog",
          code: "<script>posthog.init()</script>",
          category: "analytics",
        },
        {
          name: "Cal.com",
          code: "<script>Cal('init')</script>",
          category: "preferences",
        },
        {
          name: " Google Analytics ",
          code: "<script src='https://g.co/a.js'></script>",
          category: "analytics",
        },
        {
          name: "PostHog",
          code: "<script>posthog.capture()</script>",
          category: "analytics",
        },
      ]),
    ).toEqual({ preferences: "Cal.com", analytics: "PostHog, Google Analytics" });
  });

  it("skips necessary snippets, unnamed ones and those with only tagged or inert markup", () => {
    expect(
      servicesByCategory([
        { name: "Login helper", code: "<script>x()</script>", category: "necessary" },
        { name: "", code: "<script>y()</script>", category: "analytics" },
        {
          name: "Mixed",
          code: '<script type="text/plain" data-category="marketing">z()</script>',
          category: "analytics",
        },
        { name: "Styles", code: "<style>a{}</style>", category: "preferences" },
      ]),
    ).toEqual({});
  });
});
