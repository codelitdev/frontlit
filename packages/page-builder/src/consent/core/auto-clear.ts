/** A cookie to delete when its category is withdrawn (CookieConsent `autoClear`). */
export type AutoClearCookie = { name: string | RegExp; path?: string; domain?: string };

/**
 * The domains a third-party script may have set a cookie on, seen from
 * `hostname`: none (host-only), then the host and each parent domain with a
 * leading dot. Browsers ignore the ones they would never have accepted.
 */
function candidateDomains(hostname: string): (string | undefined)[] {
  const domains: (string | undefined)[] = [undefined];
  if (!hostname) return domains;
  const labels = hostname.split(".");
  domains.push(hostname);
  for (let i = 0; i < labels.length - 1; i++) {
    domains.push(`.${labels.slice(i).join(".")}`);
  }
  return domains;
}

/**
 * `document.cookie` assignments that expire every existing cookie matching
 * `rules`. A rule without a `domain` is tried on every domain the cookie
 * could live on, since analytics tags usually set theirs on the parent
 * domain.
 */
export function autoClearHeaders(
  rules: readonly AutoClearCookie[],
  existingNames: readonly string[],
  hostname: string,
): string[] {
  const headers: string[] = [];
  for (const rule of rules) {
    const names = existingNames.filter((name) =>
      typeof rule.name === "string" ? name === rule.name : rule.name.test(name),
    );
    const domains = rule.domain ? [rule.domain] : candidateDomains(hostname);
    for (const name of names) {
      for (const domain of domains) {
        headers.push(
          [
            `${name}=`,
            "Max-Age=0",
            `Path=${rule.path ?? "/"}`,
            domain ? `Domain=${domain}` : "",
          ]
            .filter(Boolean)
            .join("; "),
        );
      }
    }
  }
  return headers;
}
