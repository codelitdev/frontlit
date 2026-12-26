import { createHmac } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { lookupHost } from "./host";

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));

const LIMIT_MS = 100;
const resolved = {
  teamId: "team_a",
  canonicalHost: "a.test",
  redirect: false,
  hideFromSearch: false,
};
const hang: RequestListener = () => {};
const json =
  (body: unknown): RequestListener =>
  (_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  };

let server: Server;
let respond: RequestListener = hang;
let api: typeof import("./api");

beforeAll(async () => {
  server = createServer((req, res) => respond(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("API_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  api = await import("./api");
});

afterEach(() => vi.restoreAllMocks());

afterAll(() => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  server.close();
});

/** Real timeouts, shortened. Fake timers don't drive `AbortSignal.timeout`. */
function shortenTimeouts() {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  return vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(LIMIT_MS));
}

describe("caller header", () => {
  const secret = "test-revalidate-secret";
  const reads = async () => {
    const seen: unknown[] = [];
    respond = (req, res) => {
      expect(JSON.stringify(req.headers)).not.toContain(secret);
      seen.push(req.headers["x-frontlit-sites-read"]);
      json(resolved)(req, res);
    };
    await api.resolveHost("a.test");
    await api.getSettings("team_a");
    await api.getApiSpec("team_a");
    return seen;
  };

  afterEach(() => vi.stubEnv("REVALIDATE_WEBHOOK_SECRET", undefined));

  it("sends a digest of the webhook secret, never the secret", async () => {
    vi.stubEnv("REVALIDATE_WEBHOOK_SECRET", secret);
    const digest = createHmac("sha256", secret).update("sites-read").digest("hex");
    expect(await reads()).toEqual([digest, digest, digest]);
  });

  it("sends nothing without a secret", async () => {
    vi.stubEnv("REVALIDATE_WEBHOOK_SECRET", "");
    expect(await reads()).toEqual([undefined, undefined, undefined]);
  });
});

describe("API timeouts", () => {
  it.each([
    ["the client", () => api.resolveHost("a.test")],
    ["an uncached read", () => api.getTicketThread("team_a", "t1", "token")],
    ["the raw spec fetch", () => api.getApiSpec("team_a")],
  ])("rejects when the API never answers: %s", async (_name, read) => {
    const timeout = shortenTimeouts();
    respond = hang;
    await expect(read()).rejects.toMatchObject({ name: "TimeoutError" });
    expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
  });

  it("rejects when the response body stalls", async () => {
    shortenTimeouts();
    respond = (_req, res) => {
      res.setHeader("content-type", "application/json");
      res.write("{");
    };
    await expect(api.resolveHost("a.test")).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });

  it("retries a failed host lookup on the next request", async () => {
    shortenTimeouts();
    respond = hang;
    await expect(lookupHost("retry.test", api.resolveHost)).rejects.toThrow();
    respond = json(resolved);
    await expect(lookupHost("retry.test", api.resolveHost)).resolves.toEqual(resolved);
  });

  it("gives each call its own signal and keeps the other fetch options", async () => {
    respond = json(resolved);
    const fetch = vi.spyOn(globalThis, "fetch");
    await api.resolveHost("a.test");
    await api.getTicketThread("team_a", "t1", "token");
    await api.getApiSpec("team_a");
    const signals = fetch.mock.calls.map(([, init]) => init?.signal);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
    expect(new Set(signals).size).toBe(3);
    expect(fetch.mock.calls[1]?.[1]?.cache).toBe("no-store");
  });
});
