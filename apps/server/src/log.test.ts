import assert from "node:assert/strict";
import { test } from "node:test";
import { scrub, scrubData } from "./log.ts";

test("phone numbers are removed, however they are written", () => {
  for (const phone of ["01712345678", "+8801712345678", "+88 01712-345678", "017-1234-5678", "+880 1712-345678", "01712 345 678", "01XXX-220871", "০১৭১২৩৪৫৬৭৮"]) {
    assert.equal(scrub(`call ${phone}, please`), "call [phone], please", phone);
  }
});

test("times, sums, ids and decimals stay as they are", () => {
  const data = { at: "2027-01-01T23:30:05+06:00", sum: 130000, cost: 0.01234567891, ref: "TX-7043816", id: "8f014567-8901-4234-8234-01abcdef0123" };
  assert.deepEqual(scrubData(data), data);
});
