import { BANK_NAMES, type BankId, taka as inTaka } from "@golden/shared";

export const taka = (amount: number | null | undefined) => (amount == null ? "—" : inTaka(amount));
export const usd = (amount: number) => `$${amount < 0.1 ? amount.toFixed(4) : amount.toFixed(2)}`;
export const bankName = (id: string) => BANK_NAMES[id as BankId] ?? id;

/** Times inside a case are the city's own clock, so they are always shown in Dhaka time. */
export const cityTime = (at: string | null) =>
  at ? new Date(at).toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" }) : "";
export const realTime = (at: string) =>
  new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export const OUTCOME: Record<string, { text: string; tone: Tone }> = {
  RECOVERED: { text: "Recovered", tone: "safe" },
  PARTIAL: { text: "Partly recovered", tone: "unsure" },
  LOST: { text: "Lost", tone: "stolen" },
  REJECTED: { text: "No theft found", tone: "plain" },
  DUPLICATE: { text: "Duplicate", tone: "plain" },
  RELEASED: { text: "Freeze released", tone: "safe" },
  RELEASE_REFUSED: { text: "Release refused", tone: "plain" },
};
export type Tone = "safe" | "stolen" | "unsure" | "plain";

export const KIND = { THEFT: "Theft report", RELEASE: "Release request", QUESTION: "Account question" } as const;
export const VERDICT = {
  INVOLVED: { text: "Part of the theft", tone: "stolen" }, UNSURE: { text: "Unsure", tone: "unsure" }, INNOCENT: { text: "Looks ordinary", tone: "safe" },
} as const;
