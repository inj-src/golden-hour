import assert from "node:assert/strict";
import { test } from "node:test";
import type { FreezeRoute, Policy } from "../rules/policy.ts";
import { asDemanded, chooseRoute, confirmation, covered, inHours, lockedAt, needsOf, stillToFreeze, useNightChannel } from "./freezing.ts";

const route = (over: Partial<FreezeRoute>): FreezeRoute => ({
  basis: "XX-M01", kind: "PERMANENT", evidence: ["TRACE"], policeReportAbove: null, approvalAbove: null, maxPerRequest: null,
  severalRequestsAllowed: true, nightChannel: null, temporary: null, ...over,
});
const policy = (...routes: FreezeRoute[]) => ({ routes } as Policy);
const nothing = { TRACE: [], ACCOUNT_CHECK: [], STATEMENT: [], APPROVAL: [], POLICE_REPORT: [] } as Record<"TRACE" | "ACCOUNT_CHECK" | "STATEMENT" | "APPROVAL" | "POLICE_REPORT", string[]>;
const traced = { ...nothing, TRACE: ["TX-1"] };

const permanent = route({ basis: "XX-M03", policeReportAbove: 25_000 });
const temporary = route({
  basis: "XX-C14", kind: "TEMPORARY", evidence: ["TRACE", "STATEMENT"],
  temporary: { minutes: 30, renewable: true, confirmEvidence: ["TRACE"], confirmPoliceReportAbove: 25_000 },
});

test("a small amount goes straight to a permanent freeze", () => {
  assert.equal(chooseRoute(policy(permanent, temporary), 25_000, { ...traced, STATEMENT: ["ST-1"] }).route.basis, "XX-M03");
});

test("a large amount starts with the temporary freeze, because a police report takes time", () => {
  const chosen = chooseRoute(policy(permanent, temporary), 50_000, { ...traced, STATEMENT: ["ST-1"] });
  assert.equal(chosen.route.basis, "XX-C14");
  assert.deepEqual(chosen.evidence, ["TX-1", "ST-1"]);
});

test("with the police report in hand, a large amount is frozen for good at once", () => {
  const chosen = chooseRoute(policy(permanent, temporary), 50_000, { ...traced, STATEMENT: ["ST-1"], POLICE_REPORT: ["F-1"] });
  assert.equal(chosen.route.basis, "XX-M03");
  assert.deepEqual(chosen.missing, []);
});

test("an approval is needed only above the limit, not at it", () => {
  const approved = route({ approvalAbove: 100_000 });
  assert.deepEqual(needsOf(approved, 100_000, traced).missing, []);
  assert.deepEqual(needsOf(approved, 100_001, traced).missing, ["APPROVAL"]);
});

test("night hours run past midnight, in Dhaka time", () => {
  const night = { from: "23:30", to: "06:00" };
  const at = (time: string) => inHours(new Date(`2027-01-01T${time}:00+06:00`), night);
  assert.deepEqual([at("23:29"), at("23:30"), at("02:00"), at("05:59"), at("06:00")], [false, true, true, true, false]);
});

test("a second freeze of the same amount is not mistaken for a renewal", () => {
  const ask = (status: string, renews: string | null = null) => ({ type: "REQUEST_FREEZE", status, renews, request: { account_id: "NB-1000", amount: 25_000 } });
  const held = { id: "FZ-1", accountId: "NB-1000", status: "ACTIVE", kind: "TEMPORARY", amount: 25_000 };
  const total = (...actions: object[]) => covered({ freezes: [held], actions } as unknown as Parameters<typeof covered>[0], "NB-1000");
  assert.equal(total(ask("DONE"), ask("SENT")), 50_000);
  assert.equal(total(ask("DONE"), ask("SENT", "FZ-1")), 25_000);
});

