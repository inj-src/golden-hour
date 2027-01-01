import { and, desc, eq, inArray, sql } from "@golden/db";
import { type BankId, BANK_IDS, type Signal } from "@golden/shared";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { db, tables } from "../db.ts";
import { recentLines, scrub } from "../log.ts";
import { adminOnly, type Visitor, visitorOf } from "./auth.ts";
import { listCases, readCase } from "./cases.ts";
import { detailOf, freezeStatus, isRefused, summaryOf } from "./portal-case.ts";

const { assessments, banks, caseBanks, cases, corrections, documents, freezes, jobs, llmCalls, messages, notices, runs, steps, trail, user } = tables;

type PortalEnv = { Variables: { visitor: Visitor; /** Null is our own admin, who sees every bank. */ bank: BankId | null } };
type Ctx = Context<PortalEnv>;

/** What the website reads. Writes go to the bank and admin routes. Access is checked on every request. */
export const portal = new Hono<PortalEnv>().use(async (c, next) => {
  const visitor = await visitorOf(c);
  if (!visitor) return c.json({ error: "SIGN_IN" }, 401);
  const isAdmin = visitor.role === "ADMIN";
  if (!isAdmin && (!visitor.bankId || visitor.bankStatus !== "APPROVED")) return c.json({ error: "NOT_APPROVED" }, 403);
  c.set("visitor", visitor);
  c.set("bank", isAdmin ? null : visitor.bankId);
  return next();
});
portal.use("/admin/*", adminOnly as never);

/** The run the page is filtered by, or undefined for all of them. */
const runOf = (c: Ctx) => z.uuid().safeParse(c.req.query("run")).data;
const mine = (c: Ctx) => c.get("bank");

portal.get("/runs", async (c) => c.json((await db.select().from(runs).orderBy(desc(runs.createdAt)).limit(50))
  .map((r) => ({ id: r.id, label: r.cityRunId, status: r.status === "ENDED" ? "ended" : "active", started_at: r.createdAt }))));

portal.get("/cases", async (c) => c.json((await listCases(mine(c), 200, runOf(c))).map(summaryOf)));

portal.get("/cases/:id", async (c) => {
  const found = await readCase(c.req.param("id"), mine(c));
  if (!found) return c.json({ error: "NOT_FOUND" }, 404);
  const used = [...new Set(found.steps.flatMap((s) => s.documents))];
  const titles = used.length ? await db.select({ id: documents.docId, title: documents.title }).from(documents).where(inArray(documents.docId, used)) : [];
  return c.json(detailOf(found, new Map(titles.map((t) => [t.id, t.title])), found.steps.at(-1)?.createdAt ?? found.openedAt));
});

portal.get("/freezes", async (c) => {
  const bank = mine(c), run = runOf(c);
  const rows = await db.select({ freeze: freezes, case: cases.cityCaseId, run: runs.cityRunId }).from(freezes)
    .innerJoin(cases, eq(cases.id, freezes.caseId)).innerJoin(runs, eq(runs.id, freezes.runId))
    .where(and(bank ? eq(freezes.bank, bank) : undefined, run ? eq(freezes.runId, run) : undefined)).orderBy(desc(freezes.createdAt)).limit(300);
  return c.json(rows.map(({ freeze: f, ...names }) => ({
    id: `${f.runId}-${f.id}`, case_id: f.caseId, case_name: names.case, run: names.run, account_id: f.accountId, bank_id: f.bank, amount: f.amount,
    status: freezeStatus(f), document_id: f.basis, requested_at: f.createdAt,
  })));
});

const MESSAGE_KIND: Record<string, string> = {
  THEFT_REPORT: "theft_report", RELEASE_REQUEST: "release_request", ACCOUNT_QUESTION: "question", GENERAL_QUESTION: "question", NOT_A_REQUEST: "no_request",
};

