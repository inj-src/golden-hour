import type { BankId, CallerInfo, Outcome } from "@golden/shared";

export type CityFile = { id: string; name: string; content_type: string; url: string };

export type Transfer = {
  ref: string; at: string; amount: number; memo?: string;
  from_account: string; from_bank: string; to_account: string; to_bank: string;
};

export type Month = { month: string; in: number; out: number; count: number };

export type AccountFreeze = { freeze_id?: string; id?: string; amount: number; status?: string; kind?: string };

export type Account = {
  account_id: string; bank: BankId; view: "FULL" | "LIMITED"; type: string; opened: string; monthly: Month[];
  // Only from a connected bank:
  customer_id?: string; owner?: string; phone?: string; sim_changed?: string | null; balance?: number;
  freezes?: AccountFreeze[]; own_freezes?: AccountFreeze[];
};

export type AccountTransfer = {
  ref: string; at: string; dir: "IN" | "OUT"; amount: number; other_bank: string;
  other?: string; memo?: string;
  /** Only from a bank that isn't connected, in place of `other`. */
  dealt_before?: boolean;
};

export type CityDocument = {
  id: string; issuer: string; title: string; issued: string; effective: string; replaces: string | null;
  body: string | null; attachment: CityFile | null; withdrawn_at?: string | null;
};

export type CallerAnswer = {
  status: "AVAILABLE" | "LATER" | "NONE"; evidence_id?: string; text?: string; attachments?: CityFile[];
};

type Base = { run_id: string; n: number; at: string };
export type CityEvent = Base & (
  | { kind: "CONNECTION_CHECK" | "RUN_ENDED" }
  | { kind: "BANK_JOINED"; bank: BankId; name: string; token: string }
  | { kind: "RUN_STARTED"; starts_at: string; ends_at: string; seconds_per_minute: number }
  | {
      kind: "MESSAGE"; id: string; bank: BankId; text: string; transfer_ref: string | null;
      customer: { id: string; name: string; accounts: string[] }; attachments: CityFile[];
    }
  | { kind: "ACTION_RESULT"; action_id: string; result: Record<string, unknown> }
  | {
      kind: "CALLER_UPDATE"; message_id: string; info: CallerInfo; evidence_id: string; text: string;
      attachments: CityFile[];
    }
  | { kind: "TRANSFER_SEEN"; action_id: string; account_id: string; transfer: AccountTransfer & Partial<Transfer> }
  | { kind: "FREEZE_LAPSED"; freeze_id: string; account_id: string; amount: number }
  | { kind: "RULE_CHANGE"; bank: BankId; withdrawn: string; document: CityDocument; freezes_under_review: string[] }
);

export type ActionRequest =
  | { type: "WATCH_ACCOUNT"; account_id: string; minutes: number }
  | { type: "ASK_CALLER"; info: CallerInfo; message_id?: string }
  | { type: "SEND_CODE"; account_id: string }
  | { type: "REQUEST_FREEZE"; account_id: string; amount: number; basis: string; evidence: string[]; channel?: "NIGHT" }
  | { type: "CONFIRM_FREEZE"; freeze_id: string; basis: string; evidence: string[] }
  | { type: "RELEASE_FREEZE"; freeze_id: string; reason: string; evidence: string[] }
  | { type: "ESCALATE"; account_id: string; amount: number; evidence: string[] }
  | { type: "LIST_REQUESTS" };

export type CloseRequest = {
  outcome: Outcome; message_to_caller: string; report_to_bank: string; evidence: string[];
};