test("after a wrong channel we use the other one, and never go back to the one refused", () => {
  const request = (channel?: string) => ({ request: channel ? { channel } : {}, result: { status: "REJECTED", reason: "WRONG_CHANNEL" } });
  assert.equal(useNightChannel([], true), true);
  assert.equal(useNightChannel([request()], true), true, "sent just before the night desk opened");
  assert.equal(useNightChannel([request("NIGHT")], false), false, "sent just before it closed");
  assert.equal(useNightChannel([request(), request("NIGHT")], true), false, "the bank is right, not our clock");
});

test("a whole sum frozen on one account is not frozen again where part of it seemed to go", () => {
  const run = { startsAt: new Date("2027-01-01T23:00:00+06:00"), realStart: new Date(0), secondsPerMinute: 2 };
  const ctx = {
    run, freezes: [{ id: "FZ-1", accountId: "NB-1", status: "ACTIVE", amount: 50_000 }],
    // Asked at 23:10 on the city's clock.
    actions: [{ type: "REQUEST_FREEZE", status: "DONE", createdAt: new Date(20_000), result: { freeze_id: "FZ-1" }, request: { account_id: "NB-1", amount: 50_000 } }],
  } as unknown as Parameters<typeof lockedAt>[0];
  const at = (time: string) => lockedAt(ctx, "NB-1", new Date(`2027-01-01T${time}:00+06:00`));
  assert.deepEqual([at("23:09"), at("23:12")], [0, 50_000], "money that left while the bank was deciding is other money");

  const node = (id: string, stolenHere: number) => ({ account: { account_id: id }, stolenHere }) as unknown as Parameters<typeof stillToFreeze>[2][number];
  const left = (total: number, ...nodes: ReturnType<typeof node>[]) => [...stillToFreeze(ctx, { total, nodes }, nodes).values()];
  assert.deepEqual(left(50_000, node("NB-1", 10_000), node("DW-2", 40_000)), [0, 0], "the case already holds all that was stolen");
  assert.deepEqual(left(90_000, node("DW-2", 40_000), node("OH-3", 40_000)), [40_000, 0], "two accounts share what is left");
  assert.deepEqual(left(70_000, node("DW-2", 15_000), node("OH-3", 40_000)), [15_000, 5_000]);
});

test("a freeze under review is confirmed with the proof for a permanent one, never with what a temporary one needs to start", () => {
  const rules = policy(permanent, temporary);
  const have = { ...traced, STATEMENT: ["ST-1"] };
  assert.deepEqual(confirmation(rules, { basis: "XX-C09", amount: 50_000 }, have, true).missing, ["POLICE_REPORT"]);
  const small = confirmation(rules, { basis: "XX-C09", amount: 20_000 }, have, true);
  assert.deepEqual([small.basis, small.missing], ["XX-M03", []]);
});

test("money that left while a bank still decides can be frozen where it is now", () => {
  const ctx = { freezes: [], actions: [{ type: "REQUEST_FREEZE", status: "SENT", request: { account_id: "NB-1", amount: 60_000 } }] } as unknown as Parameters<typeof stillToFreeze>[0];
  const node = (id: string, stolenHere: number, balance: number) => ({ account: { account_id: id, balance }, stolenHere }) as unknown as Parameters<typeof stillToFreeze>[2][number];
  const on = (balance: number) => {
    const nodes = [node("NB-1", 0, balance), node("DW-2", 60_000, 60_000)];
    return stillToFreeze(ctx, { total: 60_000, nodes }, nodes).get("DW-2");
  };
  assert.equal(on(0), 60_000);
  assert.equal(on(60_000), 0, "the bank can still grant the first request");
});

test("when a bank wants more than its papers say, the next request brings it", () => {
  const refused = [{ request: { basis: "XX-M01", amount: 20_000 }, result: { status: "REJECTED", reason: "POLICE_REPORT_REQUIRED" } }] as unknown as Parameters<typeof asDemanded>[1];
  const missing = (amount: number) => chooseRoute(asDemanded(policy(route({})), refused, amount), amount, traced).missing;
  assert.deepEqual(missing(20_000), ["POLICE_REPORT"]);
  assert.deepEqual(missing(10_000), [], "a smaller sum was never refused");
});
