import assert from "node:assert/strict";
import { test } from "node:test";
import { readEvent } from "./event.ts";

const message = {
  run_id: "R-1", n: 6, at: "2027-01-01T22:56:00+06:00", kind: "MESSAGE", id: "MSG-1", bank: "BCB", text: "সাহায্য 🙏",
  transfer_ref: null, customer: { id: "C-1", name: "Salma", accounts: ["BC-1"] }, attachments: [], later: "kept",
};
const fault = (change: object) => { const read = readEvent({ ...message, ...change }); return "fault" in read ? read.fault : null; };

test("a good event passes unchanged, with fields we don't know", () => {
  assert.deepEqual(readEvent(message), { event: message });
  const unknown = { run_id: "R-1", n: 7, at: message.at, kind: "SOMETHING_NEW" };
  assert.deepEqual(readEvent(unknown), { event: unknown });
});

test("empty lists may be left out", () => {
  const read = readEvent({ ...message, attachments: null, customer: { id: "C-1", name: "Salma" } });
  assert.ok("event" in read && read.event.kind === "MESSAGE");
  assert.deepEqual([read.event.attachments, read.event.customer.accounts], [[], []]);
});

test("an event we could never handle is refused, and the fault is named", () => {
  assert.equal(readEvent(null) && "fault" in readEvent(null), true);
  assert.equal(fault({ customer: undefined }), "customer");
  assert.equal(fault({ customer: 7 }), "customer");
  assert.equal(fault({ customer: { ...message.customer, accounts: "BC-1" } }), "customer.accounts");
  assert.equal(fault({ bank: undefined }), "bank");
  for (const n of [-1, 1.5, 2 ** 31]) assert.equal(fault({ n }), "n");
  for (const at of [undefined, "yesterday"]) assert.equal(fault({ at }), "at");
});
