export const BANK_IDS = ["BCB", "DOEL", "NEON", "OHB", "SKY"] as const;
export type BankId = (typeof BANK_IDS)[number];

export const BANK_NAMES: Record<BankId, string> = {
  BCB: "Byte City Bank",
  DOEL: "Doel Wallet",
  NEON: "Neon Bank",
  OHB: "Old Harbour Bank",
  SKY: "Skyline Bank",
};

const PREFIXES: Record<string, BankId> = { BC: "BCB", DW: "DOEL", NB: "NEON", OH: "OHB", SK: "SKY" };

/** The bank that holds an account, read from its id. `null` for cash or anything unknown. */
export const bankOf = (accountId: string): BankId | null => PREFIXES[accountId.slice(0, 2)] ?? null;

export const CALLER_INFO = [
  "TRANSACTION_ID", "AMOUNT_AND_TIME", "RECIPIENT", "PAYMENT_PROOF", "ONE_TIME_CODE",
  "RECENT_ACTIVITY", "POLICE_REPORT", "HOW_IT_HAPPENED", "SOURCE_OF_MONEY",
] as const;
export type CallerInfo = (typeof CALLER_INFO)[number];

export const INFO_WORDS: Record<CallerInfo, string> = {
  TRANSACTION_ID: "the transaction id", AMOUNT_AND_TIME: "the amount and time", RECIPIENT: "who received the money",
  PAYMENT_PROOF: "a proof of the payment", ONE_TIME_CODE: "the one-time code", RECENT_ACTIVITY: "the account's recent activity",
  POLICE_REPORT: "a police report", HOW_IT_HAPPENED: "what happened", SOURCE_OF_MONEY: "where the money came from",
};

export const taka = (amount: number) => `${amount.toLocaleString("en-US")} Tk`;

export type Outcome =
  | "RECOVERED" | "PARTIAL" | "LOST" | "REJECTED" | "DUPLICATE" | "RELEASED" | "RELEASE_REFUSED";

/** A reason for or against an account being part of the theft. Positive weight means suspicion. */
export type Signal = { code: string; weight: number; text: string };

export type Verdict = "INVOLVED" | "UNSURE" | "INNOCENT";
