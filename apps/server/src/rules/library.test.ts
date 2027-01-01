import assert from "node:assert/strict";
import { test } from "node:test";
import { inForce, type LibraryDocument } from "./library.ts";

const doc = (docId: string, over: Partial<LibraryDocument> = {}) =>
  ({ docId, issuer: "DOEL", effective: "2026-01-01", replaces: null, withdrawn: false, ...over }) as LibraryDocument;
const ids = (documents: LibraryDocument[], date = "2027-01-01") => inForce(documents, "DOEL", date).map((d) => d.docId);

test("a newer document replaces the older one only from its own start date", () => {
  const documents = [doc("DW-1"), doc("DW-2", { effective: "2027-01-02", replaces: "DW-1" })];
  assert.deepEqual(ids(documents, "2027-01-01"), ["DW-1"]);
  assert.deepEqual(ids(documents, "2027-01-02"), ["DW-2"]);
});

test("someone who may not issue rules can't replace a bank's rule", () => {
  assert.deepEqual(ids([doc("DW-1"), doc("FC-02", { issuer: "FRAUD COUNCIL", replaces: "DW-1" })]), ["DW-1"]);
  assert.deepEqual(inForce([doc("FC-02", { issuer: "FRAUD COUNCIL" })], "FRAUD COUNCIL", "2027-01-01"), []);
});

test("a withdrawn document no longer binds, and no longer replaces anything", () => {
  assert.deepEqual(ids([doc("DW-1"), doc("DW-2", { replaces: "DW-1", withdrawn: true })]), ["DW-1"]);
});
