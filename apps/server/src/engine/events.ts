import { and, eq, or, sql } from "@golden/db";
import { type BankId, bankOf } from "@golden/shared";
import { cityFor, CityError } from "../city/client.ts";
import type { CityEvent } from "../city/types.ts";
import { finish } from "../cases/actions.ts";
import { advanceSoon, loadCase } from "../cases/context.ts";
import { type FreezeNews, updateFreeze } from "../cases/news.ts";
import { answerWithoutCase, joinCase, readNewMessage, sortMessage } from "../cases/intake.ts";
import { advanceQuestion } from "../cases/question.ts";
import { advanceRelease } from "../cases/release.ts";
import { advanceTheft } from "../cases/theft.ts";
import { db, tables } from "../db.ts";
import { log } from "../log.ts";
import { applyRuleChange } from "../rules/change.ts";
import { enqueue, handle } from "./queue.ts";
import { getRun, type Run, setClock } from "./runs.ts";
import { recordStep } from "./steps.ts";

const ADVANCE = { THEFT: advanceTheft, RELEASE: advanceRelease, QUESTION: advanceQuestion };

handle("event", async (job) => {
  const key = and(eq(tables.events.runId, job.runId!), eq(tables.events.n, Number(job.payload.n)));
  const [event] = await db.select().from(tables.events).where(key);
  if (!event || event.handledAt) return;
  await dispatch(await getRun(job.runId!), event.payload as CityEvent);
  await db.update(tables.events).set({ handledAt: new Date() }).where(key);
});

handle("read", (job) => readNewMessage(job.runId!, String(job.payload.messageId), job.attempts));
handle("sort", (job) => sortMessage(job.runId!, String(job.payload.messageId)));
handle("answer", (job) => answerWithoutCase(job.runId!, String(job.payload.messageId)));
handle("join", (job) => joinCase(job.runId!, String(job.payload.messageId), String(job.payload.caseId)));
handle("freeze", async (job) => updateFreeze(await getRun(job.runId!), job.payload as FreezeNews));

/** Results are stored in the case's own lane, so they can't race with a pass over the same case. */
handle("result", async (job) => {
  const ctx = await loadCase(String(job.payload.caseId));
  const action = ctx.actions.find((a) => a.id === job.payload.actionId);
  if (action) await finish(ctx, action, job.payload.result as Record<string, unknown>);
  await advanceSoon(job.runId!, ctx.case.id);
});

handle("advance", async (job) => {
  const ctx = await loadCase(String(job.payload.caseId));
  if (ctx.run.status === "RUNNING") await ADVANCE[ctx.case.kind](ctx);
});

async function dispatch(run: Run, event: CityEvent): Promise<void> {
  switch (event.kind) {
    case "BANK_JOINED":
      try {
        await cityFor(run.cityRunId).connect(event.bank, event.token);
      } catch (error) {
        // A repeat of a token that already worked is refused, and that is fine.
        if (!(error instanceof CityError && error.status === 409)) throw error;
      }
      await db.update(tables.runs).set({
        connectedBanks: sql`array(select distinct unnest(array_append(${tables.runs.connectedBanks}, ${event.bank})) order by 1)`,
      }).where(eq(tables.runs.id, run.id));
      return;

    case "RUN_STARTED": {
      await setClock(run);
      // After a start from an empty database, messages can be handled before this event.
      const waiting = await db.select({ id: tables.cases.id }).from(tables.cases)
        .where(and(eq(tables.cases.runId, run.id), eq(tables.cases.status, "OPEN")));
      for (const { id } of waiting) await advanceSoon(run.id, id);
      return;
    }

    case "MESSAGE":
      await db.insert(tables.messages).values({
        runId: run.id, id: event.id, at: new Date(event.at), bank: event.bank, customerId: event.customer.id,
        customerName: event.customer.name, customerAccounts: event.customer.accounts, text: event.text,
        transferRef: event.transfer_ref, attachments: event.attachments,
      }).onConflictDoNothing();
      // It reached us after the run ended, when the city takes no more cases.
      if (run.status === "ENDED") return;
      return enqueue({ lane: `message:${run.id}:${event.id}`, kind: "read", runId: run.id, payload: { messageId: event.id } });

    case "ACTION_RESULT": {
      const [action] = await db.select().from(tables.actions)
        .where(and(eq(tables.actions.runId, run.id), eq(tables.actions.cityActionId, event.action_id)));
      // The result can overtake the answer to our own request. The queue tries again in a moment.
      if (!action) throw new Error(`result for an action we don't know yet: ${event.action_id}`);
      return enqueue({
        lane: `case:${action.caseId}`, kind: "result", runId: run.id,
        payload: { caseId: action.caseId, actionId: action.id, result: event.result },
      });
    }

    case "CALLER_UPDATE": {
      const [message] = await db.select().from(tables.messages)
        .where(and(eq(tables.messages.runId, run.id), eq(tables.messages.id, event.message_id)));
      // A message we answered without a case needs nothing more. Any other is still being read, so the queue tries again in a moment.
      if (!message?.caseId && (message?.reply || run.status === "ENDED")) return log.info("update for a message without a case", { message: event.message_id });
      if (!message?.caseId) throw new Error(`an update for a message we haven't sorted yet: ${event.message_id}`);
      await db.insert(tables.statements).values({
        runId: run.id, id: event.evidence_id, caseId: message.caseId, messageId: event.message_id, info: event.info,
        text: event.text, files: event.attachments, at: new Date(event.at),
      }).onConflictDoNothing();
      await recordStep(run, { caseId: message.caseId }, {
        kind: "EVENT", bank: message.bank as BankId, title: `The caller sent ${event.info}`, detail: event.text, evidence: [event.evidence_id],
        data: { files: event.attachments.map((f) => f.name) },
      });
      return advanceSoon(run.id, message.caseId);
    }

    case "TRANSFER_SEEN": {
      const [action] = await db.select().from(tables.actions)
        .where(and(eq(tables.actions.runId, run.id), eq(tables.actions.cityActionId, event.action_id)));
      if (!action) return;
      const t = event.transfer;
      await recordStep(run, { caseId: action.caseId }, {
        kind: "EVENT", bank: bankOf(event.account_id), title: `${t.amount.toLocaleString("en-US")} Tk ${t.dir === "IN" ? "came into" : "left"} ${event.account_id}`,
        detail: "We were watching this account.", evidence: [t.ref],
      });
      return advanceSoon(run.id, action.caseId);
    }

    case "FREEZE_LAPSED":
      return updateFreeze(run, {
        freezeId: event.freeze_id, bank: bankOf(event.account_id)!, at: event.at, status: "LAPSED", title: `Freeze ${event.freeze_id} ended`,
        detail: `${event.amount.toLocaleString("en-US")} Tk on ${event.account_id} can move again.`, documents: [],
      });

    case "RULE_CHANGE":
      return applyRuleChange(run, event);

    case "RUN_ENDED":
      await db.update(tables.runs).set({ status: "ENDED" }).where(eq(tables.runs.id, run.id));
      // Whatever is not permanent by now ends with the run, and the city sends no event for it.
      await db.update(tables.freezes).set({ status: "LAPSED" }).where(and(eq(tables.freezes.runId, run.id),
        or(eq(tables.freezes.status, "UNDER_REVIEW"), and(eq(tables.freezes.status, "ACTIVE"), eq(tables.freezes.kind, "TEMPORARY")))));
      await db.update(tables.jobs).set({ status: "DONE" })
        .where(and(eq(tables.jobs.runId, run.id), eq(tables.jobs.status, "PENDING"), eq(tables.jobs.kind, "advance")));
  }
}
