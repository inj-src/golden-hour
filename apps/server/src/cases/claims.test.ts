import assert from "node:assert/strict";
import { test } from "node:test";
import type { City } from "../city/client.ts";
import type { Reading } from "../llm/understand.ts";
import { policeReports, reportMatches, resolveTransfers } from "./claims.ts";

const now = new Date("2027-01-01T23:30:00+06:00");
const payment = (ref: string, time: string, amount: number) => ({
  ref, at: `2027-01-01T${time}:00+06:00`, dir: "OUT" as const, amount, other_bank: "NEON", other: `NB-${ref.slice(3)}`,
});
const find = (payments: ReturnType<typeof payment>[], reading: Partial<Reading>) => resolveTransfers({
  city: {
    accountTransfers: async () => payments,
    transfer: async (ref: string) => ({ ...payments.find((p) => p.ref === ref)!, from_account: "BC-1000", from_bank: "BCB", to_account: "NB-1", to_bank: "NEON" }),
  } as unknown as City,
  accounts: ["BC-1000"], connectedBanks: ["BCB", "NEON"], stated: [], reading: reading as Reading, now,
}).then((r) => r.transfers.map((t) => t.ref));

const burst = [payment("TX-1", "23:00", 20_000), payment("TX-2", "23:04", 20_000), payment("TX-3", "23:09", 20_000)];

test("payments made in one go are found by their number, when the sums agree or none was given", async () => {
  assert.equal((await find(burst, { numberOfPayments: 3, amounts: [] })).length, 3);
  assert.equal((await find(burst, { numberOfPayments: 3, amounts: [20_000] })).length, 3, "three payments of 20,000");
  assert.equal((await find(burst, { numberOfPayments: 3, amounts: [60_000] })).length, 3);
});

test("the right number of payments is not enough when the sums or the times disagree", async () => {
  assert.deepEqual(await find(burst, { numberOfPayments: 3, amounts: [5_000] }), []);
  assert.deepEqual(await find([payment("TX-1", "13:00", 9_000), payment("TX-2", "23:00", 4_000)], { numberOfPayments: 2, amounts: [] }), []);
});

test("a police report must name the transfer and its amount", () => {
  const transfer = (ref: string, amount: number) => ({ ref, amount }) as Parameters<typeof reportMatches>[1][number];
  const stolen = [transfer("TX-1", 35_000), transfer("TX-2", 50_000)];
  assert.equal(reportMatches({ transferRefs: ["TX-1", "TX-2"], amounts: [85_000] }, stolen), true);
  assert.equal(reportMatches({ transferRefs: ["TX-2"], amounts: [50_000] }, stolen), true);
  assert.equal(reportMatches({ transferRefs: ["TX-2"], amounts: [35_000] }, stolen), false, "the amount of another transfer");
  assert.equal(reportMatches({ transferRefs: [], amounts: [85_000] }, stolen), false, "no transfer named");
});

test("a payment from a bank that isn't connected is the caller's own word, not a mistake of theirs", async () => {
  const from = (bank: string) => resolveTransfers({
    city: { transfer: async () => ({ ref: "TX-9", at: now.toISOString(), amount: 35_000, from_account: "SK-9000", from_bank: bank, to_account: "NB-1", to_bank: "NEON" }), accountTransfers: async () => [] } as unknown as City,
    accounts: ["BC-1000"], connectedBanks: ["BCB", "NEON"], stated: ["TX-9"], reading: { amounts: [35_000], numberOfPayments: 1 } as Reading, now,
  }).then((r) => r.transfers.length);
  assert.equal(await from("SKY"), 1, "the login can't show accounts there");
  assert.equal(await from("NEON"), 0, "the login would have shown it");
});

test("two police reports about two payments both count, each for its own", () => {
  const stolen = ["TX-1", "TX-2"].map((ref, i) => ({ ref, amount: 30_000 + i })) as Parameters<typeof policeReports>[1];
  const files = stolen.map((t, i) => ({ id: `F-${i}`, name: `report-${i}.pdf` }));
  const read = stolen.map((t, i) => ({ name: `report-${i}.pdf`, kind: "POLICE_REPORT", transferRefs: [t.ref], amounts: [t.amount] }));
  const ctx = { statements: [], messages: [{ id: "M-1", customerId: "C-1", attachments: files, reading: { files: read } }] } as unknown as Parameters<typeof policeReports>[0];
  assert.deepEqual(policeReports(ctx, stolen).map((r) => [r.file.id, r.covers]), [["F-0", ["TX-1"]], ["F-1", ["TX-2"]]]);
});

test("two sums the caller names are two payments, even if one of them alone fits too", async () => {
  const two = [payment("TX-1", "23:00", 20_000), payment("TX-2", "23:04", 35_000)];
  assert.deepEqual(await find(two, { numberOfPayments: 2, amounts: [20_000, 35_000] }), ["TX-1", "TX-2"]);
  assert.deepEqual(await find(two, { numberOfPayments: 1, amounts: [35_000] }), ["TX-2"]);
});
