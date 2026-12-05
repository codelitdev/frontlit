import {
  type Category,
  normalizeCategory,
  type OptionalCategory,
  optionalCategories,
  sortCategories,
} from "./categories";

/**
 * The category of a code field: one category, or a list that must all be
 * accepted (Wix's "Analytics and marketing"). `necessary` runs at once.
 */
export type FieldCategory = Category | readonly Category[];

/**
 * When a node of injected code may run: once every category is accepted, or
 * with `negate` (CookieConsent's `data-category="!analytics"`), once the
 * visitor has decided and has not accepted them.
 */
export type Gate = { categories: OptionalCategory[]; negate: boolean };

/** The part of a DOM element the gating rules read. */
export interface ElementLike {
  tagName: string;
  getAttribute(name: string): string | null;
  querySelector?(selectors: string): unknown;
}

/** Elements that load or run something; gated by the field's category. */
const GATED_TAGS = new Set(["SCRIPT", "IFRAME", "IMG", "NOSCRIPT", "OBJECT", "EMBED"]);
/** Inline styles and meta tags never load anything themselves. */
const NEVER_GATED_TAGS = new Set(["STYLE", "META"]);
const GATED_DESCENDANTS = "script, iframe, img, noscript, object, embed, link[href]";

/** `data-category`'s category and whether it is negated (`!analytics`), or null. */
function taggedCategory(
  value: string | null,
): { category: Category; negate: boolean } | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const negate = trimmed.startsWith("!");
  const category = normalizeCategory(negate ? trimmed.slice(1) : trimmed);
  return category ? { category, negate } : null;
}

/** Whether `href` points to another origin than the page's. */
export function isCrossOrigin(href: string | null, pageOrigin?: string): boolean {
  if (!href?.trim()) return false;
  try {
    const base = pageOrigin ?? "https://page.invalid";
    return new URL(href, base).origin !== new URL(base).origin;
  } catch {
    return false;
  }
}

/**
 * When a top-level element of injected code may run, or null to run it at
 * once.
 *
 * - Tagged markup (`data-category`, aliases accepted) uses its own category,
 *   whatever the field's.
 * - Inline `<style>` and `<meta>` are never gated.
 * - `<script>`, `<iframe>`, `<img>`, `<noscript>`, `<object>`, `<embed>`, a
 *   `<link>` to another origin, and any element containing one of them wait
 *   for the field's category.
 */
export function gateFor(
  element: ElementLike,
  fieldCategory: FieldCategory,
  pageOrigin?: string,
): Gate | null {
  const tag = element.tagName.toUpperCase();
  const tagged = taggedCategory(element.getAttribute("data-category"));
  if (tagged) {
    const categories = optionalCategories(tagged.category);
    if (!categories.length && !tagged.negate) return null;
    return { categories, negate: tagged.negate };
  }
  if (NEVER_GATED_TAGS.has(tag)) return null;
  const categories = optionalCategories(fieldCategory);
  if (!categories.length) return null;
  const gated =
    GATED_TAGS.has(tag) ||
    (tag === "LINK" && isCrossOrigin(element.getAttribute("href"), pageOrigin)) ||
    Boolean(element.querySelector?.(GATED_DESCENDANTS));
  return gated ? { categories, negate: false } : null;
}

/** Whether a node with `gate` may run under the visitor's current decision. */
export function shouldActivate(
  gate: Gate | null,
  consent: { validConsent(): boolean; acceptedCategory(category: Category): boolean },
): boolean {
  if (!gate) return true;
  const accepted = gate.categories.every((category) =>
    consent.acceptedCategory(category),
  );
  return gate.negate ? consent.validConsent() && !accepted : accepted;
}

/**
 * The node to insert for an element of injected code. Scripts are recreated
 * so they execute. Tagged markup is activated as CookieConsent does: a
 * script gets its `data-type` back as `type` (default `text/javascript`),
 * and `data-src` becomes `src`.
 */
export function prepareForActivation(element: Element, doc: Document): Element {
  const isScript = element.tagName.toUpperCase() === "SCRIPT";
  let node = element;
  if (isScript) {
    const script = doc.createElement("script");
    for (const attr of Array.from(element.attributes)) {
      script.setAttribute(attr.name, attr.value);
    }
    script.text = element.textContent ?? "";
    node = script;
  }
  if (taggedCategory(element.getAttribute("data-category"))) {
    if (isScript) {
      node.setAttribute("type", node.getAttribute("data-type") || "text/javascript");
      node.removeAttribute("data-type");
    }
    const src = node.getAttribute("data-src");
    if (src !== null) {
      node.setAttribute("src", src);
      node.removeAttribute("data-src");
    }
  }
  return node;
}

/** Opening tags of the markup, ignoring comments and what is inside scripts. */
function openingTags(html: string): Array<{ tag: string; attrs: string }> {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi, "$1");
  const tags: Array<{ tag: string; attrs: string }> = [];
  for (const match of stripped.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*)?>/g)) {
    tags.push({ tag: match[1].toUpperCase(), attrs: match[2] ?? "" });
  }
  return tags;
}

function attributeOf(attrs: string, name: string): string | null {
  const match = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
    "i",
  ).exec(attrs);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? "";
}

/**
 * The optional categories the banner must list for these code fields: every
 * category named in a `data-category` attribute, plus a field's own category
 * when it has untagged markup that `gateFor` would gate. Reads the HTML as
 * text (comments and script bodies ignored), so it also runs on the server.
 * A `<link>` counts when its `href` is absolute or protocol-relative.
 */
export function categoriesInUse(
  fields: ReadonlyArray<{ html?: string | null; category: FieldCategory }>,
): OptionalCategory[] {
  const found = new Set<OptionalCategory>();
  for (const { html, category } of fields) {
    if (!html?.trim()) continue;
    let untagged = false;
    for (const { tag, attrs } of openingTags(html)) {
      const tagged = taggedCategory(attributeOf(attrs, "data-category"));
      if (tagged) {
        for (const id of optionalCategories(tagged.category)) found.add(id);
        continue;
      }
      if (tag === "LINK") {
        if (/^(?:https?:)?\/\//i.test((attributeOf(attrs, "href") ?? "").trim())) {
          untagged = true;
        }
      } else if (GATED_TAGS.has(tag)) {
        untagged = true;
      }
    }
    if (untagged) for (const id of optionalCategories(category)) found.add(id);
  }
  return sortCategories(found);
}
