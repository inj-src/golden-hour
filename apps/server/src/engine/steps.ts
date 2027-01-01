import type { BankId } from "@golden/shared";
import { db, tables } from "../db.ts";
import { scrub, scrubData } from "../log.ts";
import { cityNow } from "./clock.ts";
import type { Run } from "./runs.ts";

export type Step = {
  kind: (typeof tables.steps.$inferInsert)["kind"];
  title: string; detail?: string; bank?: BankId | null; documents?: string[]; evidence?: string[]; data?: unknown;
};

/** Writes one step of a case's trace. Phone numbers never reach it. */
export async function recordStep(run: Run, subject: { caseId?: string | null; messageId?: string }, step: Step) {
  await db.insert(tables.steps).values({
    runId: run.id, caseId: subject.caseId, messageId: subject.messageId, cityTime: cityNow(run),
    ...step, title: scrub(step.title), detail: step.detail && scrub(step.detail), data: scrubData(step.data),
  });
}
