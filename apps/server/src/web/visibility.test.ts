import assert from "node:assert/strict";
import { test } from "node:test";
import { mayReadStep, redact, redactDeep, viewFor } from "./visibility.ts";

const movements = [
  { fromAccount: "BC-1111", toAccount: "DW-2222" },
  { fromAccount: "DW-2222", toAccount: "NB-3333" },
];
const roles = [{ bank: "BCB", role: "CUSTOMER" }, { bank: "NEON", role: "HOLDER" }];
const victimBank = viewFor("BCB", roles, ["Asma Akter"], movements);
const holderBank = viewFor("NEON", roles, ["Asma Akter"], movements);

test("the holder's bank never learns who the victim is or which account they use", () => {
  const seen = redactDeep(holderBank, { reason: "Asma Akter (BC-1111) lost money; it reached NB-3333 from DW-2222", list: ["BC-1111"] });
  assert.equal(seen.reason, "the customer (an account at Byte City Bank) lost money; it reached NB-3333 from DW-2222");
  assert.doesNotMatch(JSON.stringify(seen), /Asma|BC-1111/);
});

test("the caller's bank sees its customer, and only its direct counterparts elsewhere", () => {
  const text = redact(victimBank, "Asma Akter sent it to DW-2222, then it went to NB-3333");
  assert.match(text, /Asma Akter sent it to DW-2222/);
  assert.doesNotMatch(text, /NB-3333/);
});

test("a bank reads its own steps and shared ones, never another bank's", () => {
  assert.deepEqual([{ bank: "NEON" }, { bank: null }, { bank: "BCB" }].map((step) => mayReadStep(holderBank, step)), [true, true, false]);
});

test("the admin sees everything", () => {
  assert.equal(redact(viewFor(null, roles, ["Asma Akter"], movements), "Asma Akter BC-1111"), "Asma Akter BC-1111");
});

test("two hidden accounts of one bank stay two accounts", () => {
  const view = viewFor("BCB", roles, [], [
    { fromAccount: "BC-1111", toAccount: "DW-2222" }, { fromAccount: "DW-2222", toAccount: "NB-3333" }, { fromAccount: "DW-2222", toAccount: "NB-4444" },
  ]);
  assert.notEqual(redact(view, "NB-3333"), redact(view, "NB-4444"));
  assert.doesNotMatch(redact(view, "NB-3333 NB-4444"), /NB-/);
});
