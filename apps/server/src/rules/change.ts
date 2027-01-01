import { and, eq } from "@golden/db";
import { cityFor } from "../city/client.ts";
import type { CityEvent } from "../city/types.ts";
import { advanceSoon } from "../cases/context.ts";
import { db, tables } from "../db.ts";
import { type FreezeNews } from "../cases/news.ts";
import { enqueue } from "../engine/queue.ts";
import type { Run } from "../engine/runs.ts";
import { textOfPdf } from "./extract.ts";
import { compilePolicy, documentsFor } from "./library.ts";

/**
 * A bank changed its rules in the middle of a run. The change belongs to this run only, so the shared
 * library stays as it is, and the run gets its own copy of the two documents and of the bank's rules.
 */
export async function applyRuleChange(run: Run, event: Extract<CityEvent, { kind: "RULE_CHANGE" }>) {
  const { document: d, bank } = event;
  const body = d.body ?? (await textOfPdf(d.attachment!.name, await cityFor(run.cityRunId).file(d.attachment!.url)));
  const old = (await documentsFor(run.id)).find((known) => known.docId === event.withdrawn);
  if (old) {
    await db.insert(tables.documents).values({ ...old, id: undefined, runId: run.id, withdrawn: true })
      .onConflictDoUpdate({ target: [tables.documents.docId, tables.documents.runId], set: { withdrawn: true } });
  }
  await db.insert(tables.documents).values({
    docId: d.id, runId: run.id, issuer: d.issuer, title: d.title, issued: d.issued, effective: d.effective, replaces: d.replaces,
    body, isPdf: d.body === null,
  }).onConflictDoNothing();

  const documents = await documentsFor(run.id);
  // This change, and any earlier one of this run.
  const changed = documents.filter((known) => known.runId).map((known) => known.docId);
  const policy = await compilePolicy(bank, documents, event.at.slice(0, 10), { runId: run.id }, changed);
  await db.insert(tables.policies).values({ bank, runId: run.id, policy })
    .onConflictDoUpdate({ target: [tables.policies.bank, tables.policies.runId], set: { policy } });

  // Every open case of this run may be planning a freeze under the old rule.
  const open = await db.select({ id: tables.cases.id }).from(tables.cases)
    .where(and(eq(tables.cases.runId, run.id), eq(tables.cases.status, "OPEN")));
  for (const { id } of open) await advanceSoon(run.id, id);
  // Each freeze is a job of its own, so one we don't know yet can wait without reading the new rule again.
  for (const freezeId of event.freezes_under_review) {
    const news: FreezeNews = {
      freezeId, bank, at: event.at, status: "UNDER_REVIEW", title: `${bank} withdrew ${event.withdrawn} and issued ${d.id}`,
      detail: `Freeze ${freezeId} was made under the old document and is under review. We read the new one and confirm it under that.`, documents: [event.withdrawn, d.id],
    };
    await enqueue({ lane: `freeze:${run.id}:${freezeId}`, kind: "freeze", runId: run.id, payload: news });
  }
}
