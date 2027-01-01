import { createHash, timingSafeEqual } from "node:crypto";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { CityEvent } from "./city/types.ts";
import { config } from "./config.ts";
import { receive } from "./engine/runs.ts";
import { log } from "./log.ts";
import { admin } from "./web/admin.ts";
import { auth, visitorOf } from "./web/auth.ts";
import { bank } from "./web/bank.ts";

export const app = new Hono();
app.use(secureHeaders());

const digest = (text: string) => createHash("sha256").update(text).digest();
const expected = digest(`Bearer ${config.CITY_KEY}`);

app.get("/health", (c) => c.json({ ok: true }));

/** The city's door. We store the event, answer, and do the work afterwards. */
app.post("/events", async (c) => {
  if (!timingSafeEqual(digest(c.req.header("authorization") ?? ""), expected)) return c.json({ error: "WRONG_KEY" }, 401);
  const event = (await c.req.json().catch(() => null)) as CityEvent | null;
  if (!event || typeof event.run_id !== "string" || typeof event.n !== "number" || typeof event.kind !== "string") {
    return c.json({ error: "NOT_AN_EVENT" }, 400);
  }
  if (event.kind !== "CONNECTION_CHECK") await receive(event);
  return c.json({ ok: true });
});

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
app.get("/api/me", async (c) => c.json(await visitorOf(c)));
app.route("/api/admin", admin);
app.route("/api/bank", bank);
app.all("/api/*", (c) => c.json({ error: "NOT_FOUND" }, 404));

// The built website. Unknown paths belong to its own router.
const WEBSITE = relative(process.cwd(), fileURLToPath(new URL("../../web/dist", import.meta.url)));
app.use("/*", serveStatic({ root: WEBSITE }));
app.get("/*", serveStatic({ root: WEBSITE, path: "index.html" }));

app.onError((error, c) => {
  log.error("request failed", error, { path: c.req.path });
  return c.json({ error: "SERVER_ERROR" }, 500);
});
