import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMigratedDb } from "./db";

/**
 * Runs once per `vitest run`, before any test file. Booting Postgres and
 * replaying every migration takes seconds, so do it once and let each test
 * file load its own private copy of the result (see `makeTestDb`).
 */
export default async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "frontlit-test-db-"));
  const file = join(dir, "migrated.tar");
  const db = await createMigratedDb();
  const dump = await db.$client.dumpDataDir("none");
  await writeFile(file, Buffer.from(await dump.arrayBuffer()));
  await db.$client.close();
  // Test workers are started after this and inherit the environment.
  process.env.TEST_DB_SNAPSHOT = file;
  return () => rm(dir, { recursive: true, force: true });
}
