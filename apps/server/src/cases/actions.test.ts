import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, type ListedRequest, notYetKnown } from "./actions.ts";
import type { CaseContext } from "./context.ts";

const run = { startsAt: new Date("2027-01-01T23:00:00+06:00"), realStart: new Date(0), secondsPerMinute: 2 };
/** A request sent `minute` city minutes after 23:00. */
const sent = (minute: number, status: string, result: object | null = null) => ({
  type: "REQUEST_FREEZE", status, result, createdAt: new Date(minute * 2000), request: { account_id: "DW-1", amount: 50_000, basis: "DW-C11" },
});
const listed = (minute: number, status: string, freeze_id?: string): ListedRequest =>
  ({ account_id: "DW-1", amount: 50_000, basis: "DW-C11", sent_at: `2027-01-01T23:${String(minute).padStart(2, "0")}:10+06:00`, status, freeze_id });
const left = (actions: object[], requests: ListedRequest[]) => notYetKnown({ run, actions } as unknown as CaseContext, requests).map((r) => r.status);

test("an older refusal for the same sum is not taken for the answer we never got", () => {
  const actions = [sent(5, "DONE", { status: "REJECTED", reason: "WRONG_CHANNEL" }), sent(12, "UNKNOWN")];
  assert.deepEqual(left(actions, [listed(5, "REJECTED"), listed(12, "ACCEPTED", "FZ-2")]), ["ACCEPTED"]);
  assert.deepEqual(left(actions, [listed(5, "REJECTED")]), [], "the second one never arrived");
});

test("of two equal requests sent together, the one we wait for is not counted as the lost one", () => {
  const actions = [sent(5, "SENT"), sent(5, "UNKNOWN")];
  assert.deepEqual(left(actions, [listed(5, "PENDING")]), []);
  assert.equal(left(actions, [listed(5, "PENDING"), listed(5, "PENDING")]).length, 1);
});

test("what a relative answered doesn't stop us asking the victim", () => {
  const relative = { id: "MSG-1", reading: { aboutOwnAccount: false } };
  const question = { type: "ASK_CALLER", request: { info: "POLICE_REPORT", message_id: "MSG-1" } };
  const ctx = (...messages: object[]) => ({ messages, actions: [question] }) as unknown as CaseContext;
  assert.ok(asked(ctx(relative), "POLICE_REPORT"));
  assert.equal(asked(ctx(relative, { id: "MSG-2", reading: { aboutOwnAccount: true } }), "POLICE_REPORT"), undefined);
});
