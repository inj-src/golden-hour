import { type BankId, BANK_NAMES, bankOf } from "@golden/shared";

const ACCOUNT_ID = /\b(?:BC|DW|NB|OH|SK)-\d{3,}\b/g;

/**
 * What one bank may see of a case. A theft often crosses two banks, and each has its own duty of secrecy:
 * - The caller's bank sees the caller's words, our answers, and where the money went by bank.
 * - The bank that holds stolen money sees its own accounts, our requests to it, and why we made them,
 *   but not who the victim is or what they wrote.
 * - Nobody sees another bank's account numbers, except the direct counterparts of their own accounts,
 *   which their own records already show.
 */
export type View = { bank: BankId | null; isCustomerBank: boolean; names: string[]; counterparts: Set<string>;
  /** What we call each account that stays hidden. Two hidden accounts must not look like one. */
  hidden: Map<string, string>;
};

export function viewFor(
  bank: BankId | null, roles: { bank: string; role: string }[], names: string[], movements: { fromAccount: string; toAccount: string }[],
): View {
  const counterparts = new Set(movements
    .filter((m) => bankOf(m.fromAccount) === bank || bankOf(m.toAccount) === bank)
    .flatMap((m) => [m.fromAccount, m.toAccount]));
  const hidden = new Map<string, string>();
  const seen = new Map<BankId, number>();
  for (const id of movements.flatMap((m) => [m.fromAccount, m.toAccount])) {
    const holder = bankOf(id);
    if (!holder || holder === bank || counterparts.has(id) || hidden.has(id)) continue;
    const number = (seen.get(holder) ?? 0) + 1;
    seen.set(holder, number);
    hidden.set(id, `an account at ${BANK_NAMES[holder]}${number > 1 ? ` (no. ${number})` : ""}`);
  }
  return { bank, isCustomerBank: !bank || roles.some((r) => r.bank === bank && r.role === "CUSTOMER"), names, counterparts, hidden };
}

/** Null is our own admin, who sees everything. */
export const mayReadStep = (view: View, step: { bank: string | null }) => !view.bank || !step.bank || step.bank === view.bank;

export function redact(view: View, text: string): string {
  if (!view.bank) return text;
  let clean = text.replace(ACCOUNT_ID, (id) => {
    const holder = bankOf(id);
    return holder === view.bank || view.counterparts.has(id) || !holder ? id : view.hidden.get(id) ?? `an account at ${BANK_NAMES[holder]}`;
  });
  if (!view.isCustomerBank) for (const name of view.names) clean = clean.replaceAll(name, "the customer");
  return clean;
}

export function redactDeep<T>(view: View, value: T): T {
  if (!view.bank) return value;
  if (typeof value === "string") return redact(view, value) as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(view, item)) as T;
  if (value instanceof Date || value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(view, key), redactDeep(view, item)])) as T;
}
