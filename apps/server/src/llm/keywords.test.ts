import assert from "node:assert/strict";
import { test } from "node:test";
import { readByKeywords } from "./keywords.ts";

const read = (text: string, over: { attachments?: unknown[]; transferRef?: string } = {}) =>
  readByKeywords({ text, attachments: over.attachments ?? [], transferRef: over.transferRef ?? null });

test("messages are sorted by their words in three languages", () => {
  for (const [text, intent] of [
    ["Someone stole 5,000 taka from me", "THEFT_REPORT"],
    ["আমার টাকা চুরি হয়েছে", "THEFT_REPORT"],
    ["amar 9 hajar taka kete niyeche", "THEFT_REPORT"],
    ["My salary is frozen, please release it", "RELEASE_REQUEST"],
    ["আমার বেতন আটকে আছে", "RELEASE_REQUEST"],
    ["What is my balance?", "ACCOUNT_QUESTION"],
    ["Shukrobar branch khola?", "GENERAL_QUESTION"],
    ["Thank you so much", "NOT_A_REQUEST"],
  ] as const) assert.equal(read(text).intent, intent, text);
});

test("a possible theft is never taken for something harmless", () => {
  assert.equal(read("Thanks for the help. My money was stolen again").intent, "THEFT_REPORT");
  assert.equal(read("When will you help, my money is gone").intent, "THEFT_REPORT");
  assert.equal(read("My account was hacked and is now frozen").intent, "THEFT_REPORT");
  assert.equal(read("please see this, thanks", { attachments: [{}] }).intent, "THEFT_REPORT", "a file is proof of something");
  assert.equal(read("please see this, thanks", { transferRef: "TX-1" }).intent, "THEFT_REPORT");
  assert.equal(read("asdf").intent, "THEFT_REPORT", "we can't place it");
});

test("a sum is read in every way people write it", () => {
  for (const text of ["85,000 taka", "৮৫,০০০ টাকা", "85 hajar", "৮৫ হাজার টাকা", "0.85 lakh"]) assert.deepEqual(read(text).amounts, [85_000], text);
});

test("no sum is guessed from a phone number, an id or several sums", () => {
  assert.deepEqual(read("call 01712345678 about NB-5000 and TX-1234567").amounts, []);
  assert.deepEqual(read("they promised 2 lakh and I paid 7 hajar").amounts, []);
});

test("the reply can use the caller's language", () => {
  assert.equal(read("আমার টাকা").language, "BANGLA");
  assert.equal(read("amar taka gelo").language, "BANGLISH");
  assert.equal(read("my money is gone").language, "ENGLISH");
  assert.equal(read("5,000 taka left my account").language, "ENGLISH", "taka is an English word here too");
});
