import { and, eq, inArray } from "@golden/db";
import { type BankId, bankOf } from "@golden/shared";
import { db, tables } from "../db.ts";
import type { Run } from "../engine/runs.ts";
import { recordStep } from "../engine/steps.ts";
import { advanceSoon, changeStoredFreeze } from "./context.ts";

/** Something the city tells us about a freeze, without our asking. */
export type FreezeNews = {
  freezeId: string; bank: BankId; at: string; status: "LAPSED" | "UNDER_REVIEW"; title: string; detail: string; documents: string[];
};

/** Stores news about a freeze and wakes its case. */
export async function updateFreeze(run: Run, news: FreezeNews): Promise<void> {
  const caseId = await changeStoredFreeze(run.id, news.freezeId, { status: news.status });
  if (!caseId) {
    // After a restart, this news can overtake the answer that created the freeze. The queue tries again in a moment.
    if (await answerIsOnItsWay(run.id, news)) throw new Error(`news about a freeze we don't know yet: ${news.freezeId}`);
    return;
  }
  await recordStep(run, { caseId }, {
    kind: "EVENT", bank: news.bank, title: news.title, detail: news.detail, documents: news.documents, evidence: [news.freezeId],
  });
  await advanceSoon(run.id, caseId);
}

/** True if a freeze request to this bank should have been answered by then, but we haven't stored the answer. */
async function answerIsOnItsWay(runId: string, news: FreezeNews) {
  const open = await db.select().from(tables.actions).where(and(
    eq(tables.actions.runId, runId), eq(tables.actions.type, "REQUEST_FREEZE"), inArray(tables.actions.status, ["NEW", "SENT", "UNKNOWN"])));
  return open.some((a) => bankOf(String(a.request.account_id)) === news.bank && (!a.readyAt || a.readyAt <= new Date(news.at)));
}
