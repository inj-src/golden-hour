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
    ["amar 8,000 taka atke ache", "RELEASE_REQUEST"],
    ["আমার টাকা ফ্রিজ করা হয়েছে", "RELEASE_REQUEST"],
    ["আপনাদের অফিস কোথায়, কখন খোলা?", "GENERAL_QUESTION"],
    ["আগামীকাল বৈঠক কখন?", "GENERAL_QUESTION"],
    ["When can I apply for a loan?", "GENERAL_QUESTION"],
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
  assert.equal(read("Someone took 35,000 tk from my account, when will I get it back?").intent, "THEFT_REPORT", "a sum outweighs a service word");
  for (const text of ["অচেনা নম্বরে ২০০০০ টাকা চলে গেছে, ওই অ্যাকাউন্ট ফ্রিজ করুন", "টাকা চলে গেছে, আটকে দিন", "20 hajar taka chole gese, taka ta atke din"]) assert.equal(read(text).intent, "THEFT_REPORT", text);
  for (const text of ["I paid a fee to release the loan. The loan never arrived", "ফিরে এসে দেখি আমার টাকা উধাও", "I paid 35,000 taka. They said it would release the loan", "Thanks. The payment is TX-1234"]) assert.equal(read(text).intent, "THEFT_REPORT", text);
  assert.equal(read("The app is stuck on the login screen. When does the branch open?").intent, "GENERAL_QUESTION");
  assert.deepEqual(read("I paid a fee for a promised 35,000 taka loan").amounts, [], "nobody lost the promised sum");
  assert.notEqual(read("When is the next mobile app release?").intent, "RELEASE_REQUEST");
  assert.equal(read("asdf").intent, "THEFT_REPORT", "we can't place it");
});

test("a sum is read in every way people write it", () => {
  for (const text of ["85,000 taka", "৮৫,০০০ টাকা", "85 hajar", "৮৫ হাজার টাকা", "0.85 lakh", "Tk 85,000", "BDT 85000", "৳85,000"]) assert.deepEqual(read(text).amounts, [85_000], text);
});

test("another number after the sum doesn't take its place", () => {
  for (const [text, sum] of [["amar 20000 taka 2 bar kete niyeche", 20_000], ["amar 50000 taka 3 din age gese", 50_000], ["১০০০০ টাকা ১০ মিনিট আগে গেছে", 10_000],
    ["5000 taka 12 tarikh e gese", 5000], ["85 hajar taka 11:30 e gese", 85_000]] as const) assert.deepEqual(read(text).amounts, [sum], text);
});

test("no sum is guessed from a phone number, an id or several sums", () => {
  assert.deepEqual(read("call 01712345678 about NB-5000 and TX-1234567").amounts, []);
  assert.deepEqual(read("pin 1234 tk 5000").amounts, []);
  assert.deepEqual(read("code 4521\ntaka gese").amounts, []);
  assert.deepEqual(read("I paid 35,000 tk last night. Is BDT 8000 missing?").amounts, []);
  assert.deepEqual(read("11:30 টাকা চুরি হয়েছে").amounts, []);
  assert.deepEqual(read("There are 10 lack of replies").amounts, []);
  assert.deepEqual(read("My balance is 0 taka, 35,000 taka was stolen").amounts, [35_000]);
  assert.deepEqual(read("bkash taka 01712345678").amounts, []);
  assert.deepEqual(read("they promised 2 lakh and I paid 7 hajar").amounts, []);
});

test("the reply can use the caller's language", () => {
  assert.equal(read("আমার টাকা").language, "BANGLA");
  assert.equal(read("amar taka gelo").language, "BANGLISH");
  assert.equal(read("my money is gone").language, "ENGLISH");
  assert.equal(read("5,000 taka left my account").language, "ENGLISH", "taka is an English word here too");
});
