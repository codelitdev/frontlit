import { NextRequest, NextResponse } from "next/server";
import { API_URL } from "@/lib/config";
import { hasSessionCookie } from "@/lib/server-session";
import { TEAM_ID_COOKIE, TEAM_ID_HEADER } from "@/lib/tokens";

async function forward(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const cookieHeader = req.headers.get("cookie") ?? "";
  // Only a shortcut for callers with no session. The API's protected routes
  // check the session themselves, so asking first would check it twice.
  if (!hasSessionCookie(cookieHeader)) {
    return NextResponse.json(
      { error: "unauthorized" },
      {
        status: 401,
        headers: { "X-Auth-Error": "session_expired" },
      },
    );
  }

  const { path } = await params;
  const targetUrl = new URL(`${API_URL}/${path.join("/")}${req.nextUrl.search}`);
  // The API leaves /metrics to network access control. Compared after parsing,
  // the way Express matches it: any case, optional trailing slash.
  const metricsPath = new URL(`${API_URL}/metrics`).pathname;
  if (
    targetUrl.pathname.replace(/\/$/, "").toLowerCase() === metricsPath.toLowerCase()
  ) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const method = req.method;
  const hasBody = method !== "GET" && method !== "HEAD" && method !== "DELETE";
  const body = hasBody ? await req.text() : undefined;
  // Listing/creating teams is account-level. Nested team routes still
  // identify a concrete team and should carry the workspace selection just
  // like every other resource request.
  const isTeamCollectionRoute = path.length === 1 && path[0] === "teams";
  const teamId = isTeamCollectionRoute
    ? undefined
    : // The tab knows which team it shows; the cookie may have moved on.
      req.headers.get(TEAM_ID_HEADER) || req.cookies.get(TEAM_ID_COOKIE)?.value;

  const origin = req.headers.get("origin") ?? req.nextUrl.origin;

  const upstream = await fetch(targetUrl, {
    method,
    headers: {
      ...(teamId ? { [TEAM_ID_HEADER]: teamId } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      Origin: origin,
      "X-Frontlit-Origin": origin,
      // Never relay the browser's own `X-Forwarded-For` verbatim: this
      // app is the trusted intermediary between the browser and the
      // API, so a client-supplied value here is unverified and would
      // let a caller spoof the IP the API's rate limiter keys on.
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
    body,
    cache: "no-store",
    // No dashboard call needs one, and this server only talks to the API.
    redirect: "manual",
  });

  const responseText = await upstream.text();
  const nullBodyStatuses = new Set([101, 103, 204, 205, 304]);
  const hasNullBody = nullBodyStatuses.has(upstream.status);
  const res = new NextResponse(hasNullBody ? null : responseText, {
    status: upstream.status,
    headers: hasNullBody
      ? {}
      : {
          "Content-Type": upstream.headers.get("Content-Type") || "application/json",
        },
  });

  for (const name of ["Cache-Control", "X-Robots-Tag"]) {
    const value = upstream.headers.get(name);
    if (value) res.headers.set(name, value);
  }

  if (upstream.status === 401) {
    res.headers.set("X-Auth-Error", "session_expired");
  }
  return res;
}

export {
  forward as GET,
  forward as POST,
  forward as PATCH,
  forward as PUT,
  forward as DELETE,
};