portal.get("/messages", async (c) => {
  const bank = mine(c), run = runOf(c);
  const rows = await db.select({
    message: messages, caseName: cases.cityCaseId, closing: cases.messageToCaller, run: runs.cityRunId, createdAt: runs.createdAt,
    sources: sql<string[] | null>`(select s.documents from ${steps} s where s.run_id = ${messages.runId} and s.message_id = ${messages.id}
      and s.title = 'Answered without opening a case' order by s.id desc limit 1)`,
  }).from(messages).innerJoin(runs, eq(runs.id, messages.runId)).leftJoin(cases, eq(cases.id, messages.caseId))
    .where(and(bank ? eq(messages.bank, bank) : undefined, run ? eq(messages.runId, run) : undefined)).orderBy(desc(runs.createdAt), desc(messages.at)).limit(300);
  return c.json(rows.map(({ message: m, caseName, closing, run, sources }) => {
    const reply = m.reply ?? closing;
    return {
      id: `${m.runId}-${m.id}`, at: m.at, run, bank_id: m.bank, customer: m.customerName, text: scrub(m.text), attachments: (m.attachments as unknown[]).length,
      kind: MESSAGE_KIND[(m.reading as { intent?: string } | null)?.intent ?? ""] ?? "unread", case_id: m.caseId, case_name: caseName,
      reply: reply && scrub(reply), source_ids: sources ?? [],
    };
  }));
});

portal.get("/documents", async (c) => {
  const bank = mine(c);
  const rows = await db.select({ document: documents, run: runs.cityRunId }).from(documents).leftJoin(runs, eq(runs.id, documents.runId))
    .where(and(bank ? eq(documents.issuer, bank) : undefined, eq(documents.withdrawn, false))).orderBy(desc(documents.effective), desc(runs.createdAt));
  return c.json(rows.map(({ document: d, run }) => {
    // A rule that changed during a run replaces the old one only in that run.
    const newer = rows.find((r) => r.document.replaces === d.docId && !r.document.runId)?.document;
    const bangla = /[\u0980-\u09FF]/.test(d.body), english = /[a-z]{3}/i.test(d.body);
    return {
      id: d.id, doc_id: d.docId, issuer: d.issuer, title: d.title, issued_on: d.issued, effective_on: d.effective, run,
      language: bangla && english ? "English and Bangla" : bangla ? "Bangla" : "English", replaced_by: newer ? { id: newer.id, doc_id: newer.docId } : null, text: d.body,
    };
  }));
});

portal.get("/notices", async (c) => {
  const bank = mine(c);
  return c.json((await db.select().from(notices).where(bank ? eq(notices.bank, bank) : undefined).orderBy(desc(notices.updatedAt)))
    .map((n) => ({ id: n.id, title: n.title, text: n.body, updated_at: n.updatedAt })));
});

portal.get("/corrections", async (c) => {
  const bank = mine(c);
  const [rows, touched] = await Promise.all([
    db.select({ fix: corrections, by: user.name, caseName: cases.cityCaseId }).from(corrections).innerJoin(cases, eq(cases.id, corrections.caseId))
      .leftJoin(user, eq(user.id, corrections.createdBy)).where(bank ? eq(corrections.bank, bank) : undefined).orderBy(desc(corrections.createdAt)),
    db.select({ caseId: cases.id, name: cases.cityCaseId, signals: assessments.signals }).from(assessments).innerJoin(cases, eq(cases.id, assessments.caseId))
      .where(and(sql`${assessments.signals} @> '[{"code":"officerCorrection"}]'`,
        bank ? sql`exists (select 1 from ${caseBanks} b where b.case_id = ${cases.id} and b.bank = ${bank})` : undefined)),
  ]);
  return c.json(rows.map(({ fix, by, caseName }) => {
    const used = touched.filter((t) => t.caseId !== fix.caseId && (t.signals as Signal[]).some((s) => s.code === "officerCorrection" && s.text.includes(`"${fix.reason}"`)));
    return {
      id: fix.id, case_id: fix.caseId, case_name: caseName, account_id: fix.accountId, wrong_verdict: fix.wrongVerdict, right_verdict: fix.rightVerdict, reason: fix.reason,
      by: by ?? "An officer", at: fix.createdAt, used_in: [...new Map(used.map((u) => [u.caseId, { id: u.caseId, name: u.name }])).values()],
    };
  }));
});

portal.get("/admin/banks", async (c) => c.json((await db.select({ id: banks.id, status: banks.status, officer: user.name, email: user.email, at: user.createdAt })
  .from(banks).innerJoin(user, eq(user.bankId, banks.id)).orderBy(banks.name))
  .map((b) => ({ id: b.id, bank_id: b.id, officer: b.officer, email: b.email, status: b.status === "NONE" ? "pending" : b.status.toLowerCase(), signed_up_at: b.at }))));

