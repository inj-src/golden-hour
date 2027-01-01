import { desc, eq, sql } from "@golden/db";
import { BANK_IDS, type BankId } from "@golden/shared";
import { Hono } from "hono";
import { z } from "zod";
import { db, tables } from "../db.ts";
import { adminOnly, type Env } from "./auth.ts";
import { listCases, readCase } from "./cases.ts";

const { banks, cases, caseBanks, freezes, jobs, llmCalls, runs, steps, user } = tables;
const total = sql<number>`coalesce(sum(${llmCalls.costUsd}), 0)`.mapWith(Number);
const counted = sql<number>`count(*)`.mapWith(Number);

/** In a query on one table, Drizzle writes a column without its table, which means something else inside a subquery. */
const thisRun = sql.raw('"runs"."id"');

export const admin = new Hono<Env>().use(adminOnly);

admin.get("/banks", async (c) => c.json(await db.select({
  id: banks.id, name: banks.name, updatedAt: banks.updatedAt, applicant: user.name, email: user.email,
  // Whoever has an account has applied, even if we stopped before we could write that on the bank.
  status: sql<string>`case when ${banks.status} = 'NONE' and ${user.id} is not null then 'PENDING' else ${banks.status} end`,
  cases: sql<number>`(select count(*) from ${caseBanks} b where b.bank = ${banks.id})`.mapWith(Number),
  openCases: sql<number>`(select count(*) from ${caseBanks} b join ${cases} k on k.id = b.case_id join ${runs} r on r.id = k.run_id
    where b.bank = ${banks.id} and k.status = 'OPEN' and r.status = 'RUNNING')`.mapWith(Number),
  frozen: sql<number>`coalesce((select sum(f.amount) from ${freezes} f where f.bank = ${banks.id} and f.status in ('ACTIVE','UNDER_REVIEW')), 0)`.mapWith(Number),
}).from(banks).leftJoin(user, eq(user.bankId, banks.id)).orderBy(banks.name)));

const decision = z.object({ status: z.enum(["APPROVED", "SUSPENDED", "DECLINED"]) });
admin.post("/banks/:id", async (c) => {
  const id = c.req.param("id") as BankId;
  const body = decision.safeParse(await c.req.json().catch(() => null));
  if (!body.success || !BANK_IDS.includes(id)) return c.json({ error: "BAD_REQUEST" }, 400);
  const { status } = body.data;
  // All of it or nothing, so a sign-up that arrives meanwhile can't end up with an account and no application.
  const refused = await db.transaction(async (tx) => {
    const [bank] = await tx.select().from(banks).where(eq(banks.id, id)).for("update");
    const [applicant] = await tx.select({ id: user.id }).from(user).where(eq(user.bankId, id));
    if (!bank || !applicant) return "NOBODY_APPLIED";
    if (status === "DECLINED") {
      if (bank.status === "APPROVED" || bank.status === "SUSPENDED") return "ONLY_PENDING";
      await tx.delete(user).where(eq(user.id, applicant.id));
    }
    await tx.update(banks).set({ status: status === "DECLINED" ? "NONE" : status, updatedAt: new Date() }).where(eq(banks.id, id));
  });
  return refused ? c.json({ error: refused }, 409) : c.json({ ok: true });
});

admin.get("/overview", async (c) => {
  const [[money], [llm], [caseCount], outcomes, recent, purposes] = await Promise.all([
    db.select({ frozen: sql<number>`coalesce(sum(${freezes.amount}) filter (where ${freezes.status} in ('ACTIVE','UNDER_REVIEW')), 0)`.mapWith(Number) }).from(freezes),
    db.select({ usd: total, calls: counted, failed: sql<number>`count(*) filter (where not ${llmCalls.ok})`.mapWith(Number) }).from(llmCalls),
    db.select({ all: counted, open: sql<number>`count(*) filter (where ${cases.status} = 'OPEN')`.mapWith(Number) }).from(cases),
    db.select({ outcome: cases.outcome, n: counted }).from(cases).groupBy(cases.outcome),
    db.select({
      id: runs.id, name: runs.cityRunId, status: runs.status, createdAt: runs.createdAt,
      cases: sql<number>`(select count(*) from ${cases} k where k.run_id = ${thisRun})`.mapWith(Number),
      costUsd: sql<number>`coalesce((select sum(l.cost_usd) from ${llmCalls} l where l.run_id = ${thisRun}), 0)`.mapWith(Number),
    }).from(runs).orderBy(desc(runs.createdAt)).limit(20),
    db.select({ purpose: llmCalls.purpose, usd: total, calls: counted }).from(llmCalls).groupBy(llmCalls.purpose).orderBy(desc(total)),
  ]);
  return c.json({ frozen: money!.frozen, llm, cases: caseCount, outcomes, runs: recent, purposes });
});

/** What happened lately, and what went wrong: refused or unanswered requests, failed jobs and failed LLM calls. */
admin.get("/activity", async (c) => {
  const columns = {
    id: steps.id, at: steps.createdAt, kind: steps.kind, title: steps.title, detail: steps.detail, bank: steps.bank,
    caseId: steps.caseId, caseName: cases.cityCaseId, run: runs.cityRunId,
  };
  const from = () => db.select(columns).from(steps).innerJoin(runs, eq(runs.id, steps.runId)).leftJoin(cases, eq(cases.id, steps.caseId));
  const [recent, errors, stuck, llm] = await Promise.all([
    from().orderBy(desc(steps.id)).limit(60),
    from().where(sql`${steps.kind} = 'ERROR' or (${steps.kind} = 'RESULT' and ${steps.data}->'result'->>'status' = 'REJECTED')`).orderBy(desc(steps.id)).limit(40),
    db.select({ id: jobs.id, at: jobs.createdAt, kind: jobs.kind, error: jobs.lastError, attempts: jobs.attempts, status: jobs.status }).from(jobs)
      .where(sql`${jobs.status} = 'FAILED' or (${jobs.status} = 'PENDING' and ${jobs.attempts} > 0)`).orderBy(desc(jobs.id)).limit(40),
    db.select({ id: llmCalls.id, at: llmCalls.createdAt, purpose: llmCalls.purpose, ms: llmCalls.ms }).from(llmCalls)
      .where(eq(llmCalls.ok, false)).orderBy(desc(llmCalls.id)).limit(20),
  ]);
  return c.json({ recent, errors, jobs: stuck, llm });
});

admin.get("/cases", async (c) => c.json(await listCases(null, 200)));
admin.get("/cases/:id", async (c) => {
  const found = await readCase(c.req.param("id"), null);
  return found ? c.json(found) : c.json({ error: "NOT_FOUND" }, 404);
});
