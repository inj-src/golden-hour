import { migrateToLatest } from "@golden/db";
import { serve } from "@hono/node-server";
import { app } from "./app.ts";
import { config } from "./config.ts";
import { db } from "./db.ts";
import "./engine/events.ts";
import { startWorkers } from "./engine/queue.ts";
import { catchUp } from "./engine/runs.ts";
import { log } from "./log.ts";
import { loadLibrary } from "./rules/library.ts";
import { ensureAdmin } from "./web/auth.ts";

// Work is stored before it is done and every job can be repeated, so stopping at once is safe and keeps a restart short.
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => process.exit(0));

await migrateToLatest(db);
await loadLibrary();
await ensureAdmin();
await startWorkers();
serve({ fetch: app.fetch, port: config.PORT, hostname: "0.0.0.0" }, ({ port }) => log.info("ready", { port }));
// After the server listens, so that events sent meanwhile are not lost either.
await catchUp();
