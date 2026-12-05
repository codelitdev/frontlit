import { NextRequest, NextResponse } from "next/server";
import { resolveHost } from "./lib/api";
import { decideHost, lookupHost, normalizeHost } from "./lib/host";
import { edgeCacheHeaders } from "./lib/edge-cache";
import { EMBED_HOST } from "./lib/config";
import { isOptimizableImage } from "./lib/image-hosts.mjs";
import { isDocsLocaleSegment } from "@frontlit/api-contract";
import {
  isNegotiablePath,
  markdownSourcePath,
  prefersMarkdown,
} from "@frontlit/site-seo";

/** Route segment, under `/sites/[teamId]`, of the Markdown handler
 * (lib/markdown.ts). */
const MARKDOWN_ROUTE = "agent-markdown";

/** Pages with no Markdown version: previews, widgets and private routes. */
const NON_NEGOTIABLE_PATHS = [
  "/_preview",
  "/embed",
  "/help/tickets",
  "/opengraph-image",
];

export async function proxy(request: NextRequest) {
  // The optimizer accepts any https host (next.config.mjs), so only remote
  // sources on IMAGE_REMOTE_HOSTS get through; local paths always do.
  if (request.nextUrl.pathname === "/_next/image") {
    const src = request.nextUrl.searchParams.get("url") ?? "";
    const local = src.startsWith("/") && !src.startsWith("//");
    if (local || isOptimizableImage(src)) return NextResponse.next();
    return new NextResponse("Image host not allowed", { status: 400 });
  }

  // Direct access to the internal /sites rewrite segment is never allowed.
  if (request.nextUrl.pathname.startsWith("/sites")) {
    return new NextResponse(null, { status: 404 });
  }

  // Page/site file JSON Schemas and the content format reference are the
  // same on every host (frontlit.app serves the canonical URLs); see app/schema.
  if (/^\/schema\/(page|site|content)\.v1\.json$/.test(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  // The embed loader is our own static code that runs in the host page, so
  // every host serves it (docs/embedded-support.md §6.8).
  if (request.nextUrl.pathname === "/embed/chat.js") return NextResponse.next();

  const requestHost = request.headers.get("host");
  if (!requestHost) return new NextResponse(null, { status: 404 });
  const host = normalizeHost(requestHost);
  if (!host) return new NextResponse(null, { status: 404 });

  if (host === EMBED_HOST) return embedHost(request);

  let resolved;
  try {
    resolved = await lookupHost(host, resolveHost);
  } catch {
    // An API outage is not evidence of an unknown tenant, so it is never
    // cached as a 404.
    return new NextResponse("Site temporarily unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Behind the TLS edge the app itself only sees plain HTTP; the edge's
  // forwarded scheme is what the visitor used. The port comes from the raw
  // Host header so local `*.localhost:3002` redirects stay on the dev port.
  // Only a bare scheme is trusted: anything else could steer the redirect
  // to another origin.
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const decision = decideHost(resolved, {
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    protocol:
      forwardedProto === "http" || forwardedProto === "https"
        ? `${forwardedProto}:`
        : request.nextUrl.protocol,
    port:
      requestHost
        .split(",")[0]
        ?.trim()
        .match(/:(\d+)$/)?.[1] ?? "",
  });

  // Unknown hosts do not map to any tenant site; refuse rather than falling through.
  if (decision.action === "unknown") {
    return new NextResponse(null, { status: 404 });
  }

  if (decision.action === "redirect") {
    // Browsers keep an uncached 301 indefinitely; cap it so a redirect from
    // a stale host lookup or a later primary-host change clears within an hour.
    const response = NextResponse.redirect(decision.location, 301);
    response.headers.set("Cache-Control", "public, max-age=3600");
    return response;
  }

  // Translations live under `/<locale>/…`: docs (docs i18n PRD D3) and
  // pages (pages i18n PRD P4). Blog, changelog and the help desk aren't
  // translated, so their localized paths go to the default-language URL.
  // Locale codes are reserved page slugs, so nothing else lives there.
  const pathname = request.nextUrl.pathname;
  const [, localeSegment, firstSegment] = pathname.split("/");
  const localized = Boolean(localeSegment && isDocsLocaleSegment(localeSegment));
  if (localized && UNLOCALIZED_SECTIONS.has(firstSegment?.replace(/\.md$/, "") ?? "")) {
    const url = request.nextUrl.clone();
    url.pathname = pathname.slice(localeSegment!.length + 1) || "/";
    return NextResponse.redirect(url, 307);
  }

  // Markdown for AI agents: `<path>.md`, or `Accept: text/markdown` on a
  // page URL (which then varies on Accept).
  const negotiable = isNegotiablePath(pathname, NON_NEGOTIABLE_PATHS);
  const mdPath = markdownSourcePath(pathname);
  const markdownByAccept = negotiable && prefersMarkdown(request.headers.get("accept"));
  if (mdPath !== null || markdownByAccept) {
    const url = request.nextUrl.clone();
    const source = mdPath ?? pathname;
    url.pathname = `/sites/${decision.teamId}/${MARKDOWN_ROUTE}${source === "/" ? "" : source}`;
    url.search = mdPath !== null ? "?md=url" : "";
    const response = NextResponse.rewrite(url);
    if (markdownByAccept) response.headers.set("Vary", "Accept");
    if (resolved!.hideFromSearch || host !== resolved!.canonicalHost)
      response.headers.set("X-Robots-Tag", "noindex");
    const edge = edgeCacheHeaders(
      decision.teamId,
      source,
      undefined,
      undefined,
      undefined,
      markdownByAccept,
    );
    for (const [name, value] of Object.entries(edge ?? {}))
      response.headers.set(name, value);
    return response;
  }

  const url = request.nextUrl.clone();
  // Not `_sites` — a leading underscore makes Next.js treat the folder as
  // a private, non-routable segment, which would silently 404 everything.
  url.pathname = `/sites/${decision.teamId}${localized ? "/localized" : ""}${request.nextUrl.pathname}`;
  // Signed pull request previews: /_preview/<releaseId>/<slug>. Next treats
  // `_`-prefixed folders as private, so the route lives at release-preview.
  if (request.nextUrl.pathname.startsWith("/_preview/")) {
    url.pathname = `/sites/${decision.teamId}/release-preview/${request.nextUrl.pathname.slice("/_preview/".length)}`;
  }

  // The rendered response depends only on team and path, never on request
  // headers, so it can be cached and shared (docs/site-delivery.md §4.2).
  // HTML pages can't add `Vary: Accept` here: Next's page runtime
  // replaces Vary. Markdown by Accept is never stored by shared caches
  // (edge-cache.ts), so a cached page is always HTML.
  const response = NextResponse.rewrite(url);
  // Search visibility: a hidden (pre-launch) site is noindex everywhere; a
  // non-canonical host that still serves (subdomain with redirect off) is
  // noindex so it never competes with the canonical host. A header covers
  // feeds and images too, and keeps the cached HTML host-independent.
  if (resolved!.hideFromSearch || host !== resolved!.canonicalHost)
    response.headers.set("X-Robots-Tag", "noindex");
  // Optional HTTP cache / CDN in front (EDGE_CACHE_MODE, §5).
  const edge = edgeCacheHeaders(
    decision.teamId,
    request.nextUrl.pathname,
    undefined,
    undefined,
    {
      rscHeader: request.headers.get("rsc") === "1",
      rscParam: request.nextUrl.searchParams.has("_rsc"),
    },
  );
  for (const [name, value] of Object.entries(edge ?? {}))
    response.headers.set(name, value);
  return response;
}

/**
 * The dedicated widget host (docs/embedded-support.md §6.3). It serves the
 * loader, each team's widget settings and the chat iframe, and nothing
 * else. No other host serves the settings or the iframe, so team-written
 * page scripts never share an origin with the chat.
 */
function embedHost(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const url = request.nextUrl.clone();
  if (pathname === "/chat.js") {
    url.pathname = "/embed/chat.js";
    return NextResponse.rewrite(url);
  }
  const match = /^\/([A-Za-z0-9_-]{1,64})\/(config|chat)\/?$/.exec(pathname);
  if (!match) return new NextResponse(null, { status: 404 });
  const [, teamId, route] = match;
  url.pathname = `/embed/${teamId}/${route}`;
  const response = NextResponse.rewrite(url);
  // The chat page is per visitor (a session token rides in its fragment).
  if (route === "chat") response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/** First path segments with no translated version. */
const UNLOCALIZED_SECTIONS = new Set(["blog", "changelog", "help", "_preview"]);

export const config = {
  matcher: [
    // Every request except Next's static files, self-hosted theme fonts and the
    // signed server-to-server webhook callback (architecture.md
    // §12.4's "sole exceptions" pattern — authenticated by an HMAC
    // signature, not a tenant host, so it must never be rewritten).
    // `/favicon.ico` is intentionally included: it is resolved to the
    // requesting tenant by `app/sites/[teamId]/favicon.ico/route.ts`.
    // `/_next/image` is included so the proxy can check its source host.
    "/((?!_next/static|fonts/|api/webhooks).*)",
  ],
};
