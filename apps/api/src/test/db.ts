import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite/vector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../db/schema";

// Resolved from cwd: tests always run via vitest, whose root (and worker
// cwd) is this package (`apps/api`).
const migrationsFolder = path.resolve(process.cwd(), "drizzle");
const lockfile = path.resolve(process.cwd(), "../../bun.lock");
const cacheFolder = path.resolve(process.cwd(), "node_modules/.cache/test-db");

/**
 * An in-memory Postgres (PGlite) with the real drizzle migrations applied, so
 * tests exercise actual query semantics — unique indexes, CHECK constraints
 * (`publicIdCheck`), FK cascades, jsonb defaults — instead of mocked query
 * builders.
 *
 * Use it from a test file by mocking the app's db client module:
 *
 *   vi.mock("../db/client", async () => {
 *       const { makeTestDb } = await import("../test/db");
 *       return { db: await makeTestDb(), sqlTransactionsEnabled: false };
 *   });
 *
 * Every module that imports `db` from `db/client` (queries, the code under
 * test, and the test itself) then shares this instance.
 */
export type TestDb = Awaited<ReturnType<typeof makeTestDb>>;

export async function makeTestDb(loadDataDir?: Blob) {
  // The `vector` extension (pgvector) ships with PGlite and needs to be
  // loaded explicitly — the real dev/prod Postgres has it via the
  // `pgvector/pgvector:pg16` image instead (architecture.md §6.1).
  const client = new PGlite({
    extensions: { vector },
    loadDataDir: loadDataDir ?? (await migratedDataDir()),
  });
  const db = drizzle(client, { schema });
  // A caller's own dump may be from before the latest migrations.
  if (loadDataDir) await migrate(db, { migrationsFolder });
  return db;
}

/**
 * A PGlite data directory with every migration applied. Migrating takes
 * seconds and each test file runs in its own process, so the first one to need
 * it saves it to disk and the others load the copy. The file name is a hash of
 * the migrations and the lockfile, so changing either makes a new one.
 */
async function migratedDataDir(): Promise<Blob> {
  const key = createHash("sha256");
  for (const name of (await readdir(migrationsFolder, { recursive: true })).sort()) {
    if (!name.endsWith(".sql") && !name.endsWith("_journal.json")) continue;
    key.update(name).update(await readFile(path.join(migrationsFolder, name)));
  }
  // The lockfile stands for PGlite's version: a dump only loads in the same one.
  key.update(await readFile(lockfile));
  const file = path.join(cacheFolder, `${key.digest("hex")}.tar`);

  const cached = await readFile(file).catch(() => null);
  if (cached) return new Blob([new Uint8Array(cached)]);

  const client = new PGlite({ extensions: { vector } });
  let dump: Blob;
  try {
    await client.exec("CREATE EXTENSION IF NOT EXISTS vector;");
    await migrate(drizzle(client), { migrationsFolder });
    dump = await client.dumpDataDir("none");
  } finally {
    await client.close();
  }

  await mkdir(cacheFolder, { recursive: true });
  // Renamed into place, so a test process never reads a half-written file.
  const partial = `${file}.${randomUUID()}`;
  await writeFile(partial, new Uint8Array(await dump.arrayBuffer()));
  await rename(partial, file);
  for (const name of await readdir(cacheFolder)) {
    const old = path.join(cacheFolder, name);
    if (old === file) continue;
    const age =
      Date.now() - ((await stat(old).catch(() => null))?.mtimeMs ?? Date.now());
    if (age > 60 * 60 * 1000) await rm(old, { force: true });
  }
  return dump;
}

/** Deletes all rows from every table, in FK-safe order. Call in `beforeEach`
 * so tests within a file (which share one PGlite instance) stay independent. */
export async function truncateAll(db: TestDb) {
  // teams cascades to pages, themes, api_keys, team_members.
  await db.delete(schema.authorizationAuditEvents);
  await db.delete(schema.teams);
  await db.delete(schema.accounts);
}

/** Seeds the minimal object graph most tests need: an account + a team. */
export async function seedTeam(db: TestDb, overrides: { name?: string } = {}) {
  const [account] = await db
    .insert(schema.accounts)
    .values({ email: `owner-${crypto.randomUUID()}@example.com` })
    .returning();
  const [team] = await db
    .insert(schema.teams)
    .values({
      ownerAccountId: account.id,
      name: overrides.name ?? "Test Team",
      subdomain: `team-${crypto.randomUUID().slice(0, 8)}`,
    })
    .returning();
  await db
    .insert(schema.teamMembers)
    .values({ teamId: team.id, accountId: account.id, role: "owner" });
  return { account, team };
}
