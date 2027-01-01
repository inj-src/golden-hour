import assert from "node:assert/strict";
import { test } from "node:test";
import type { Account, AccountTransfer } from "../city/types.ts";
import { type AccountFacts, assess } from "./assess.ts";

const now = new Date("2027-01-01T01:00:00+06:00");
const arrival = { at: "2027-01-01T00:10:00+06:00", amount: 40_000, stolen: 40_000, from: "BC-1000" };

const account = (over: Partial<Account>): Account => ({
  account_id: "DW-2000", bank: "DOEL", type: "PERSONAL", monthly: [], ...over,
} as Account);
const transfer = (over: Partial<AccountTransfer>): AccountTransfer => ({
  ref: "TX-1", at: arrival.at, dir: "IN", amount: arrival.amount, other: arrival.from, other_bank: "BCB", dealt_before: false, ...over,
} as AccountTransfer);
const months = (money: number) => ["2026-12", "2026-11", "2026-10"].map((month) => ({ month, in: money, out: money * 0.9, count: 20 }));
const facts = (over: Partial<AccountFacts>): AccountFacts => ({
  account: account({}), transfers: [transfer({})], arrival, now, trailPhones: new Map(), ...over,
});

test("a sleeping account that passes a stranger's money on at once is involved", () => {
  const passedOn = transfer({ ref: "TX-2", dir: "OUT", at: "2027-01-01T00:14:00+06:00", amount: 39_000, other: "NB-3000", other_bank: "NEON" });
  const result = assess(facts({ transfers: [transfer({}), passedOn] }));
  assert.equal(result.verdict, "INVOLVED");
  assert.ok(result.signals.some((s) => s.code === "passedOn"));
});

test("a shop whose usual takings cover the payment is innocent, even when it pays its supplier afterwards", () => {
  const supplier = transfer({ ref: "TX-3", dir: "OUT", at: "2027-01-01T00:30:00+06:00", amount: 60_000, other: "OH-4000", other_bank: "OHB", dealt_before: true });
  const result = assess(facts({ account: account({ type: "BUSINESS", monthly: months(900_000) as Account["monthly"] }), transfers: [transfer({}), supplier] }));
  assert.equal(result.verdict, "INNOCENT");
});

test("one sign alone never proves that an account is involved", () => {
  const result = assess(facts({
    account: account({ monthly: months(200_000) as Account["monthly"] }),
    transfers: [transfer({ amount: 3000 })], arrival: { ...arrival, amount: 3000, stolen: 3000 },
  }));
  assert.notEqual(result.verdict, "INVOLVED");
});

test("an agent with money moving both ways every month is left alone", () => {
  const result = assess(facts({ account: account({ type: "AGENT", monthly: months(300_000) as Account["monthly"] }) }));
  assert.equal(result.verdict, "INNOCENT");
});

test("one buyer who pays in two parts is not several strangers", () => {
  const part = (ref: string, other: string) => transfer({ ref, amount: 20_000, other });
  const codes = (...transfers: AccountTransfer[]) => assess(facts({ transfers })).signals.map((s) => s.code);
  assert.equal(codes(part("TX-1", "BC-1"), part("TX-2", "BC-1")).includes("severalStrangers"), false);
  assert.equal(codes(part("TX-1", "BC-1"), part("TX-2", "BC-2")).includes("severalStrangers"), true);
  const unnamed = { ...part("TX-2", ""), other: undefined, dealt_before: false };
  assert.equal(codes(part("TX-1", "BC-1"), unnamed).includes("severalStrangers"), false, "the unnamed payer may be the same one");
});
