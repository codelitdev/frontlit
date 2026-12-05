/** Cookie consent categories (Cookiebot, Shopify and Wix use the same four). */
export type Category = "necessary" | "preferences" | "analytics" | "marketing";
export type OptionalCategory = Exclude<Category, "necessary">;

/** Every category, in the order the banner lists them. */
export const CATEGORIES: readonly Category[] = [
  "necessary",
  "preferences",
  "analytics",
  "marketing",
];

export const OPTIONAL_CATEGORIES: readonly OptionalCategory[] = [
  "preferences",
  "analytics",
  "marketing",
];

/** Names other consent tools use for our categories. */
const ALIASES: Record<string, Category> = {
  necessary: "necessary",
  essential: "necessary",
  preferences: "preferences",
  functional: "preferences",
  functionality: "preferences",
  analytics: "analytics",
  statistics: "analytics",
  marketing: "marketing",
  advertising: "marketing",
  advertisement: "marketing",
  ads: "marketing",
};

/** Our category for a name or alias (`statistics` → `analytics`), or null. */
export function normalizeCategory(name: string | null | undefined): Category | null {
  if (!name) return null;
  return ALIASES[name.trim().toLowerCase()] ?? null;
}

/**
 * The optional categories in `category` (one or a list, where a list means
 * all of them must be accepted), in banner order. Empty for `necessary`.
 */
export function optionalCategories(
  category: Category | readonly Category[] | null | undefined,
): OptionalCategory[] {
  const list: readonly Category[] = Array.isArray(category)
    ? category
    : category
      ? [category as Category]
      : [];
  return OPTIONAL_CATEGORIES.filter((id) => list.includes(id));
}

/** Sorts and de-duplicates categories into banner order. */
export function sortCategories<T extends Category>(categories: Iterable<T>): T[] {
  const set = new Set<Category>(categories);
  return CATEGORIES.filter((id) => set.has(id)) as T[];
}
