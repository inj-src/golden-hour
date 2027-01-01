import { and, asc, desc, eq, inArray, sql } from "@golden/db";
import type { BankId, Signal } from "@golden/shared";
import { bankOf } from "@golden/shared";
import { z } from "zod";
import { db, tables } from "../db.ts";
import { scrub } from "../log.ts";
import { mayReadStep, redact, redactDeep, viewFor } from "./visibility.ts";

const { cases, caseBanks, messages, freezes, steps, llmCalls, runs, trail, assessments, caseLinks, corrections } = tables;

/** Cases for a list, newest first. With a bank, only the ones that concern it. */
export async function listCases(bank: BankId | null, limit = 100, runId?: string) {
  const rows = await db.select({
    id: cases.id, runId: cases.runId, updatedAt: sql<Date>`coalesce((select max(s.created_at) from ${steps} s where s.case_id = ${cases.id}), ${cases.createdAt})`.mapWith(cases.createdAt), name: cases.cityCaseId, run: runs.cityRunId, running: sql<boolean>`${runs.status} = 'RUNNING'`, kind: cases.kind,
    status: cases.status, outcome: cases.outcome, amount: cases.reportedAmount, urgent: cases.urgent, doubts: sql<number>`cardinality(${cases.doubts})`.mapWith(Number),
    openedAt: cases.openedAt, closedAt: cases.closedAt, createdAt: cases.createdAt,
    customer: sql<string | null>`(select m.customer_name from ${messages} m where m.case_id = ${cases.id} order by m.at limit 1)`,
    customerBank: sql<BankId>`(select m.bank from ${messages} m where m.case_id = ${cases.id} order by m.at limit 1)`,
    banks: sql<BankId[]>`array(select distinct b.bank from ${caseBanks} b where b.case_id = ${cases.id} order by 1)`,
    frozen: sql<number>`coalesce((select sum(f.amount) from ${freezes} f where f.case_id = ${cases.id} and f.status in ('ACTIVE','UNDER_REVIEW')
      and (${bank}::text is null or f.bank = ${bank} or exists (select 1 from ${caseBanks} b where b.case_id = f.case_id and b.bank = ${bank} and b.role = 'CUSTOMER'))), 0)`.mapWith(Number),
    costUsd: sql<number>`coalesce((select sum(l.cost_usd) from ${llmCalls} l where l.case_id = ${cases.id}
      or (l.run_id = ${cases.runId} and l.message_id in (select m.id from ${messages} m where m.run_id = ${cases.runId} and m.case_id = ${cases.id}))), 0)`.mapWith(Number),
    linked: sql<number>`(select count(distinct k.other_case_id) from ${caseLinks} k where k.case_id = ${cases.id})`.mapWith(Number),
  }).from(cases).innerJoin(runs, eq(runs.id, cases.runId))
    .where(and(
      bank ? sql`exists (select 1 from ${caseBanks} b where b.case_id = ${cases.id} and b.bank = ${bank})` : undefined, runId ? eq(cases.runId, runId) : undefined,
    ))
    .orderBy(desc(cases.createdAt)).limit(limit);
  return rows.map((row) => (bank && row.customerBank !== bank ? { ...row, customer: null } : row));
}

