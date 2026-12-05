import type React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defaultPageBuilderLabels, resolvePageBuilderLabels } from "../labels";
import { themes } from "../primitives/themes";
import type { ConsentConfig } from "./core/store";
import {
  ConsentBanner,
  ConsentGate,
  ConsentProvider,
  InjectedCode,
  isCookieSettingsClick,
  PreferencesBody,
  showPreferences,
  useConsent,
} from "./index";

const theme = themes[0].theme;
const labels = defaultPageBuilderLabels;
const noop = () => {};

const config: ConsentConfig = {
  revision: 1,
  categories: [{ id: "analytics", services: "Google Analytics" }, { id: "marketing" }],
  cookie: { name: "site_consent" },
};

const buttons = (html: string) =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map((match) => ({
    className: /class="([^"]*)"/.exec(match[1])?.[1],
    text: match[2],
  }));

describe("cookie banner", () => {
  const render = (props: Partial<React.ComponentProps<typeof ConsentBanner>> = {}) =>
    renderToStaticMarkup(
      <ConsentBanner
        theme={theme}
        labels={labels}
        onAcceptAll={noop}
        onRejectAll={noop}
        onManagePreferences={noop}
        {...props}
      />,
    );

  it("has three equal-weight buttons", () => {
    const found = buttons(render());
    expect(found.map((button) => button.text)).toEqual([
      "Accept all",
      "Reject all",
      "Manage preferences",
    ]);
    expect(new Set(found.map((button) => button.className)).size).toBe(1);
  });

  it("is a labelled, non-modal dialog with the site's text and policy link", () => {
    const html = render({
      title: "Cookies at Acme",
      description: "We'd like to measure visits.",
      policyUrl: "/privacy",
    });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="false"');
    expect(html).toMatch(/aria-labelledby="([^"]+)".*id="\1"/);
    expect(html).toContain("Cookies at Acme");
    expect(html).toContain("We&#x27;d like to measure visits.");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain("Privacy policy");
    // The link sits in the sentence, at the sentence's size, not the theme's link size.
    expect(html).toMatch(
      /class="[^"]*text-\[length:inherit\][^"]*leading-\[inherit\][^"]*">Privacy policy/,
    );
    expect(render()).toContain(labels.cookieBannerTitle);
    expect(render()).not.toContain("href=");
  });

  it("follows the labels", () => {
    const html = render({
      labels: resolvePageBuilderLabels({
        acceptAll: "Tout accepter",
        rejectAll: "Tout refuser",
      }),
    });
    expect(html).toContain("Tout accepter");
    expect(html).toContain("Tout refuser");
  });
});

describe("preferences", () => {
  const render = (selected: ("analytics" | "marketing")[] = []) =>
    renderToStaticMarkup(
      <PreferencesBody
        theme={theme}
        labels={labels}
        categories={config.categories}
        necessaryCookies={[{ name: "session", description: "Keeps you signed in" }]}
        selected={selected}
        onToggle={noop}
      />,
    );

  it("lists Necessary first, always active, with the host's cookies", () => {
    const html = render();
    expect(html.indexOf("Necessary")).toBeLessThan(html.indexOf("Analytics"));
    expect(html.indexOf("Analytics")).toBeLessThan(html.indexOf("Marketing"));
    expect(html).toContain("Always active");
    // The name is literal code, so a theme's uppercase captions can't change it.
    expect(html).toMatch(
      /<code[^>]*normal-case[^>]*>session<\/code>: Keeps you signed in/,
    );
    expect(html).toContain("Services used: Google Analytics");
    expect(html).not.toContain("Preferences<");
  });

  it("starts with every switch off", () => {
    const switches = [...render().matchAll(/role="switch"[^>]*aria-checked="(\w+)"/g)];
    expect(switches.map((match) => match[1])).toEqual(["false", "false"]);
    const on = [
      ...render(["marketing"]).matchAll(/role="switch"[^>]*aria-checked="(\w+)"/g),
    ];
    expect(on.map((match) => match[1])).toEqual(["false", "true"]);
  });
});

describe("ConsentProvider", () => {
  it("renders only its children without categories in use", () => {
    const html = renderToStaticMarkup(
      <ConsentProvider config={{ ...config, categories: [] }} theme={theme}>
        <main>Page</main>
      </ConsentProvider>,
    );
    expect(html).toBe("<main>Page</main>");
  });

  it("renders no banner before the cookie is read", () => {
    const html = renderToStaticMarkup(
      <ConsentProvider config={config} theme={theme}>
        <main>Page</main>
      </ConsentProvider>,
    );
    expect(html).toBe("<main>Page</main>");
  });

  it("gates content until consent, and runs everything without a provider", () => {
    function Probe() {
      const consent = useConsent();
      return <span>{`${consent.ready}:${consent.acceptedCategory("analytics")}`}</span>;
    }
    const gated = (
      <>
        <ConsentGate category="marketing" fallback={<em>Load content</em>}>
          <iframe title="video" />
        </ConsentGate>
        <ConsentGate category="necessary">
          <b>Form</b>
        </ConsentGate>
        <Probe />
        <InjectedCode
          snippets={[
            { code: "<script>x()</script>", location: "head", category: "analytics" },
          ]}
        />
      </>
    );
    const managed = renderToStaticMarkup(
      <ConsentProvider config={config}>{gated}</ConsentProvider>,
    );
    expect(managed).toContain("<em>Load content</em>");
    expect(managed).not.toContain("<iframe");
    expect(managed).not.toContain("<b>Form</b>");
    expect(managed).toContain("false:false");

    const unmanaged = renderToStaticMarkup(gated);
    expect(unmanaged).toContain("<iframe");
    expect(unmanaged).toContain("<b>Form</b>");
    expect(unmanaged).toContain("true:true");
    expect(unmanaged).not.toContain("<script");
  });

  it("opens preferences from #cookie-settings links", () => {
    const target = (insideLink: boolean) => ({
      closest: (selector: string) =>
        insideLink && selector === 'a[href="#cookie-settings"]' ? {} : null,
    });
    expect(
      isCookieSettingsClick({ target: target(true) as unknown as EventTarget }),
    ).toBe(true);
    expect(
      isCookieSettingsClick({ target: target(false) as unknown as EventTarget }),
    ).toBe(false);
    expect(isCookieSettingsClick({ target: null })).toBe(false);
    expect(() => showPreferences()).not.toThrow();
  });
});
