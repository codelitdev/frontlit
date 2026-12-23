import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

vi.mock("@/lib/server-session", () => ({ hasServerSession: async () => true }));

async function sentTeam(path: string, headers: Record<string, string>) {
  const upstream = vi.fn(
    async (_url: string, _init: RequestInit) => new Response("{}"),
  );
  vi.stubGlobal("fetch", upstream);
  await GET(new NextRequest(`http://localhost:3000/api/proxy/${path}`, { headers }), {
    params: Promise.resolve({ path: path.split("/") }),
  });
  return new Headers(upstream.mock.calls[0][1].headers).get("x-frontlit-team-id");
}

describe("the proxy's team", () => {
  afterEach(() => vi.unstubAllGlobals());
  const cookie = "frontlit_team_id=team_b";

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