/** One case with everything we recorded, as far as `bank` may see it. Null if it doesn't concern that bank. */
export async function readCase(id: string, bank: BankId | null) {
  if (!z.uuid().safeParse(id).success) return null;
  const [found] = await db.select().from(cases).where(eq(cases.id, id));
  if (!found) return null;
  const roles = await db.select().from(caseBanks).where(eq(caseBanks.caseId, id));
  if (bank && !roles.some((r) => r.bank === bank)) return null;

  const [run, said, trace, held, movements, judged, links, fixes, cost] = await Promise.all([
    db.select().from(runs).where(eq(runs.id, found.runId)).then((r) => r[0]!),
    db.select().from(messages).where(eq(messages.caseId, id)).orderBy(asc(messages.at)),
    db.select().from(steps).where(eq(steps.caseId, id)).orderBy(asc(steps.id)),
    db.select().from(freezes).where(eq(freezes.caseId, id)).orderBy(asc(freezes.createdAt)),
    db.select().from(trail).where(eq(trail.caseId, id)).orderBy(asc(trail.at)),
    db.select().from(assessments).where(eq(assessments.caseId, id)),
    db.select({ caseId: caseLinks.otherCaseId, accountId: caseLinks.accountId, name: cases.cityCaseId }).from(caseLinks)
      .innerJoin(cases, eq(cases.id, caseLinks.otherCaseId)).where(eq(caseLinks.caseId, id)),
    db.select().from(corrections).where(eq(corrections.caseId, id)).orderBy(desc(corrections.createdAt)),
    db.select({ usd: sql<number>`coalesce(sum(${llmCalls.costUsd}), 0)`.mapWith(Number), calls: sql<number>`count(*)`.mapWith(Number) })
      .from(llmCalls).where(and(eq(llmCalls.runId, found.runId), sql`(${llmCalls.caseId} = ${id} or ${llmCalls.messageId} in
        (select m.id from ${messages} m where m.run_id = ${found.runId} and m.case_id = ${id}))`)),
  ]);
  const view = viewFor(bank, roles, said.map((m) => m.customerName), movements);
  const readable = trace.filter((s) => mayReadStep(view, s));
  const ownAccount = (account: string) => !bank || bankOf(account) === bank;
  const mine = await visibleLinks(links, bank);

  return {
    id, runId: found.runId, name: found.cityCaseId, run: run.cityRunId, running: run.status === "RUNNING", kind: found.kind, status: found.status, outcome: found.outcome,
    amount: found.reportedAmount, urgent: found.urgent, openedAt: found.openedAt, closedAt: found.closedAt,
    banks: roles, costUsd: cost[0]!.usd, llmCalls: cost[0]!.calls,
    doubts: found.doubts.map((d) => redact(view, d)),
    customer: view.isCustomerBank ? said[0]?.customerName ?? null : null,
    messages: view.isCustomerBank ? said.map(({ id, at, bank, customerName, text, attachments }) => ({
      id, at, bank, customerName, text: scrub(text), files: (attachments as { name: string }[]).map((f) => f.name),
    })) : [],
    messageToCaller: view.isCustomerBank ? found.messageToCaller : null,
    reportToBank: found.reportToBank && view.isCustomerBank ? redact(view, found.reportToBank) : null,
    steps: readable.map(({ id, cityTime, createdAt, kind, title, detail, bank, documents, evidence, data }) =>
      ({ id, cityTime, createdAt, bank, kind, documents, ...redactDeep(view, { title, detail, evidence, data }) })),
    hiddenSteps: trace.length - readable.length,
    freezes: held.filter((f) => !bank || f.bank === bank || view.isCustomerBank).map((f) => redactDeep(view, f)),
    /** Set when only this bank's freezes are listed, so the page doesn't call other money unfrozen. */
    onlyFreezesOf: view.isCustomerBank ? null : bank,
    movements: movements.map((m) => redactDeep(view, { ...m, ...(view.bank && !ownAccount(m.fromAccount) && !ownAccount(m.toAccount) ? { ref: "hidden" } : {}) })),
    // How we judged an account is for the bank that holds it. Others see only that we looked.
    accounts: judged.map((a) => ({
      accountId: redact(view, a.accountId), bank: a.bank as BankId, verdict: a.verdict, stolenHere: a.stolenHere,
      signals: ownAccount(a.accountId) ? redactDeep(view, a.signals as Signal[]) : null, score: ownAccount(a.accountId) ? a.score : null,
    })),
    links: mine.map((l) => ({ ...l, accountId: redact(view, l.accountId) })),
    corrections: fixes.filter((f) => !bank || f.bank === bank),
  };
}

async function visibleLinks(links: { caseId: string; accountId: string; name: string }[], bank: BankId | null) {
  if (!bank || !links.length) return links;
  const allowed = await db.select({ id: caseBanks.caseId }).from(caseBanks)
    .where(and(eq(caseBanks.bank, bank), inArray(caseBanks.caseId, links.map((l) => l.caseId))));
  return links.filter((l) => allowed.some((a) => a.id === l.caseId));
}
