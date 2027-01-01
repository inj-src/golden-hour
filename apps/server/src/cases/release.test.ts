import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountTransfer } from "../city/types.ts";
import { frozenPayment } from "./release.ts";

const into = (ref: string, day: string, amount: number, other: string): AccountTransfer =>
  ({ ref, at: `2027-01-${day}T20:00:00+06:00`, dir: "IN", amount, other, other_bank: "NEON" });
const salary = into("TX-1", "01", 40_000, "BC-1111");
const stolen = into("TX-2", "02", 35_000, "NB-2222");

test("the customer can't point at their salary to get other money back", () => {
  assert.equal(frozenPayment([salary, stolen], 35_000, new Set(["TX-1"]), []).payment?.ref, "TX-2");
});

test("a freeze of ours is about the payment it was based on", () => {
  assert.equal(frozenPayment([salary, stolen], 40_000, new Set(["TX-1"]), ["TX-2"]).payment?.ref, "TX-2");
});

test("the same amount from two senders is unclear only when the customer names the older one", () => {
  const same = into("TX-3", "01", 35_000, "BC-1111");
  assert.equal(frozenPayment([same, stolen], 35_000, new Set(["TX-3"]), []).unclear, true);
  assert.equal(frozenPayment([same, stolen], 35_000, new Set(["TX-2"]), []).unclear, false);
});

test("the same salary every month is the latest one", () => {
  const before = into("TX-0", "01", 35_000, "NB-2222");
  assert.deepEqual(frozenPayment([before, stolen], 35_000, new Set(["TX-0"]), []), { payment: stolen, unclear: false });
});

test("part of a larger payment is unclear when somebody else paid that much too", () => {
  assert.deepEqual(frozenPayment([salary, stolen], 30_000, new Set(["TX-1"]), []), { payment: salary, unclear: true });
  assert.deepEqual(frozenPayment([salary], 30_000, new Set(["TX-1"]), []), { payment: salary, unclear: false });
});
