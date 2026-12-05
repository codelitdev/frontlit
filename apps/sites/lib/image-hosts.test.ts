import { afterEach, describe, expect, it, vi } from "vitest";

async function load(hosts?: string) {
  vi.resetModules();
  if (hosts === undefined) vi.stubEnv("IMAGE_REMOTE_HOSTS", "");
  else vi.stubEnv("IMAGE_REMOTE_HOSTS", hosts);
  return import("./image-hosts.mjs");
}

afterEach(() => vi.unstubAllEnvs());

describe("isOptimizableImage", () => {
  it("defaults to the hosted MediaLit CDN and Unsplash", async () => {
    const { isOptimizableImage } = await load();
    expect(isOptimizableImage("https://cdn.medialit.cloud/a.png")).toBe(true);
    expect(isOptimizableImage("https://images.unsplash.com/photo-1")).toBe(true);
    expect(isOptimizableImage("https://media.acme.com/a.png")).toBe(false);
  });

  it("reads IMAGE_REMOTE_HOSTS at runtime, e.g. a self-hosted MediaLit", async () => {
    const { isOptimizableImage } = await load(" media.acme.com , cdn.acme.com");
    expect(isOptimizableImage("https://media.acme.com/a.png")).toBe(true);
    expect(isOptimizableImage("https://cdn.acme.com/a.png")).toBe(true);
    expect(isOptimizableImage("https://cdn.medialit.cloud/a.png")).toBe(false);
  });

  it("rejects non-https, look-alike hosts and junk", async () => {
    const { isOptimizableImage } = await load("media.acme.com");
    expect(isOptimizableImage("http://media.acme.com/a.png")).toBe(false);
    expect(isOptimizableImage("https://media.acme.com.evil.io/a.png")).toBe(false);
    expect(isOptimizableImage("https://evil.io/?u=media.acme.com")).toBe(false);
    expect(isOptimizableImage("/local.png")).toBe(false);
    expect(isOptimizableImage("")).toBe(false);
  });
});
