function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A public URL for `sitemap.xml`: a site-relative path plus its last
 * change, when known. */
export interface SitemapUrl {
  path: string;
  lastmod?: string | null;
  /** hreflang → path of each language version, including this one. */
  alternates?: Record<string, string>;
}

/** `<urlset>` body for a site's `sitemap.xml`: every public URL, absolute
 * on the canonical host. */
export function buildSitemapXml(canonicalHost: string, entries: SitemapUrl[]): string {
  const urls = entries
    .map((entry) => {
      const loc = escapeXml(`https://${canonicalHost}${entry.path}`);
      const alternates = Object.entries(entry.alternates ?? {})
        .map(
          ([lang, path]) =>
            `\n    <xhtml:link rel="alternate" hreflang="${escapeXml(lang)}" href="${escapeXml(`https://${canonicalHost}${path}`)}"/>`,
        )
        .join("");
      return `  <url>
    <loc>${loc}</loc>
    ${entry.lastmod ? `<lastmod>${entry.lastmod}</lastmod>` : ""}${alternates}
  </url>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`;
}
