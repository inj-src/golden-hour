import { type BankId, BANK_NAMES, bankOf } from "@golden/shared";
import type { listCases, readCase } from "./cases.ts";

type Found = NonNullable<Awaited<ReturnType<typeof readCase>>>;
type Row = Awaited<ReturnType<typeof listCases>>[number];

const KIND = { THEFT: "Theft report", RELEASE: "Release request", QUESTION: "Account question" } as const;
const TITLES = { ...KIND } as Record<string, string>;

/** Times in a case are the city's own clock. */
export const cityClock = (at: Date | null) =>
  at ? at.toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" }) : "";

const titleOf = (kind: string, customer: string | null, bank: string | undefined) =>
  `${TITLES[kind] ?? kind}, ${customer ?? `a ${BANK_NAMES[bank as BankId] ?? "bank"} customer`}`;

const statusOf = (item: { status: string; running: boolean }) =>
  item.status === "CLOSED" ? "closed" : item.running ? "investigating" : "unfinished";

const URGENT = "The system is still chasing the money in this case.";

export const freezeStatus = (f: { kind: string; status: string }) =>
  f.status === "UNDER_REVIEW" ? "under_review" : f.status === "LAPSED" ? "expired" : f.status === "RELEASED" ? "released"
    : f.kind === "TEMPORARY" ? "temporary" : "confirmed";

/** One case as the portal's lists show it. */
export const summaryOf = (row: Row) => ({
  id: row.id, name: row.name, run: row.run, run_id: row.runId, title: titleOf(row.kind, row.customer, row.customerBank), status: statusOf(row),
  outcome: row.outcome?.toLowerCase() ?? null, urgent_reason: row.urgent && row.running ? URGENT : null, unsure_count: row.doubts,
  home_bank: row.customerBank, banks: row.banks, amount_stolen: row.kind === "THEFT" ? row.amount ?? 0 : 0, amount_frozen: row.frozen,
  opened_at: row.createdAt, updated_at: row.updatedAt, llm_cost_usd: row.costUsd,
});

type Node = {
  id: string; account_id: string; masked: boolean; bank_id: string; hop: number; kind: "victim" | "suspect" | "innocent" | "cash_out";
  received: number; frozen: number; freeze_status: string | null; frozen_at: string | null; note: string | null;
  /** This viewer's bank may not say whether another bank froze the money. */
  unknown: boolean;
};

/** The route of the stolen money. Everything here was already redacted for the viewer. */
function mapOf(found: Found) {
  const moves = found.movements.map((m, i) => ({
    ...m, id: `${m.ref}-${i}`, to: m.toAccount === "CASH" ? `CASH from ${m.fromAccount}` : m.toAccount,
  }));
  const hop = new Map<string, number>();
  for (const m of moves) {
    if (!hop.has(m.fromAccount)) hop.set(m.fromAccount, 0);
    if (!hop.has(m.to)) hop.set(m.to, hop.get(m.fromAccount)! + 1);
  }
  const sum = (list: typeof moves) => list.reduce((total, m) => total + m.stolen, 0);
  const nodes = [...hop].map(([id, at]): Node => {
    const into = moves.filter((m) => m.to === id), out = moves.filter((m) => m.fromAccount === id);
    const cash = id.startsWith("CASH");
    const bank = cash ? into[0]!.fromBank : into[0]?.toBank ?? out[0]!.fromBank;
    const judged = found.accounts.find((a) => a.accountId === id);
    const held = found.freezes.filter((f) => f.accountId === id && (f.status === "ACTIVE" || f.status === "UNDER_REVIEW"));
    const last = held.at(-1);
    const masked = id.startsWith("an account");
    return {
      id, account_id: cash ? "Cash" : masked ? `Number hidden${/ \(no\. \d+\)$/.exec(id)?.[0] ?? ""}` : id, masked, bank_id: bank, hop: at,
      kind: cash ? "cash_out" : !into.length ? "victim" : judged?.verdict === "INNOCENT" ? "innocent" : "suspect",
      received: into.length ? sum(into) : sum(out), frozen: held.reduce((total, f) => total + f.amount, 0), freeze_status: last ? freezeStatus(last) : null,
      frozen_at: last ? cityTimeAt(found, last.createdAt) : null,
      note: judged?.verdict === "UNSURE" ? "The system is not sure whether this account is part of the theft." : null,
      unknown: found.onlyFreezesOf !== null && bank !== found.onlyFreezesOf && !cash && into.length > 0,
    };
  });
  const edges = moves.map((m) => ({
    id: m.id, ref: m.ref === "hidden" ? null : m.ref, from: m.fromAccount, to: m.to, amount: m.stolen, at: m.at, city_time: cityClock(m.at),
  }));
  return { nodes, edges };
}

