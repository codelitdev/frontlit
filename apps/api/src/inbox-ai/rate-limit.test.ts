import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../db/client", () => ({ db: {} }));

import { clientIp } from "./rate-limit";

describe("clientIp", () => {
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  async function ipSeen(trustProxy: boolean | number, forwarded: string) {
    const app = express();
    app.set("trust proxy", trustProxy);
    app.get("/", (req, res) => void res.send(clientIp(req)));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    close = () => server.close();
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { "x-forwarded-for": forwarded },
    });
    return response.text();
  }

  it("ignores X-Forwarded-For when no proxy is trusted", async () => {
    expect(await ipSeen(false, "198.51.100.1")).toBe("127.0.0.1");
  });

  it("uses the address the trusted proxy added, not one the client sent", async () => {
    expect(await ipSeen(1, "198.51.100.1, 203.0.113.9")).toBe("203.0.113.9");
  });
});
