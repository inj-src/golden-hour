/**
 * Plays practice problems against the running server, two at a time, and prints what each case came to.
 * Run with: pnpm --filter @golden/server play [--speed 2] D1 D6 test-7
 */
import { setTimeout as sleep } from "node:timers/promises";
import { asc, desc, eq } from "@golden/db";
import { config } from "../src/config.ts";
import { db, tables } from "../src/db.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--speed");
const speed = at >= 0 ? Number(args.splice(at, 2)[1]) : 2;
const url = process.env.EVENT_URL ?? "http://host.docker.internal:4000/events";

async function start(problem: string) {
  for (;;) {
    const response = await fetch(`${config.CITY_URL}/v1/runs`, {
      method: "POST", headers: { authorization: `Bearer ${config.CITY_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ problem, team_url: url, seconds_per_minute: speed }),
    });
    const body = (await response.json()) as { run_id?: string; error?: string };
    if (body.run_id) return body.run_id;
    if (body.error !== "TOO_MANY_RUNS") throw new Error(`${problem}: ${JSON.stringify(body)}`);
    await sleep(3000);
  }
}

async function play(problem: string) {
  const since = new Date();
  const cityRunId = await start(problem);
  for (;;) {
    await sleep(1000);
    const [run] = await db.select().from(tables.runs).where(eq(tables.runs.cityRunId, cityRunId)).orderBy(desc(tables.runs.createdAt)).limit(1);
    if (run && run.createdAt.getTime() > since.getTime() - 5000 && run.status === "ENDED") {
      const lines = [`\n${problem} (${cityRunId})`];
      for (const c of await db.select().from(tables.cases).where(eq(tables.cases.runId, run.id)).orderBy(asc(tables.cases.openedAt))) {
        const [who] = await db.select().from(tables.messages).where(eq(tables.messages.caseId, c.id));
        const freezes = await db.select().from(tables.freezes).where(eq(tables.freezes.caseId, c.id));
        lines.push(`  ${c.cityCaseId} ${c.kind} ${who?.customerName}: ${c.status} ${c.outcome ?? "-"}` +
          freezes.map((f) => `\n      ${f.id} ${f.accountId} ${f.amount} ${f.kind} ${f.status} ${f.basis}`).join("") +
          c.doubts.map((d) => `\n      unsure: ${d}`).join(""));
      }
      const replies = await db.select().from(tables.messages).where(eq(tables.messages.runId, run.id));
      for (const m of replies.filter((r) => r.reply)) lines.push(`  ${m.id} ${m.customerName}: "${m.text}"\n      → ${m.reply}`);
      return console.log(lines.join("\n"));
    }
  }
}

const queue = [...args];
await Promise.all([0, 1].map(async () => {
  for (let problem = queue.shift(); problem; problem = queue.shift()) await play(problem);
}));
process.exit(0);
