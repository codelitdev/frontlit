import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { makeTestDb, seedTeam, type TestDb } from "../test/db";
import { getSubdomainHost } from "../domains/queries";

vi.mock("../db/client", async () => ({ db: await makeTestDb() }));

import { db as testDb } from "../db/client";
import { rateLimitBuckets } from "../db/schema";
import publicRoutes from "./routes";

const db = testDb as unknown as TestDb;
const SECRET = "test-revalidate-secret";
const IP_KEY = "read:127.0.0.1";
const proof = (secret: string) =>
  createHmac("sha256", secret).update("sites-read").digest("hex");

describe("public read limit", () => {
  let server: Server;
  let teamA: string;
  let teamB: string;
  let hostB: string;

  beforeAll(async () => {
    const [a, b] = [await seedTeam(db), await seedTeam(db)];
    teamA = a.team.teamId;
    teamB = b.team.teamId;
    hostB = getSubdomainHost(b.team.subdomain!);
    server = express().use(publicRoutes).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
  });
  beforeEach(async () => {
    vi.stubEnv("REVALIDATE_WEBHOOK_SECRET", SECRET);
    await db.delete(rateLimitBuckets);
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => void server.close());

  async function read(path: string, header?: string) {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/public/${path}`, {
      headers: header === undefined ? {} : { "x-frontlit-sites-read": header },
    });
    return response.status;
  }
  /** Spends a bucket's allowance without sending every request. */
  const fill = (key: string, count: number) =>
    db
      .insert(rateLimitBuckets)
      .values({ key, count, resetAt: new Date(Date.now() + 60_000) });
  const keys = async () =>
    (await db.select().from(rateLimitBuckets)).map((row) => row.key).sort();
  const hostLookup = () => `resolve-host?host=${encodeURIComponent(hostB)}`;

  it("keeps a flood on one team away from other teams and host lookups", async () => {
    const sites = proof(SECRET);
    await fill(`read:sites:${teamA}`, 299);
    expect(await read(`${teamA}/pages?slug=random-1`, sites)).toBe(404);
    expect(await read(`${teamA}/pages?slug=random-2`, sites)).toBe(429);
    expect(await read(hostLookup(), sites)).toBe(200);
    expect(await read(`${teamB}/settings`, sites)).toBe(200);
  });

  it("gives host lookups their own, larger limit", async () => {
    const sites = proof(SECRET);
    await fill("read:sites:resolve-host", 5999);
    expect(await read(hostLookup(), sites)).toBe(200);
    expect(await read(hostLookup(), sites)).toBe(429);
    expect(await read(`${teamB}/settings`, sites)).toBe(200);
  });

  it.each([
    ["no header", undefined],
    ["an empty header", ""],
    ["the secret itself", SECRET],
    ["a digest of another secret", proof("other")],
    ["a non-ASCII value of the right length", "é".repeat(32)],
  ])("limits by address with %s", async (_name, header) => {
    await fill(IP_KEY, 298);
    expect(await read(`${teamA}/settings`, header)).toBe(200);
    expect(await read(hostLookup(), header)).toBe(200);
    expect(await read(`${teamB}/settings`, header)).toBe(429);
    expect(await keys()).toEqual([IP_KEY]);
  });

  it("limits by address when no secret is set, whatever the header", async () => {
    vi.stubEnv("REVALIDATE_WEBHOOK_SECRET", "");
    await fill(IP_KEY, 299);
    expect(await read(`${teamA}/settings`, proof(""))).toBe(200);
    expect(await read(`${teamB}/settings`, proof(SECRET))).toBe(429);
    expect(await keys()).toEqual([IP_KEY]);
  });

  it.each([
    ["without the header", undefined],
    // The embed host passes on whatever team ID is in the visitor's URL.
    ["with it", proof(SECRET)],
  ])("puts made-up team IDs in one bucket %s", async (_name, header) => {
    for (let i = 0; i < 5; i++)
      expect(await read(`team_madeup${i}/settings`, header)).toBe(404);
    expect(await keys()).toEqual([IP_KEY]);
  });
});