const num = (query: ReturnType<typeof sql>) => sql<number>`coalesce(${query}, 0)`.mapWith(Number);

portal.get("/admin/overview", async (c) => {
  const run = runOf(c);
  const live = sql`${freezes.status} in ('ACTIVE','UNDER_REVIEW')`;
  const [[count], [money], [cash], [llm], perBank, connected, failures] = await Promise.all([
    db.select({
      all: num(sql`count(*)`), open: num(sql`count(*) filter (where ${cases.status} = 'OPEN' and ${runs.status} = 'RUNNING')`),
      // Two reports of one theft are one loss, and a report we rejected is none.
      stolen: num(sql`sum(${cases.reportedAmount}) filter (where ${cases.kind} = 'THEFT' and coalesce(${cases.outcome}, '') not in ('DUPLICATE','REJECTED'))`),
    }).from(cases).innerJoin(runs, eq(runs.id, cases.runId)).where(run ? eq(cases.runId, run) : undefined),
    db.select({
      frozen: num(sql`sum(${freezes.amount}) filter (where ${live} and ${freezes.kind} = 'PERMANENT')`), held: num(sql`sum(${freezes.amount}) filter (where ${live} and ${freezes.kind} = 'TEMPORARY')`),
    }).from(freezes).where(run ? eq(freezes.runId, run) : undefined),
    db.select({ out: num(sql`sum(${trail.stolen})`) }).from(trail).innerJoin(cases, eq(cases.id, trail.caseId))
      .where(and(eq(trail.toAccount, "CASH"), sql`coalesce(${cases.outcome}, '') not in ('DUPLICATE','REJECTED')`, run ? eq(cases.runId, run) : undefined)),
    db.select({ usd: num(sql`sum(${llmCalls.costUsd})`), calls: num(sql`count(*)`) }).from(llmCalls).where(run ? eq(llmCalls.runId, run) : undefined),
    db.select({ bank: caseBanks.bank, n: num(sql`count(*)`) }).from(caseBanks).innerJoin(cases, eq(cases.id, caseBanks.caseId)).where(run ? eq(cases.runId, run) : undefined).groupBy(caseBanks.bank),
    db.select({ banks: runs.connectedBanks }).from(runs).where(run ? eq(runs.id, run) : undefined).orderBy(desc(runs.createdAt)).limit(1),
    failuresOf(run),
  ]);
  const frozenAt = await db.select({ bank: freezes.bank, sum: num(sql`sum(${freezes.amount})`) }).from(freezes).where(and(live, run ? eq(freezes.runId, run) : undefined)).groupBy(freezes.bank);
  return c.json({
    cases_open: count!.open, cases_total: count!.all, amount_stolen: count!.stolen, amount_frozen: money!.frozen, amount_held: money!.held, amount_cashed_out: cash!.out,
    llm_cost_usd: llm!.usd, llm_calls: llm!.calls, failures_unresolved: failures.filter((f) => f.state === "unresolved").length,
    banks: BANK_IDS.map((id) => ({
      bank_id: id, connected: connected[0]?.banks.includes(id) ?? false, cases: perBank.find((b) => b.bank === id)?.n ?? 0,
      amount_frozen: frozenAt.find((b) => b.bank === id)?.sum ?? 0, failures: failures.filter((f) => f.bank_id === id).length,
    })),
  });
});

portal.get("/admin/activity", async (c) => {
  const run = runOf(c);
  const rows = await db.select({ step: steps, caseName: cases.cityCaseId, run: runs.cityRunId }).from(steps).innerJoin(runs, eq(runs.id, steps.runId))
    .leftJoin(cases, eq(cases.id, steps.caseId)).where(run ? eq(steps.runId, run) : undefined).orderBy(desc(steps.id)).limit(200);
  return c.json(rows.map(({ step: s, caseName, run }) => ({
    id: String(s.id), at: s.createdAt, title: s.title, result: s.kind === "ERROR" || isRefused(s.data) ? "failed" : "ok", bank_id: s.bank, case_id: s.caseId, case_name: caseName, run,
  })));
});

