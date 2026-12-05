"use client";

import { useEffect, useRef } from "react";
import {
  type FieldCategory,
  type Gate,
  gateFor,
  prepareForActivation,
  shouldActivate,
} from "./core/markup";
import type { CodeSnippet } from "./core/snippets";
import type { ConsentStore } from "./core/store";
import { useConsentState, useConsentStore } from "./provider";

type Section = "head" | "body";

/** Marks the nodes `InjectedCode` added, by section. */
export const INJECTED_CODE_ATTRIBUTE = "data-code-injection";

type PendingNode = { marker: Comment; element: Element; gate: Gate; done: boolean };
type Injection = { key: string; nodes: Node[]; pending: PendingNode[] };

// Per document and by content, so a remount (or React's strict-mode double
// effect) doesn't run unchanged code twice, and several `InjectedCode`s
// don't remove each other's nodes.
const injections = new WeakMap<Document, Map<string, Injection>>();

function mark(node: Element, section: Section): Element {
  node.setAttribute(INJECTED_CODE_ATTRIBUTE, section);
  return node;
}

function injectionsOf(doc: Document): Map<string, Injection> {
  let byKey = injections.get(doc);
  if (!byKey) {
    byKey = new Map();
    injections.set(doc, byKey);
  }
  return byKey;
}

function injectionKey(section: Section, html: string, category: FieldCategory) {
  return JSON.stringify([section, html, category]);
}

/** Removes the nodes of an earlier injection whose code has changed. */
function remove(key: string) {
  const byKey = injectionsOf(document);
  for (const node of byKey.get(key)?.nodes ?? []) (node as ChildNode).remove();
  byKey.delete(key);
}

/**
 * Parses `html` into `document[section]`, unless the same code is already
 * there. Nodes that may run now are added; gated ones leave an empty comment
 * where they belong until `activate`.
 */
function inject(section: Section, html: string, category: FieldCategory): Injection {
  const byKey = injectionsOf(document);
  const key = injectionKey(section, html, category);
  const existing = byKey.get(key);
  if (existing) return existing;

  // A template parses inertly: images don't load and scripts don't run
  // until a node is moved into the page.
  const template = document.createElement("template");
  template.innerHTML = html;
  const injection: Injection = { key, nodes: [], pending: [] };
  for (const element of Array.from(template.content.children)) {
    const gate = gateFor(element, category, window.location.origin);
    if (gate) {
      const marker = document.createComment("");
      document[section].appendChild(marker);
      injection.nodes.push(marker);
      injection.pending.push({ marker, element, gate, done: false });
    } else {
      const node = mark(prepareForActivation(element, document), section);
      document[section].appendChild(node);
      injection.nodes.push(node);
    }
  }
  byKey.set(key, injection);
  return injection;
}

/** Inserts the gated nodes the visitor's decision now allows, each once. */
function activate(section: Section, injection: Injection, store: ConsentStore | null) {
  const consent = store ?? { validConsent: () => false, acceptedCategory: () => true };
  for (const pending of injection.pending) {
    if (pending.done || !shouldActivate(pending.gate, consent)) continue;
    const node = mark(prepareForActivation(pending.element, document), section);
    pending.marker.replaceWith(node);
    injection.nodes.push(node);
    pending.done = true;
  }
}

function runWhenIdle(callback: () => void, timeout: number): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(callback, { timeout });
    return () => window.cancelIdleCallback(handle);
  }
  const handle = window.setTimeout(callback, Math.min(timeout, 1000));
  return () => window.clearTimeout(handle);
}

/**
 * Adds the site owner's code snippets to `<head>` or `<body>`, in order, so
 * their scripts execute once the browser is idle. Under a `ConsentProvider`,
 * nodes that load or run something wait for consent:
 *
 * - tagged markup (`type="text/plain"` plus `data-category`, `data-src`,
 *   `data-type`, `!category`) follows CookieConsent;
 * - untagged scripts, iframes, images, `<noscript>`, `<object>`, `<embed>`
 *   and links to other origins wait for the snippet's `category`;
 *   `necessary` runs at once.
 *
 * Accepting a category later activates its nodes without a reload. Outside
 * a provider everything runs at once. A snippet whose code, location or
 * category changes is removed and added again; unchanged ones stay.
 */
export function InjectedCode({
  snippets,
}: {
  snippets?: ReadonlyArray<Pick<CodeSnippet, "code" | "location" | "category">> | null;
}) {
  const store = useConsentStore();
  const state = useConsentState(store);
  const snippetsKey = JSON.stringify(
    (snippets ?? [])
      .filter((snippet) => snippet.code?.trim())
      .map(({ code, location, category }) => [location, code, category]),
  );
  // This instance's injections, to remove when its snippets change.
  const current = useRef<string[]>([]);

  useEffect(() => {
    // Wait for the provider to read the cookie and send the Consent Mode
    // default before anything runs.
    if (!state.ready) return;
    return runWhenIdle(() => {
      const list = JSON.parse(snippetsKey) as [Section, string, FieldCategory][];
      const keys = list.map(([section, html, category]) =>
        injectionKey(section, html, category),
      );
      for (const previous of current.current) {
        if (!keys.includes(previous)) remove(previous);
      }
      current.current = keys;
      for (const [section, html, category] of list) {
        activate(section, inject(section, html, category), store);
      }
    }, 3000);
  }, [snippetsKey, store, state]);

  return null;
}