/** We store when a freeze came in real time. The step recorded just before it knows the city's time. */
function cityTimeAt(found: Found, real: Date): string | null {
  const before = found.steps.filter((s) => s.cityTime && s.createdAt.getTime() <= real.getTime() + 1000).at(-1);
  return before?.cityTime?.toISOString() ?? null;
}

const STEP_KIND = { EVENT: "message", LOOKUP: "lookup", LLM: "llm", DECISION: "decision", ACTION: "ask", RESULT: "answer", ERROR: "system" } as const;

/** The city answers a refused request with `status: REJECTED`. */
export const isRefused = (data: unknown) => (data as { result?: { status?: string } } | null)?.result?.status === "REJECTED";

export function detailOf(found: Found, titles: Map<string, string>, updatedAt: Date) {
  const home = found.banks.find((b) => b.role === "CUSTOMER")?.bank;
  const steps = found.steps.map((s) => ({
    id: String(s.id), at: s.createdAt, city_time: cityClock(s.cityTime), kind: STEP_KIND[s.kind], title: s.title, detail: s.detail,
    result: s.kind === "ERROR" || (s.kind === "RESULT" && isRefused(s.data)) ? "failed" : "ok", bank_id: s.bank,
    document_ids: s.documents, evidence_ids: s.evidence, data: s.data && Object.keys(s.data as object).length ? s.data : null,
  }));
  const closing = found.steps.findLast((s) => s.kind === "DECISION" && s.title.startsWith("Case closed"));
  return {
    id: found.id, name: found.name, run: found.run, run_id: found.runId, title: titleOf(found.kind, found.customer, home), status: statusOf(found),
    outcome: found.outcome?.toLowerCase() ?? null, urgent_reason: found.urgent && found.running ? URGENT : null,
    unsure_count: found.doubts.length, uncertainties: found.doubts, home_bank: home, banks: found.banks.map((b) => b.bank),
    amount_stolen: found.kind === "THEFT" ? found.amount ?? 0 : 0,
    amount_frozen: found.freezes.filter((f) => f.status === "ACTIVE" || f.status === "UNDER_REVIEW").reduce((t, f) => t + f.amount, 0),
    opened_at: found.openedAt, closed_at: found.closedAt, updated_at: updatedAt, llm_cost_usd: found.costUsd, llm_calls: found.llmCalls,
    summary: closing?.detail ?? "", hidden_steps: found.hiddenSteps, steps,
    messages: found.messages.map((m) => ({ id: m.id, customer: m.customerName, bank_id: m.bank, at: m.at, text: m.text, attachments: m.files })),
    messages_hidden: !found.messages.length && found.onlyFreezesOf !== null,
    decisions: found.steps.filter((s) => s.kind === "DECISION").map((s) => ({
      id: String(s.id), city_time: cityClock(s.cityTime), title: s.title, reason: s.detail ?? "",
      documents: s.documents.map((id) => ({ id, title: titles.get(id) ?? id })), evidence: s.evidence,
    })),
    accounts: found.accounts.map((a) => ({
      account_id: a.accountId, bank_id: a.bank, verdict: a.verdict, stolen_here: a.stolenHere, signals: a.signals,
      corrections: found.corrections.filter((c) => c.accountId === a.accountId).map((c) => ({ id: c.id, right_verdict: c.rightVerdict, reason: c.reason })),
      own: bankOf(a.accountId) !== null && a.signals !== null,
    })),
    freezes: found.freezes.map((f) => ({
      id: f.id, account_id: f.accountId, bank_id: f.bank, amount: f.amount, status: freezeStatus(f), document_id: f.basis,
      city_time: cityClock(new Date(cityTimeAt(found, f.createdAt) ?? f.createdAt)), until: f.status === "ACTIVE" && f.expiresAt ? cityClock(f.expiresAt) : null,
    })),
    map: mapOf(found),
    linked_cases: found.links.map((l) => ({ id: l.caseId, name: l.name, shared_account: l.accountId })),
    reply_to_caller: found.messageToCaller, report_to_bank: found.reportToBank,
  };
}
