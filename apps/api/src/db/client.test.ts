import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import type { Pool } from "pg";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("../services/log", () => ({ logger: { warn } }));

import { createPool, pool as apiPool } from "./client";

/** A Postgres message: its type, its length and its body. */
function message(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
const ready = message("Z", Buffer.from("I"));
const signedIn = Buffer.concat([message("R", Buffer.alloc(4)), ready]);
const done = Buffer.concat([message("C", Buffer.from("SELECT 0\0")), ready]);
const terminated = message(
  "E",
  Buffer.from("SFATAL\0C57P01\0Mterminating connection\0\0"),
);

// CI has no Postgres, so this speaks just enough of its protocol over a socket.
let answering: boolean;
let sockets: Socket[];
let server: Server;
let pool: Pool;

beforeEach(async () => {
  answering = true;
  sockets = [];
  warn.mockClear();
  server = createServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => {});
    let started = false;
    socket.on("data", (data) => {
      if (!answering) return;
      if (!started) socket.write(signedIn);
      else if (data.toString("latin1", 0, 1) === "Q") socket.write(done);
      started = true;
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  pool = createPool(`postgres://user:pass@127.0.0.1:${port}/db`, 200);
});

afterEach(async () => {
  await pool.end();
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
});

it("gives up on a server that accepts but never answers, then recovers", async () => {
  answering = false;
  const startedAt = Date.now();
  await expect(pool.query("select 1")).rejects.toThrow(/timeout/);
  expect(Date.now() - startedAt).toBeLessThan(2_000);

  answering = true;
  await expect(pool.query("select 1")).resolves.toBeDefined();
});

it("survives losing an idle connection and logs it once", async () => {
  await pool.query("select 1");
  expect(pool.idleCount).toBe(1);
  sockets[0].end(terminated);

  await vi.waitFor(() => expect(pool.totalCount).toBe(0));
  await pool.query("select 1");
  expect(sockets).toHaveLength(2);
  expect(warn).toHaveBeenCalledTimes(1);
});

it("survives losing a connection inside a transaction and logs it once", async () => {
  const client = await pool.connect();
  await client.query("begin");
  const closed = new Promise((resolve) => client.once("end", resolve));
  sockets[0].end(terminated);
  await closed;

  await expect(client.query("commit")).rejects.toThrow();
  client.release();
  expect(pool.totalCount).toBe(0);
  await pool.query("select 1");
  expect(warn).toHaveBeenCalledTimes(1);
});

it("adds its listeners once per connection, not once per use", async () => {
  const client = await pool.connect();
  const listeners = client.listenerCount("error");
  client.release();
  for (let i = 0; i < 20; i++) await pool.query("select 1");

  const again = await pool.connect();
  expect(again).toBe(client);
  expect(again.listenerCount("error")).toBe(listeners);
  again.release();
});

it("probes quiet connections and limits the wait for a new one", () => {
  expect(apiPool.options).toMatchObject({
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
});
