import assert from "node:assert/strict";
import { test } from "node:test";
import { claimsBefore } from "./judgement.ts";

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 17, minute));
const claimant = (id: string, opened: number, asked: number | null = null, closed = false, covered: number | null = null) => ({
  id, openedAt: at(opened), askedAt: asked === null ? null : at(asked), coveredAt: covered === null ? null : at(covered), closed,
});

test("money two cases share goes to the one whose freeze may already hold it", () => {
  const early = claimant("a", 0), late = claimant("b", 5);
  assert.equal(claimsBefore(early, late), true, "nobody asked yet: the first to open");
  assert.equal(claimsBefore(claimant("b", 5, 6), early), true, "the later case asked while the earlier one waited for its caller");
  assert.equal(claimsBefore(claimant("a", 0, 9), claimant("b", 5, 6)), false, "asking later doesn't take it back");
  assert.equal(claimsBefore(claimant("a", 0, 3), claimant("b", 5, 6, false, 6)), false, "a freeze asked for elsewhere gives no claim on this transfer");
  assert.equal(claimsBefore(claimant("b", 5, null, true), claimant("a", 0, 9)), true, "a closed case keeps what it has");
});

test("of two cases exactly one comes first", () => {
  const cases = [claimant("a", 0), claimant("b", 0), claimant("c", 1, 4), claimant("d", 0, 4), claimant("e", 2, 5, false, 5)];
  for (const x of cases) for (const y of cases) if (x !== y) assert.notEqual(claimsBefore(x, y), claimsBefore(y, x));
});
