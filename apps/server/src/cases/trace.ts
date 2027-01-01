import { type City, CityError } from "../city/client.ts";
import type { Account, AccountTransfer, Transfer } from "../city/types.ts";
import type { Policy } from "../rules/policy.ts";
import { type Assessment, assess, LARGE_PAYMENT, TONIGHT_MINUTES } from "./assess.ts";
import { minutesBetween } from "../engine/clock.ts";

export type Movement = {
  ref: string; at: string; amount: number; stolen: number;
  fromAccount: string; fromBank: string; toAccount: string; toBank: string;
};

export type TrailNode = {
  account: Account;
  transfers: AccountTransfer[];
  assessment: Assessment;
  arrivals: Movement[];
  /** Stolen money that arrived here and has not moved on. */
  stolenHere: number;
};

export type Trail = { nodes: TrailNode[]; movements: Movement[]; cashedOut: number; total: number };

const MAX_ACCOUNTS = 25;
/** Everyday spending is too small to be the crew moving the money on. */
const isEverydaySpending = (amount: number, stolenHere: number) => amount < 1000 && amount < stolenHere * 0.1;

/**
 * Follows stolen money from account to account, in the order things happened.
 *
 * When an account sends money on, we assume the stolen part leaves first. That is the cautious reading:
 * it never claims more stolen money is left in an account than can be proved. We don't follow money past an
 * account that looks innocent, because what a shop pays its supplier is the shop's own money (City Notice 3).
 */
export async function followMoney(input: {
  roots: Transfer[]; city: City; now: Date;
  policyOf: (bank: string) => Promise<Policy>;
  /** An officer's or the LLM's view can move an account's verdict. */
  adjust?: (assessment: Assessment, account: Account) => Assessment;
  /** How much of an account a freeze of ours held at some moment. What leaves after that is other money. */
  lockedAt?: (accountId: string, at: Date) => number;
  /** How much of a transfer is other victims' money, followed in an earlier case. */
  claimedEarlier?: (ref: string) => number;
}): Promise<Trail> {
  const { roots, city, now } = input;
  const victims = new Set(roots.map((t) => t.from_account));
  const nodes = new Map<string, TrailNode>();
  const movements: Movement[] = [];
  const phones = new Map<string, string>();
  let cashedOut = 0;

  const pending: Movement[] = roots.map((t) => ({
    ref: t.ref, at: t.at, amount: t.amount, stolen: t.amount,
    fromAccount: t.from_account, fromBank: t.from_bank, toAccount: t.to_account, toBank: t.to_bank,
  }));

  while (pending.length) {
    pending.sort((a, b) => a.at.localeCompare(b.at));
    const move = pending.shift()!;
    const source = nodes.get(move.fromAccount);
    if (source) {
      const locked = input.lockedAt?.(move.fromAccount, new Date(move.at)) ?? 0;
      move.stolen = Math.min(move.amount - (input.claimedEarlier?.(move.ref) ?? 0), source.stolenHere - locked);
      if (move.stolen <= 0 || isEverydaySpending(move.amount, source.stolenHere)) continue;
      source.stolenHere -= move.stolen;
    }
    movements.push(move);
    // Money that went back to the victim is no longer stolen, and the victim's account is not a suspect.
    if (victims.has(move.toAccount)) continue;
    if (move.toAccount === "CASH") {
      cashedOut += move.stolen;
      continue;
    }

    const known = nodes.get(move.toAccount);
    if (known) {
      known.arrivals.push(move);
      known.stolenHere += move.stolen;
      continue;
    }
    if (nodes.size >= MAX_ACCOUNTS) continue;

    const [account, listed] = await Promise.all([city.account(move.toAccount), city.accountTransfers(move.toAccount)]);
    const transfers = await Promise.all(listed.map((t) => withSender(city, t, now)));
    if (account.phone) phones.set(account.account_id, account.phone);
    const policy = await input.policyOf(account.bank);
    const assessment = assess({
      account, transfers, now, trailPhones: phones,
      arrival: { at: move.at, amount: move.amount, stolen: move.stolen, from: move.fromAccount },
      usual: policy.usualActivity.find((u) => u.accountType.toUpperCase() === account.type),
    });
    const node: TrailNode = {
      account, transfers, arrivals: [move], stolenHere: move.stolen,
      assessment: input.adjust?.(assessment, account) ?? assessment,
    };
    nodes.set(account.account_id, node);
    if (node.assessment.verdict === "INNOCENT") continue;
    for (const t of transfers) {
      if (t.dir !== "OUT" || t.at < move.at) continue;
      const toAccount = t.other ?? (t.other_bank === "CASH" ? "CASH" : null);
      // A bank that isn't connected shows that money left, but not to whom. The trail ends there.
      pending.push({
        ref: t.ref, at: t.at, amount: t.amount, stolen: 0, fromAccount: account.account_id, fromBank: account.bank,
        toAccount: toAccount ?? HIDDEN, toBank: t.other_bank,
      });
    }
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i]!.toAccount !== HIDDEN) continue;
      pending.splice(i, 1, await revealed(city, pending[i]!));
    }
  }

  return { nodes: [...nodes.values()], movements, cashedOut, total: roots.reduce((sum, t) => sum + t.amount, 0) };
}

const HIDDEN = "HIDDEN";

/** The accounts that money from these transfers reached. */
export function reachedFrom(trail: Pick<Trail, "movements">, refs: string[]) {
  const reached = new Set<string>();
  for (const m of trail.movements) if (refs.includes(m.ref) || reached.has(m.fromAccount)) reached.add(m.toAccount);
  return reached;
}

/** The transfer's own record names both sides, even when the account's list hides them. */
async function bothSides(city: City, ref: string): Promise<Transfer | null> {
  try {
    return await city.transfer(ref);
  } catch (error) {
    // A bank that is down is no dead end: the pass fails and runs again.
    if (!(error instanceof CityError && (error.status === 403 || error.status === 404))) throw error;
    return null;
  }
}

async function revealed(city: City, move: Movement): Promise<Movement> {
  const transfer = await bothSides(city, move.ref);
  return transfer ? { ...move, toAccount: transfer.to_account, toBank: transfer.to_bank } : { ...move, toAccount: "CASH", toBank: "UNKNOWN" };
}

/** Names who paid, where a bank that isn't connected hides it and it matters: large payments of tonight. */
async function withSender(city: City, t: AccountTransfer, now: Date): Promise<AccountTransfer> {
  if (t.dir !== "IN" || t.other || t.other_bank === "CASH" || t.amount < LARGE_PAYMENT || minutesBetween(t.at, now) > TONIGHT_MINUTES) return t;
  const transfer = await bothSides(city, t.ref);
  return transfer ? { ...t, other: transfer.from_account } : t;
}
