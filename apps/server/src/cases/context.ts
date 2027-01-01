import { and, asc, desc, eq, sql } from "@golden/db";
import type { BankId } from "@golden/shared";
import { type City, cityFor } from "../city/client.ts";
import type { CityFile } from "../city/types.ts";
import { db, tables } from "../db.ts";
import { cityNow } from "../engine/clock.ts";
import { enqueue } from "../engine/queue.ts";
import { getRun, type Run } from "../engine/runs.ts";
import { recordStep, type Step } from "../engine/steps.ts";
import type { Reading } from "../llm/understand.ts";

export type Case = typeof tables.cases.$inferSelect;
export type Message = Omit<typeof tables.messages.$inferSelect, "reading" | "attachments"> & {
  reading: Reading | null; attachments: CityFile[];
};
export type Statement = Omit<typeof tables.statements.$inferSelect, "files"> & { files: CityFile[] };
export type Action = typeof tables.actions.$inferSelect;
export type Freeze = typeof tables.freezes.$inferSelect;

/** Small facts a case must remember between passes that can't be read back from its records. */
export type CaseState = {
  /** How many answers and later messages the last reading of the caller's words had seen. */
  statementsRead?: number;
  /** The LLM's second opinion on accounts we were unsure about: account id to a change of score. */
  opinions?: Record<string, { change: number; reason: string }>;
  /** Accounts the bank told us not to ask about again. */
  refusedAccounts?: string[];
  /** Largest request a bank accepted to consider, when it said ours was over its limit. */
  learnedLimit?: Record<string, number>;
  /** An earlier case about the same theft, when this one came from someone else. */
  duplicateOf?: string;
  /** The result of the full identity check, for a caller who doesn't own the account. */
  identity?: { result: "YES" | "NO"; why: string };
  /** What we decided about each frozen payment a caller wants back: freeze id to decision. */
  releases?: Record<string, { release: boolean; reason: string; payment: string | null }>;
};

/** Everything one pass over a case needs, read fresh from the database. */
export type CaseContext = {
  run: Run; city: City; now: Date; case: Case; state: CaseState;
  messages: Message[]; statements: Statement[]; actions: Action[]; freezes: Freeze[];
  step: (step: Step) => Promise<void>;
};

export async function loadCase(caseId: string): Promise<CaseContext> {
  const [row] = await db.select().from(tables.cases).where(eq(tables.cases.id, caseId));
  if (!row) throw new Error(`No case ${caseId}`);
  const run = await getRun(row.runId);
  const [messages, statements, actions, freezes] = await Promise.all([
    db.select().from(tables.messages).where(eq(tables.messages.caseId, caseId)).orderBy(asc(tables.messages.at)),
    db.select().from(tables.statements).where(eq(tables.statements.caseId, caseId)).orderBy(asc(tables.statements.at)),
    db.select().from(tables.actions).where(eq(tables.actions.caseId, caseId)).orderBy(asc(tables.actions.createdAt)),
    db.select().from(tables.freezes).where(eq(tables.freezes.caseId, caseId)).orderBy(asc(tables.freezes.createdAt)),
  ]);
  return {
    run, city: cityFor(run.cityRunId), now: cityNow(run), case: row, state: row.state as CaseState,
    messages: messages as Message[], statements: statements as Statement[], actions, freezes,
    step: (step) => recordStep(run, { caseId }, step),
  };
}

export async function updateCase(ctx: CaseContext, change: Partial<typeof tables.cases.$inferInsert>) {
  await db.update(tables.cases).set(change).where(eq(tables.cases.id, ctx.case.id));
  Object.assign(ctx.case, change);
}

export async function remember(ctx: CaseContext, change: Partial<CaseState>) {
  Object.assign(ctx.state, change);
  await updateCase(ctx, { state: ctx.state });
}

/** Who we talk to in a case with several callers: the one the money was stolen from, if they wrote. */
export const speaker = (ctx: Pick<CaseContext, "messages">) => ctx.messages.find((m) => m.reading?.aboutOwnAccount) ?? ctx.messages[0]!;

/** Everything the callers have said so far: their answers, and messages after the first. */
export const saidSoFar = (ctx: CaseContext) => ctx.statements.length + ctx.messages.length - 1;

/** Notes something we were unsure about, once. Officers see these first. */
export async function doubt(ctx: CaseContext, text: string) {
  if (ctx.case.doubts.includes(text)) return;
  // Appended in the database, because two accounts of a case are worked on side by side.
  ctx.case.doubts = [...ctx.case.doubts, text];
  await db.update(tables.cases).set({ doubts: sql`array_append(${tables.cases.doubts}, ${text}::text)` }).where(eq(tables.cases.id, ctx.case.id));
}

export const concernBank = (caseId: string, bank: BankId | string, role: "CUSTOMER" | "HOLDER") =>
  db.insert(tables.caseBanks).values({ caseId, bank, role }).onConflictDoNothing();

/** Asks for another look at a case. Many events at once still cost one pass. */
export const advanceSoon = (runId: string, caseId: string, runAt?: Date) =>
  enqueue({ lane: `case:${caseId}`, kind: "advance", runId, payload: { caseId }, runAt, collapse: true });

export const casesOfRun = (runId: string) => db.select().from(tables.cases).where(eq(tables.cases.runId, runId));

/** An open theft case in this run that already covers one of these transfers. */
export async function caseCovering(runId: string, refs: string[]) {
  if (!refs.length) return undefined;
  const list = sql.join(refs.map((ref) => sql`${ref}`), sql`, `);
  const [found] = await db.select().from(tables.cases)
    .where(and(eq(tables.cases.runId, runId), eq(tables.cases.kind, "THEFT"), sql`${tables.cases.transferRefs} && array[${list}]::text[]`))
    // The case that asked for freezes is the one that handles the theft, even when a vaguer report came first.
    .orderBy(desc(sql`exists (select 1 from actions a where a.case_id = "cases"."id" and a.type = 'REQUEST_FREEZE')`), asc(tables.cases.createdAt)).limit(1);
  return found;
}

/** Changes a freeze the city told us about. Returns the case it belongs to, if it is one of ours. */
export async function changeStoredFreeze(runId: string, id: string, change: Partial<typeof tables.freezes.$inferInsert>) {
  const [freeze] = await db.update(tables.freezes).set(change)
    .where(and(eq(tables.freezes.runId, runId), eq(tables.freezes.id, id))).returning();
  return freeze?.caseId;
}
