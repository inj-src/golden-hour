import assert from "node:assert/strict";
import { test } from "node:test";
import { masker } from "./mask.ts";

test("names, phones and codes are hidden, and names come back", () => {
  const { hide, show } = masker({ callers: ["Salma Akter"] });
  const sent = hide("ami salma, Salma Akter. amar number 01712-345678, pin 4821 bole diyechi. OTP: 559210");
  assert.doesNotMatch(sent, /salma|akter|345678|4821|559210/i);
  assert.deepEqual(show({ to: ["Dear [NAME_2]"], n: 3, none: null }), { to: ["Dear Salma Akter"], n: 3, none: null });
});

test("what the case needs stays", () => {
  const { hide } = masker({ callers: ["Md Ali"], others: ["Agent Point"] });
  const text = "pin diyechi 85000 taka gese, pin 50000 taka, TX-7043816, BC-1029, 23:10, Alibaba, md, an agent";
  assert.equal(hide(text), text);
});

test("an unknown placeholder is left as it is", () => {
  assert.equal(masker({ callers: [] }).show("[NAME_9]"), "[NAME_9]");
});

test("phones and codes are hidden however they are written", () => {
  const sent = masker({ callers: [] }).hide("Phone (01712) 345678 or 01712.345678, +88 (01712) 345-678. কোড ৫৫৯২১০, pin 4821, ok");
  assert.doesNotMatch(sent, /345|678|৫৫৯|4821/);
  const kept = "01-12-2026 500 Tk, 01.11.2026 850 Tk, pin 50,000, BC-1029, TX-7043816";
  assert.equal(masker({ callers: [] }).hide(kept), kept);
});
