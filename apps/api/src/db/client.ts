import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { logger } from "../services/log";
import * as schema from "./schema";

const dbConnectionString = process.env.DB_CONNECTION_STRING || "";

/** Without keep-alive probes, a query whose database host disappeared waits
 * forever, and so does every later one once all connections are stuck.
 * There is no `query_timeout` on purpose: pg would then hand out a connection
 * whose rollback is still queued, and later writes would be lost with it. */
export function createPool(
  connectionString: string,
  connectionTimeoutMillis = 10_000,
): Pool {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis,
    keepAlive: true,
    // 0 would mean the operating system's default, usually 2 hours.
    keepAliveInitialDelayMillis: 10_000,
  });
  // An "error" event nobody listens to ends the process. One lost connection
  // can emit several: on the client, and on the pool too if it was idle.
  pool.on("connect", (client) => {
    client.once("error", (error) =>
      logger.warn({ error: error.message }, "Database connection lost"),
    );
    client.on("error", () => {});
  });
  pool.on("error", () => {});
  return pool;
}

export const pool = createPool(dbConnectionString);
export const db = drizzle(pool, { schema });

/** PGlite (used by Vitest) hangs on `db.transaction` / `FOR UPDATE`.
 * Production Postgres must keep real transactions. Tests that swap this
 * module for `makeTestDb()` should leave the flag unset or set it false. */
export const sqlTransactionsEnabled = true;

export async function checkDatabaseConnection() {
  await pool.query("select 1");
}
