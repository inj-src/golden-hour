// What the server's /api/portal addresses answer. See apps/server/src/web/portal.ts.

export type BankId = 'BCB' | 'DOEL' | 'NEON' | 'OHB' | 'SKY'
export type AccessStatus = 'pending' | 'approved' | 'suspended'

export interface Session { role: 'admin' | 'officer'; name: string; email: string; bank_id: BankId | null; status: AccessStatus }

/** `id` is unique. The city uses a `label` such as "R-1" again and again. */
export interface Run { id: string; label: string; status: 'active' | 'ended'; started_at: string }

export type CaseStatus = 'investigating' | 'unfinished' | 'closed'
export type Outcome = 'recovered' | 'partial' | 'lost' | 'rejected' | 'duplicate' | 'released' | 'release_refused'

export interface CaseSummary {
  id: string
  /** The city's own number for the case. It repeats between runs. */
  name: string
  run: string
  run_id: string
  title: string
  status: CaseStatus
  outcome: Outcome | null
  urgent_reason: string | null
  unsure_count: number
  home_bank: BankId
  banks: BankId[]
  amount_stolen: number
  amount_frozen: number
  opened_at: string
  updated_at: string
  llm_cost_usd: number
}

export type StepResult = 'ok' | 'failed'

export interface Step {
  id: string
  at: string
  city_time: string
  kind: 'message' | 'lookup' | 'llm' | 'decision' | 'ask' | 'answer' | 'system'
  title: string
  detail: string | null
  result: StepResult
  bank_id: BankId | null
  document_ids: string[]
  evidence_ids: string[]
  data: unknown
}

export interface Decision { id: string; city_time: string; title: string; reason: string; documents: { id: string; title: string }[]; evidence: string[] }

export type Verdict = 'INVOLVED' | 'UNSURE' | 'INNOCENT'
export interface JudgedAccount {
  account_id: string
  bank_id: BankId
  verdict: Verdict
  stolen_here: number
  /** Null when another bank holds the account. */
  signals: { code: string; weight: number; text: string }[] | null
  corrections: { id: string; right_verdict: Verdict; reason: string }[]
}

export type FreezeStatus = 'temporary' | 'confirmed' | 'under_review' | 'released' | 'expired'
/** A freeze inside a case. Times are the city's clock. */
export interface CaseFreeze {
  id: string; account_id: string; bank_id: BankId; amount: number; status: FreezeStatus; document_id: string; city_time: string; until: string | null
}
export interface Freeze {
  id: string; case_id: string; case_name: string; run: string; account_id: string; bank_id: BankId; amount: number; status: FreezeStatus
  document_id: string; requested_at: string
}

export interface MapNode {
  id: string
  account_id: string
  /** True when the number is hidden because the account belongs to another bank. */
  masked: boolean
  bank_id: BankId
  /** 0 is the victim. Each transfer adds one. */
  hop: number
  kind: 'victim' | 'suspect' | 'innocent' | 'cash_out'
  received: number
  frozen: number
  freeze_status: FreezeStatus | null
  frozen_at: string | null
  note: string | null
  /** True when another bank holds it, and we may not say whether that bank froze the money. */
  unknown: boolean
}
export interface MapEdge { id: string; ref: string | null; from: string; to: string; amount: number; at: string; city_time: string }

export interface CaseMessage { id: string; customer: string; bank_id: BankId; at: string; text: string; attachments: string[] }

export interface CaseDetail extends CaseSummary {
  uncertainties: string[]
  closed_at: string | null
  llm_calls: number
  summary: string
  messages: CaseMessage[]
  messages_hidden: boolean
  decisions: Decision[]
  accounts: JudgedAccount[]
  steps: Step[]
  hidden_steps: number
  freezes: CaseFreeze[]
  map: { nodes: MapNode[]; edges: MapEdge[] }
  linked_cases: { id: string; name: string; shared_account: string }[]
  reply_to_caller: string | null
  report_to_bank: string | null
}

export interface BankDocument {
  id: string
  doc_id: string
  issuer: BankId
  title: string
  language: 'English' | 'Bangla' | 'English and Bangla'
  issued_on: string
  effective_on: string
  replaced_by: { id: string; doc_id: string } | null
  /** Set when the bank changed this rule during a run. This version applies to that run only. */
  run: string | null
  text: string
}

export type MessageKind = 'theft_report' | 'release_request' | 'question' | 'no_request' | 'unread'
export interface CustomerMessage {
  id: string; at: string; run: string; bank_id: BankId; customer: string; text: string; attachments: number; kind: MessageKind
  case_id: string | null; case_name: string | null; reply: string | null; source_ids: string[]
}

export interface Notice { id: string; title: string; text: string; updated_at: string }

export interface Correction {
  id: string; case_id: string; case_name: string; account_id: string | null; wrong_verdict: Verdict; right_verdict: Verdict; reason: string; by: string; at: string
  used_in: { id: string; name: string }[]
}

export interface BankAccount { id: BankId; bank_id: BankId; officer: string; email: string; status: AccessStatus; signed_up_at: string }

export interface Failure {
  id: string; at: string; bank_id: BankId | null; case_id: string | null; case_name: string | null; what: string; handling: string
  state: 'recovered' | 'retrying' | 'unresolved'
}

export interface Overview {
  cases_open: number
  cases_total: number
  amount_stolen: number
  amount_frozen: number
  /** Temporary freezes that still need confirming. */
  amount_held: number
  amount_cashed_out: number
  llm_cost_usd: number
  llm_calls: number
  failures_unresolved: number
  banks: { bank_id: BankId; connected: boolean; cases: number; amount_frozen: number; failures: number }[]
}

export interface Activity { id: string; at: string; title: string; result: StepResult; bank_id: BankId | null; case_id: string | null; case_name: string | null; run: string }

export interface LlmCall {
  id: string; at: string; case_id: string | null; task: string; model: string; input_tokens: number; cached_tokens: number; output_tokens: number
  latency_ms: number; cost_usd: number; ok: boolean
}

export interface LogLine { id: string; at: string; level: string; text: string }
