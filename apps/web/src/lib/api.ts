import type { BankId, Signal, Verdict } from "@golden/shared";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: init?.method, headers: init?.body ? { "content-type": "application/json" } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, body?.error ?? "UNKNOWN");
  return body as T;
}

export type Me = { id: string; name: string; email: string; role: "ADMIN" | "OFFICER"; bankId: BankId | null; bankStatus: string | null };

export type CaseRow = {
  id: string; name: string; run: string; running: boolean; kind: "THEFT" | "RELEASE" | "QUESTION"; status: "OPEN" | "CLOSED"; outcome: string | null;
  amount: number | null; urgent: boolean; doubts: number; openedAt: string; closedAt: string | null; customer: string | null;
  customerBank: BankId; banks: BankId[]; frozen: number; costUsd: number; linked: number;
};

export type Step = {
  id: number; cityTime: string | null; createdAt: string; kind: "EVENT" | "LOOKUP" | "LLM" | "DECISION" | "ACTION" | "RESULT" | "ERROR";
  title: string; detail: string | null; bank: BankId | null; documents: string[]; evidence: string[]; data: unknown;
};

export type Freeze = {
  id: string; accountId: string; bank: BankId; amount: number; kind: "TEMPORARY" | "PERMANENT";
  status: "ACTIVE" | "UNDER_REVIEW" | "LAPSED" | "RELEASED"; basis: string; expiresAt: string | null;
};
export type FreezeRow = Freeze & { caseId: string; caseName: string; run: string };

export type Movement = {
  ref: string; at: string; amount: number; stolen: number; fromAccount: string; fromBank: string; toAccount: string; toBank: string;
};

export type JudgedAccount = { accountId: string; bank: BankId; verdict: Verdict; stolenHere: number; score: number | null; signals: Signal[] | null };

export type CaseDetail = Omit<CaseRow, "doubts" | "banks" | "frozen" | "linked" | "customerBank"> & {
  llmCalls: number; doubts: string[]; banks: { bank: BankId; role: "CUSTOMER" | "HOLDER" }[];
  messages: { id: string; at: string; bank: BankId; customerName: string; text: string; files: string[] }[];
  messageToCaller: string | null; reportToBank: string | null; steps: Step[]; hiddenSteps: number; freezes: Freeze[]; onlyFreezesOf: BankId | null;
  movements: Movement[]; accounts: JudgedAccount[]; links: { caseId: string; accountId: string; name: string }[];
  corrections: { id: string; accountId: string | null; wrongVerdict: Verdict; rightVerdict: Verdict; reason: string; createdAt: string }[];
};

export type Notice = { id: string; title: string; body: string; updatedAt: string };
export type BankDocument = { id: string; docId: string; title: string; issued: string; effective: string; replaces: string | null; body: string;
  /** Set when the rule changed during a run, and counts only there. */
  run: string | null;
};

export type AdminBank = {
  id: BankId; name: string; status: "NONE" | "PENDING" | "APPROVED" | "SUSPENDED"; applicant: string | null; email: string | null;
  cases: number; openCases: number; frozen: number;
};

export type Overview = {
  frozen: number; llm: { usd: number; calls: number; failed: number }; cases: { all: number; open: number };
  outcomes: { outcome: string | null; n: number }[]; purposes: { purpose: string; usd: number; calls: number }[];
  runs: { id: string; name: string; status: string; createdAt: string; cases: number; costUsd: number }[];
};

type ActivityStep = {
  id: number; at: string; kind: Step["kind"]; title: string; detail: string | null; bank: BankId | null; caseId: string | null; caseName: string | null; run: string;
};
export type Activity = {
  recent: ActivityStep[]; errors: ActivityStep[];
  jobs: { id: number; at: string; kind: string; error: string | null; attempts: number; status: string }[];
  llm: { id: number; at: string; purpose: string; ms: number }[];
};
