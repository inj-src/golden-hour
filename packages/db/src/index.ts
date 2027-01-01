import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema.ts";

export * as tables from "./schema.ts";
// Apps take the query operators from here, so there is only ever one copy of Drizzle.
export { and, asc, count, desc, eq, getTableColumns, gt, gte, inArray, notInArray, isNotNull, isNull, lt, ne, or, sql, sum } from "drizzle-orm";

export function connect(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 20 });
  // An idle connection can drop when Postgres restarts; the pool replaces it, so don't crash.
  pool.on("error", (error) => console.error("postgres connection lost:", error.message));
  return drizzle(pool, { schema });
}

export type Db = ReturnType<typeof connect>;

export const migrateToLatest = (db: Db) =>
  migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
