import assert from "node:assert/strict";
import { test } from "node:test";
import type { City } from "../city/client.ts";
import type { Account, AccountTransfer, Transfer } from "../city/types.ts";
import type { Policy } from "../rules/policy.ts";
import type { Assessment } from "./assess.ts";
import { followMoney, type Movement, reachedFrom } from "./trace.ts";

const at = (time: string) => `2027-01-01T${time}:00+06:00`;
const stolen = { ref: "TX-1", at: at("23:00"), amount: 50_000, from_account: "BC-1", from_bank: "BCB", to_account: "NB-1", to_bank: "NEON" } as Transfer;
const cashOut = { ref: "TX-2", at: at("23:30"), amount: 8_000, dir: "OUT", other_bank: "CASH" } as AccountTransfer;
const city = {
  account: async () => ({ account_id: "NB-1", bank: "NEON", type: "SALARY", monthly: [] }) as unknown as Account,
  accountTransfers: async () => [{ ref: "TX-1", at: stolen.at, amount: 50_000, dir: "IN", other: "BC-1", other_bank: "BCB" } as AccountTransfer, cashOut],
} as unknown as City;
const follow = (lockedFrom: string | null) => followMoney({
  roots: [stolen], city, now: new Date(at("23:40")), policyOf: async () => ({ usualActivity: [] }) as unknown as Policy,
  adjust: (a): Assessment => ({ ...a, verdict: "INVOLVED" }),
  lockedAt: (_, when) => (lockedFrom && when >= new Date(at(lockedFrom)) ? 50_000 : 0),
});

test("cash taken before the freeze is stolen money", async () => {
  const trail = await follow("23:35");
  assert.equal(trail.cashedOut, 8_000);
  assert.equal(trail.nodes[0]!.stolenHere, 42_000);
});

test("cash taken after the freeze is other money, so nothing is counted twice", async () => {
  const trail = await follow("23:20");
  assert.equal(trail.cashedOut, 0);
  assert.equal(trail.nodes[0]!.stolenHere, 50_000);
});

test("what an earlier case follows onward is not ours too: our money is what stayed", async () => {
  const trail = await followMoney({
    roots: [stolen], city, now: new Date(at("23:40")), policyOf: async () => ({ usualActivity: [] }) as unknown as Policy,
    adjust: (a): Assessment => ({ ...a, verdict: "INVOLVED" }), claimedEarlier: (ref) => (ref === "TX-2" ? 5_000 : 0),
  });
  assert.equal(trail.cashedOut, 3_000);
  assert.equal(trail.nodes[0]!.stolenHere, 47_000);
});

test("proof for one stolen payment reaches only the accounts its money went to", () => {
  const move = (ref: string, fromAccount: string, toAccount: string) => ({ ref, fromAccount, toAccount }) as Movement;
  const movements = [move("TX-1", "BC-1", "NB-1"), move("TX-2", "BC-1", "DW-1"), move("TX-3", "NB-1", "OH-1"), move("TX-4", "DW-1", "SK-1")];
  assert.deepEqual([...reachedFrom({ movements }, ["TX-1"])], ["NB-1", "OH-1"]);
});
