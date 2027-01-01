/**
 * Reads the city's whole library once and compiles each bank's freeze rules. The results are committed,
 * so the deployed server starts with them and spends nothing on reading documents again.
 * Run with: pnpm --filter @golden/server prepare-library
 */
import { mkdir, writeFile } from "node:fs/promises";
import { BANK_IDS, type BankId } from "@golden/shared";
import { library } from "../src/city/client.ts";
import { textOfPdf } from "../src/rules/extract.ts";
import { compilePolicy, type LibraryDocument } from "../src/rules/library.ts";
import type { Policy } from "../src/rules/policy.ts";

const DATA = new URL("../data/", import.meta.url);
const NIGHT = "2027-01-01";

await mkdir(DATA, { recursive: true });
const documents: LibraryDocument[] = [];
for (const d of await library.documents()) {
  documents.push({
    docId: d.id, issuer: d.issuer, title: d.title, issued: d.issued, effective: d.effective, replaces: d.replaces,
    body: d.body ?? (await textOfPdf(d.attachment!.name, await library.file(d.attachment!.url))),
    isPdf: d.body === null, withdrawn: false,
  });
}
await writeFile(new URL("library.json", DATA), JSON.stringify(documents, null, 1) + "\n");

const policies = await Promise.all(
  BANK_IDS.map(async (bank): Promise<[BankId, Policy]> => [bank, await compilePolicy(bank, documents, NIGHT)]),
);
await writeFile(new URL("policies.json", DATA), JSON.stringify(Object.fromEntries(policies), null, 2) + "\n");
console.log(`${documents.length} documents read, rules compiled for ${policies.length} banks`);
process.exit(0);
