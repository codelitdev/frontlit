import { describe, expect, it, vi } from "vitest";
import { startHungServer } from "../test/hung-server";
import { mapUnsplashResults, searchUnsplash } from "./unsplash";

describe("Unsplash mapping", () => {
  it("keeps photos that have a usable URL", () => {
    expect(
      mapUnsplashResults({
        results: [
          {
            id: "abc",
            alt_description: "A lake",
            urls: {
              small: "https://images.unsplash.com/small",
              regular: "https://images.unsplash.com/regular",
            },
            user: { name: "Ada" },
          },
          { id: "missing-url" },
        ],
      }),
    ).toEqual([
      {
        id: "abc",
        alt: "A lake",
        thumbUrl: "https://images.unsplash.com/small",
        url: "https://images.unsplash.com/regular",
        photographer: "Ada",
      },
    ]);
  });
});

describe("Unsplash search", () => {
  it("gives up after 10 seconds when Unsplash never answers", async () => {
    const hung = await startHungServer();
    const { fetch } = globalThis;
    const timeout = AbortSignal.timeout;
    vi.stubEnv("UNSPLASH_ACCESS_KEY", "test");
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) =>
      fetch(`http://127.0.0.1:${hung.port}`, init),
    );
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => timeout.call(AbortSignal, ms / 20));

    await expect(searchUnsplash("lake")).rejects.toMatchObject({
      name: "TimeoutError",
    });
    expect(timeoutSpy.mock.calls).toEqual([[10_000]]);

    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await hung.close();
  });
});
