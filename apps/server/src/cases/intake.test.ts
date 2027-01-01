import assert from "node:assert/strict";
import { test } from "node:test";
import { sameName } from "./intake.ts";

test("a name matches whatever its order, case or extra words", () => {
  assert.ok(sameName("rahima khatun (amma)", "Rahima Khatun"));
  assert.ok(sameName("Mrs Khatun Rahima", "Rahima Khatun"));
});

test("a shared surname or a single word isn't enough", () => {
  assert.ok(!sameName("Selim Khatun", "Rahima Khatun"));
  assert.ok(!sameName("Rahima", "Rahima Khatun"));
  assert.ok(!sameName(null, "Rahima Khatun"));
});
