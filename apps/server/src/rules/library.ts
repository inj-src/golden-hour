import { readFile } from "node:fs/promises";
import { BANK_IDS, BANK_NAMES, type BankId } from "@golden/shared";
import { and, eq, isNull, or } from "@golden/db";
import { db, tables } from "../db.ts";
import { askLlm } from "../llm/gateway.ts";
import { type EvidenceKind, type FreezeRoute, type Policy, policySchema } from "./policy.ts";

export type LibraryDocument = Omit<typeof tables.documents.$inferSelect, "id" | "runId"> & { runId?: string | null };

/** City Notice 1: only the five banks and the City Banking Office can issue a rule. */
const ISSUERS = new Set<string>([...BANK_IDS, "CITY"]);

const DATA = new URL("../../data/", import.meta.url);
const readData = async <T>(name: string) => JSON.parse(await readFile(new URL(name, DATA), "utf8")) as T;

/** Loads the library that `pnpm prepare-library` read and compiled. It is the same on both servers. */
export async function loadLibrary() {
  const documents = await readData<LibraryDocument[]>("library.json");
  await db.insert(tables.documents).values(documents).onConflictDoNothing();
  const policies = await readData<Record<BankId, Policy>>("policies.json");
  for (const [bank, policy] of Object.entries(policies)) {
    await db.insert(tables.policies).values({ bank, policy })
      .onConflictDoUpdate({ target: [tables.policies.bank, tables.policies.runId], set: { policy } });
  }
  await db.insert(tables.banks).values(BANK_IDS.map((id) => ({ id, name: BANK_NAMES[id] }))).onConflictDoNothing();
}

/**
 * The documents that bind a bank on a date: issued by someone who may issue rules, already in effect,
 * and not replaced by a later one that is itself in effect.
 */
export function inForce(documents: LibraryDocument[], issuer: string, date: string): LibraryDocument[] {
  const active = documents.filter(
    (d) => ISSUERS.has(d.issuer) && d.issuer === issuer && d.effective <= date && !d.withdrawn,
  );
  const replaced = new Set(active.map((d) => d.replaces).filter((id) => id !== null));
  return active.filter((d) => !replaced.has(d.docId));
}

/** Announced by a bank, but not in effect yet, such as a branch that will move next week. */
export const announced = (documents: LibraryDocument[], issuer: string, date: string) =>
  documents.filter((d) => ISSUERS.has(d.issuer) && d.issuer === issuer && d.issued <= date && d.effective > date && !d.withdrawn);

const ABOUT_FREEZES = /freez|ফ্রিজ|জালিয়াতি/i;
/** Papers that only say "freezes are decided elsewhere" add noise and cost, so a rule must also name its proof. */
const NAMES_PROOF = /trace|account check|statement|বক্তব্য|police report|NIGHT/i;

const COMPILE = `You turn a bank's own documents into data that a program follows when it asks that bank to freeze or release stolen money.
Use only what the documents say. They may be in English or Bangla.
Where two documents disagree, the one with the later effective date wins, and a circular wins over a manual. Parts that were not replaced still apply.
Each route is one way to get a freeze. A bank may have several, for example a permanent one and a temporary one that needs less proof. Cite the basis exactly as the documents tell you to.
"The caller's statement" or "the customer's statement" is STATEMENT. A GD copy is POLICE_REPORT. An approval from a manager is APPROVAL.
If a document says to send separate requests for larger amounts, severalRequestsAllowed is true. If a second request is refused, it is false. If nothing is said, it is true.
evidence and confirmEvidence hold only what is needed whatever the amount. Proof needed above an amount goes in the "above" fields.
Describe a temporary route's confirmation in "temporary".
Release conditions say who must do what, for example "The customer must say where the money came from". A limit that applies only to some evidence is not a maxPerRequest.`;

export async function compilePolicy(
  bank: BankId, documents: LibraryDocument[], date: string, context: { runId?: string } = {},
  /** Documents the bank itself named as its new freeze rules, whatever words they use. */
  named: string[] = [],
): Promise<Policy> {
  const relevant = inForce(documents, bank, date).filter((d) => isInternal(d) || named.includes(d.docId));
  const input = relevant
    .map((d) => `=== ${d.docId}: ${d.title} (effective ${d.effective}) ===\n${d.body}`)
    .join("\n\n");
  const policy = await askLlm({
    purpose: "compile bank rules", instructions: COMPILE, schema: policySchema, effort: "medium",
    input: `Bank: ${BANK_NAMES[bank]} (${bank})\n\n${input}`, timeoutMs: 60_000, ...context,
  });
  const ids = new Set(relevant.map((d) => d.docId));
  const unknown = policy.routes.filter((route) => !ids.has(route.basis)).map((route) => route.basis);
  if (unknown.length || !policy.routes.length) {
    throw new Error(`Compiled rules for ${bank} cite documents that are not in force: ${unknown.join(", ") || "none at all"}`);
  }
  return { ...policy, routes: policy.routes.map(withoutRepeats) };
}

/** A proof that is needed only above an amount must not also be listed as always needed. */
function withoutRepeats(route: FreezeRoute): FreezeRoute {
  const only = (kinds: EvidenceKind[], policeAbove: number | null, approvalAbove: number | null = null) =>
    kinds.filter((kind) => !(kind === "POLICE_REPORT" && policeAbove) && !(kind === "APPROVAL" && approvalAbove));
  return {
    ...route, evidence: only(route.evidence, route.policeReportAbove, route.approvalAbove),
    temporary: route.temporary && {
      ...route.temporary, confirmEvidence: only(route.temporary.confirmEvidence, route.temporary.confirmPoliceReportAbove),
    },
  };
}

/** The papers that staff use to catch thieves. Customers never get answers from these. */
export const isInternal = (d: LibraryDocument) => ABOUT_FREEZES.test(d.body) && NAMES_PROOF.test(d.body);

/** The library as it stands in one run: the shared documents, plus that run's own changes. */
export async function documentsFor(runId: string): Promise<LibraryDocument[]> {
  const rows = await db.select().from(tables.documents)
    .where(or(isNull(tables.documents.runId), eq(tables.documents.runId, runId)));
  const own = new Map(rows.filter((d) => d.runId).map((d) => [d.docId, d]));
  return [...rows.filter((d) => !d.runId && !own.has(d.docId)), ...own.values()];
}

export async function policyFor(runId: string, bank: BankId): Promise<Policy> {
  const rows = await db.select().from(tables.policies)
    .where(and(eq(tables.policies.bank, bank), or(isNull(tables.policies.runId), eq(tables.policies.runId, runId))));
  const row = rows.find((r) => r.runId) ?? rows[0];
  if (!row) throw new Error(`No compiled rules for ${bank}`);
  return policySchema.parse(row.policy);
}
