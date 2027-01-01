import assert from "node:assert/strict";
import { test } from "node:test";
import type { CityEvent } from "../city/types.ts";
import { belongs } from "./runs.ts";

const base = { run_id: "R-1", at: "2027-01-01T23:10:00+06:00" };
const joined = (token: string) => ({ ...base, n: 1, kind: "BANK_JOINED", bank: "BCB", name: "BCB", token }) as CityEvent;
const message = { ...base, n: 5, kind: "MESSAGE", id: "MSG-1", text: "help" } as unknown as CityEvent;

test("an event that comes after the end still belongs to its run", () => {
  assert.equal(belongs(message, { ended: true, last: 6 }), true);
  assert.equal(belongs(message, { ended: true, held: message, last: 6 }), true, "a repeat");
});

test("a run number that comes back is a new run", () => {
  assert.equal(belongs(joined("new"), { ended: true, held: joined("old"), last: 6 }), false);
  assert.equal(belongs(joined("new"), { ended: false, held: joined("old"), last: 6 }), false, "the old one was cut off");
  assert.equal(belongs(joined("new"), { ended: true, last: 6 }), false, "we never saw the old one begin");
});

test("a running run takes its events in any order", () => {
  assert.equal(belongs(message, { ended: false, last: 2 }), true);
});

test("a number sent again with other words stays in its run", () => {
  const changed = { ...message, text: "something else" } as CityEvent;
  assert.equal(belongs(changed, { ended: false, held: message, last: 6 }), true);
});

test("a run we only saw end takes its first events when it asks for them", () => {
  assert.equal(belongs(joined("first"), { ended: true, last: 11, asked: true }), true);
  assert.equal(belongs(joined("new"), { ended: true, held: joined("old"), last: 11, asked: true }), false);
});