/** What went wrong, and whether we got past it: a refused request, a failed step, job or LLM call. */
async function failuresOf(run: string | undefined) {
  const [bad, stuck, llm] = await Promise.all([
    db.select({
      id: steps.id, at: steps.createdAt, title: steps.title, detail: steps.detail, bank: steps.bank, caseId: steps.caseId, caseName: cases.cityCaseId,
      wentOn: sql<boolean>`exists (select 1 from ${steps} s where s.run_id = ${steps.runId} and s.id > ${steps.id} and s.kind <> 'ERROR'
        and (s.case_id = ${steps.caseId} or s.message_id = ${steps.messageId}))`,
    }).from(steps).leftJoin(cases, eq(cases.id, steps.caseId))
      .where(and(sql`(${steps.kind} = 'ERROR' or (${steps.kind} = 'RESULT' and ${steps.data}->'result'->>'status' = 'REJECTED'))`, run ? eq(steps.runId, run) : undefined)).orderBy(desc(steps.id)).limit(100),
    db.select().from(jobs).where(and(sql`(${jobs.status} = 'FAILED' or (${jobs.status} = 'PENDING' and ${jobs.attempts} > 0))`, run ? eq(jobs.runId, run) : undefined)).orderBy(desc(jobs.id)).limit(50),
    db.select({
      id: llmCalls.id, at: llmCalls.createdAt, purpose: llmCalls.purpose, ms: llmCalls.ms, caseId: llmCalls.caseId, caseName: cases.cityCaseId,
      laterOk: sql<boolean>`exists (select 1 from ${llmCalls} l where l.id > ${llmCalls.id} and l.ok and l.purpose = ${llmCalls.purpose}
        and l.run_id is not distinct from ${llmCalls.runId} and l.case_id is not distinct from ${llmCalls.caseId} and l.message_id is not distinct from ${llmCalls.messageId})`,
    }).from(llmCalls).leftJoin(cases, eq(cases.id, llmCalls.caseId)).where(and(eq(llmCalls.ok, false), run ? eq(llmCalls.runId, run) : undefined)).orderBy(desc(llmCalls.id)).limit(50),
  ]);
  return [
    ...bad.map((s) => ({
      id: `s${s.id}`, at: s.at, bank_id: s.bank, case_id: s.caseId, case_name: s.caseName, what: s.title, handling: s.detail ?? "", state: s.wentOn ? "recovered" : "unresolved",
    })),
    ...stuck.map((j) => ({
      id: `j${j.id}`, at: j.createdAt, bank_id: null, case_id: null, case_name: null, what: j.status === "FAILED" ? `Gave up on a job: ${j.kind}` : `Trying a job again: ${j.kind}`,
      handling: scrub(j.lastError ?? ""), state: j.status === "FAILED" ? "unresolved" : "retrying",
    })),
    ...llm.map((l) => ({
      id: `l${l.id}`, at: l.at, bank_id: null, case_id: l.caseId, case_name: l.caseName, what: `An LLM call failed: ${l.purpose}`,
      handling: `After ${(l.ms / 1000).toFixed(1)} s.${l.laterOk ? " A later try worked." : ""}`, state: l.laterOk ? "recovered" : "unresolved",
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
}
portal.get("/admin/failures", async (c) => c.json(await failuresOf(runOf(c))));

/** Every LLM call, added up by what it was for and by case. */
portal.get("/admin/costs", async (c) => {
  const run = runOf(c);
  const calls = await db.select({ call: llmCalls, viaMessage: messages.caseId }).from(llmCalls)
    .leftJoin(messages, and(eq(messages.runId, llmCalls.runId), eq(messages.id, llmCalls.messageId))).where(run ? eq(llmCalls.runId, run) : undefined).orderBy(llmCalls.id);
  return c.json(calls.map(({ call: l, viaMessage }) => ({
    id: String(l.id), at: l.createdAt, case_id: l.caseId ?? viaMessage, task: l.purpose, model: l.model, input_tokens: l.inputTokens, cached_tokens: l.cachedTokens,
    output_tokens: l.outputTokens, latency_ms: l.ms, cost_usd: l.costUsd, ok: l.ok,
  })));
});

portal.get("/admin/logs", (c) => c.json(recentLines(c.req.query("q") ?? "").map((text, i) => {
  const { time, level, message, data } = JSON.parse(text) as { time: string; level: string; message: string; data?: unknown };
  return { id: `${time}-${i}`, at: time, level, text: data === undefined ? message : `${message} ${JSON.stringify(data)}` };
})));
