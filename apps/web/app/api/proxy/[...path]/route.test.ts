import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const session = "frontlit.session_token=token.signature";

function call(path: string, headers: Record<string, string>) {
  return GET(new NextRequest(`http://localhost:3000/api/proxy/${path}`, { headers }), {
    params: Promise.resolve({ path: path.split("/").map(decodeURIComponent) }),
  });
}

async function sentTeam(path: string, headers: Record<string, string>) {
  const upstream = vi.fn(
    async (_url: string, _init: RequestInit) => new Response("{}"),
  );
  vi.stubGlobal("fetch", upstream);
  await call(path, headers);
  return new Headers(upstream.mock.calls[0][1].headers).get("x-frontlit-team-id");
}

describe("the proxy's team", () => {
  afterEach(() => vi.unstubAllGlobals());
  const cookie = `${session}; frontlit_team_id=team_b`;

  it("is the one the tab names, not the one another tab selected", async () => {
    expect(await sentTeam("pages", { cookie, "x-frontlit-team-id": "team_a" })).toBe(
      "team_a",
    );
  });

  it("is the selected one when the tab names none", async () => {
    expect(await sentTeam("pages", { cookie })).toBe("team_b");
    expect(await sentTeam("pages", { cookie, "x-frontlit-team-id": "" })).toBe(
      "team_b",
    );
  });

  it("isn't sent when listing teams", async () => {
    expect(
      await sentTeam("teams", { cookie, "x-frontlit-team-id": "team_a" }),
    ).toBeNull();
  });
});

describe("the proxy's authentication", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubApi(status: number, body: unknown) {
    const upstream = vi.fn(async (_url: URL, _init: RequestInit) =>
      Response.json(body, { status }),
    );
    vi.stubGlobal("fetch", upstream);
    return upstream;
  }

  it.each(["", "frontlit_team_id=team_b", "frontlit.session_token="])(
    "refuses a request without a session cookie itself: %j",
    async (cookie) => {
      const upstream = stubApi(200, {});
      const response = await call("tickets", { cookie });

      expect(response.status).toBe(401);
      expect(response.headers.get("X-Auth-Error")).toBe("session_expired");
      expect(upstream).not.toHaveBeenCalled();
    },
  );

  it("leaves an invalid session to the API and maps its 401", async () => {
    const upstream = stubApi(401, { error: "unauthorized" });
    const response = await call("tickets", { cookie: session });

    expect(response.status).toBe(401);
    expect(response.headers.get("X-Auth-Error")).toBe("session_expired");
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each(["", "__Secure-", "__Host-"])(
    "sends one API request when the session cookie is prefixed %j",
    async (prefix) => {
      const upstream = stubApi(200, { items: [] });
      const cookie = `${prefix}${session}`;
      const response = await call("tickets", { cookie });

      expect(response.status).toBe(200);
      expect(response.headers.get("X-Auth-Error")).toBeNull();
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(String(upstream.mock.calls[0][0])).toMatch(/\/tickets$/);
      expect(new Headers(upstream.mock.calls[0][1].headers).get("cookie")).toBe(cookie);
    },
  );

  it("doesn't follow redirects", async () => {
    const upstream = stubApi(200, {});
    await call("tickets", { cookie: session });
    expect(upstream.mock.calls[0][1].redirect).toBe("manual");
  });

  it("still forwards a resource that happens to be called metrics", async () => {
    const upstream = stubApi(200, {});
    await call("contacts/contact_1/tags/metrics", { cookie: session });
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each([
    "metrics",
    "METRICS/",
    "tickets/..%2Fmetrics",
    "tickets%2F..%2Fmetrics",
    "metrics%3Fa",
    "metrics%23a",
  ])("never forwards /metrics: %s", async (path) => {
    const upstream = stubApi(200, {});
    const response = await call(path, { cookie: session });

    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});
