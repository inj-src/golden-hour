import { and, desc, eq, getTableColumns } from "@golden/db";
import { bankOf, type Signal } from "@golden/shared";
import { Hono } from "hono";
import { z } from "zod";
import { db, tables } from "../db.ts";
import { scrub } from "../log.ts";
import { approvedBankOnly, type Env } from "./auth.ts";
import { listCases, readCase } from "./cases.ts";

const { assessments, caseBanks, cases, corrections, documents, freezes, notices, runs } = tables;

export const bank = new Hono<Env>().use(approvedBankOnly);

bank.get("/cases", async (c) => c.json(await listCases(c.get("bank"))));
bank.get("/cases/:id", async (c) => {
  const found = await readCase(c.req.param("id"), c.get("bank"));
  return found ? c.json(found) : c.json({ error: "NOT_FOUND" }, 404);
});

bank.get("/freezes", async (c) => c.json(await db.select({
  id: freezes.id, caseId: freezes.caseId, caseName: cases.cityCaseId, run: runs.cityRunId, accountId: freezes.accountId, amount: freezes.amount,
  kind: freezes.kind, status: freezes.status, basis: freezes.basis, expiresAt: freezes.expiresAt, createdAt: freezes.createdAt,
}).from(freezes).innerJoin(cases, eq(cases.id, freezes.caseId)).innerJoin(runs, eq(runs.id, freezes.runId))
  .where(eq(freezes.bank, c.get("bank"))).orderBy(desc(freezes.createdAt)).limit(200)));

const notice = z.object({ title: z.string().trim().min(3).max(120), body: z.string().trim().min(3).max(2000) });
const own = (bankId: string, id: string) => and(eq(notices.bank, bankId), eq(notices.id, id));
const isId = (id: string) => z.uuid().safeParse(id).success;

bank.get("/notices", async (c) => c.json(await db.select().from(notices).where(eq(notices.bank, c.get("bank"))).orderBy(desc(notices.updatedAt))));
bank.post("/notices", async (c) => {
  const body = notice.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "BAD_REQUEST" }, 400);
  const [added] = await db.insert(notices).values({ ...body.data, bank: c.get("bank"), createdBy: c.get("visitor").id }).returning();
  return c.json(added, 201);
});
bank.put("/notices/:id", async (c) => {
  const body = notice.safeParse(await c.req.json().catch(() => null));
  if (!body.success || !isId(c.req.param("id"))) return c.json({ error: "BAD_REQUEST" }, 400);
  const [changed] = await db.update(notices).set({ ...body.data, updatedAt: new Date() }).where(own(c.get("bank"), c.req.param("id"))).returning();
  return changed ? c.json(changed) : c.json({ error: "NOT_FOUND" }, 404);
});
bank.delete("/notices/:id", async (c) => {
  if (!isId(c.req.param("id"))) return c.json({ error: "BAD_REQUEST" }, 400);
  const gone = await db.delete(notices).where(own(c.get("bank"), c.req.param("id"))).returning();
  return gone.length ? c.json({ ok: true }) : c.json({ error: "NOT_FOUND" }, 404);
});

bank.get("/documents", async (c) => c.json(await db.select({
  id: documents.id, docId: documents.docId, title: documents.title, issued: documents.issued, effective: documents.effective, replaces: documents.replaces, body: documents.body,
  // A rule that changed during a run counts only in that run.
  run: runs.cityRunId,
}).from(documents).leftJoin(runs, eq(runs.id, documents.runId)).where(and(eq(documents.issuer, c.get("bank")), eq(documents.withdrawn, false))).orderBy(desc(documents.effective), desc(runs.createdAt))));

const correction = z.object({
  accountId: z.string().min(3), rightVerdict: z.enum(["INVOLVED", "INNOCENT"]), reason: z.string().trim().min(10).max(1000),
});

/** An officer says we judged an account wrongly. We keep the signals we saw, so later cases that look alike can use it. */
bank.post("/cases/:id/corrections", async (c) => {
  const id = c.req.param("id");
  const body = correction.safeParse(await c.req.json().catch(() => null));
  if (!body.success || !isId(id)) return c.json({ error: "BAD_REQUEST" }, 400);
  const { accountId, rightVerdict, reason } = body.data;
  const [judged] = await db.select(getTableColumns(assessments)).from(assessments)
    .innerJoin(caseBanks, and(eq(caseBanks.caseId, assessments.caseId), eq(caseBanks.bank, c.get("bank"))))
    .where(and(eq(assessments.caseId, id), eq(assessments.accountId, accountId)));
  // Only the bank that holds an account may correct how we judged it.
  if (!judged || bankOf(accountId) !== c.get("bank")) return c.json({ error: "NOT_FOUND" }, 404);
  if (judged.verdict === rightVerdict) return c.json({ error: "SAME_VERDICT" }, 409);
  const [added] = await db.insert(corrections).values({
    caseId: id, bank: c.get("bank"), accountId, accountType: judged.accountType, wrongVerdict: judged.verdict, rightVerdict,
    reason: scrub(reason), signals: (judged.signals as Signal[]).map((s) => s.code), createdBy: c.get("visitor").id,
  }).returning();
  return c.json(added, 201);
});
