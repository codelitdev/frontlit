import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ getSettings: vi.fn() }));

import { getSettings } from "@/lib/api";
import { GET } from "./route";

async function favicon(url: unknown) {
  vi.mocked(getSettings).mockResolvedValue({ logo: { url } } as never);
  return GET(new Request("https://acme.test/favicon.ico"), {
    params: Promise.resolve({ teamId: "team_1" }),
  });
}

describe("favicon route", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("redirects to the logo and never fetches it from the server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await favicon("http://169.254.169.254/latest/meta-data");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "http://169.254.169.254/latest/meta-data",
    );
    expect(await response.text()).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["javascript:alert(1)", "/relative.png", "not a url", null])(
    "serves the default icon for %s",
    async (url) => {
      const response = await favicon(url);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("image/svg+xml");
    },
  );
});
