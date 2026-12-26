import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireAuth } from "./server-auth";
import { getServerSession, hasSessionCookie } from "./server-session";

// Read, not imported: the web image is built without apps/api.
const apiCookiePrefix = readFileSync(
  new URL("../../api/src/auth/cookie-prefix.ts", import.meta.url),
  "utf8",
).match(/AUTH_COOKIE_PREFIX = "(.+)"/)?.[1];
const session = `${apiCookiePrefix}.session_token=token.signature`;
const requestCookies = vi.hoisted(() => ({ header: "" }));

vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => requestCookies.header }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`);
  },
}));

function stubApi(respond: () => Response) {
  const api = vi.fn(async () => respond());
  vi.stubGlobal("fetch", api);
  return api;
}

afterEach(() => vi.unstubAllGlobals());

describe("hasSessionCookie", () => {
  it("knows the API's cookie under each prefix", () => {
    for (const prefix of ["", "__Secure-", "__Host-"])
      expect(hasSessionCookie(`theme=dark; ${prefix}${session}`)).toBe(true);
  });

  it("ignores other cookies", () => {
    expect(hasSessionCookie("")).toBe(false);
    expect(hasSessionCookie(`x-${session}`)).toBe(false);
    expect(hasSessionCookie("better-auth.session_token=token")).toBe(false);
  });
});

describe("requireAuth", () => {
  const signedIn = () => Response.json({ user: { id: "user_1" } });

  it("lets a signed-in person through", async () => {
    requestCookies.header = session;
    stubApi(signedIn);
    await expect(requireAuth()).resolves.toBeUndefined();
  });

  it("redirects without a session cookie, and without asking the API", async () => {
    requestCookies.header = "theme=dark";
    const api = stubApi(signedIn);
    await expect(requireAuth()).rejects.toThrow("redirect /login");
    expect(api).not.toHaveBeenCalled();
  });

  it("redirects when the API answers that there is no session", async () => {
    requestCookies.header = session;
    stubApi(() => Response.json(null));
    await expect(requireAuth()).rejects.toThrow("redirect /login");
  });

  it.each([429, 500, 503])("does not redirect on a %i", async (status) => {
    requestCookies.header = session;
    stubApi(() => Response.json({ message: "no" }, { status }));
    await expect(requireAuth()).resolves.toBeUndefined();
    expect(await getServerSession(session)).toBe("unavailable");
  });

  it("does not redirect when the API is unreachable", async () => {
    requestCookies.header = session;
    stubApi(() => {
      throw new TypeError("fetch failed");
    });
    await expect(requireAuth()).resolves.toBeUndefined();
    expect(await getServerSession(session)).toBe("unavailable");
  });
});
