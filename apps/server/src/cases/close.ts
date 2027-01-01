import { CityError } from "../city/client.ts";
import type { Reading } from "../llm/understand.ts";
import { addMinutes, minutesBetween, realTimeOf } from "../engine/clock.ts";
import { isPending } from "./actions.ts";
import { type Action, advanceSoon, type CaseContext, updateCase } from "./context.ts";
import { type ClosingFacts, explain } from "./explain.ts";

const LAST_CALL_MINUTES = 5;
/** Tracing once more and writing the explanations take real seconds, and every open case does it at the same time. */
const LAST_CALL_SECONDS = 45;

/** True when the run is about to end and open cases must be closed. Otherwise plans a look at that moment. */
export async function isLastCall(ctx: CaseContext) {
  const minutes = Math.max(LAST_CALL_MINUTES, LAST_CALL_SECONDS / ctx.run.secondsPerMinute);
  if (minutesBetween(ctx.now, ctx.run.endsAt!) <= minutes) return true;
  await advanceSoon(ctx.run.id, ctx.case.id, realTimeOf(ctx.run, addMinutes(ctx.run.endsAt!, -minutes)));
  return false;
}

/** Answers that arrive later than this leave no time to write the explanations. In real time, because that is what writing takes. */
const LAST_MOMENT_SECONDS = 12;

/** True while an answer that will come before the end can still change what we close with. Plans the next look itself. */
export async function waitsForAnswer(ctx: CaseContext, actions: Action[]) {
  const lastMoment = addMinutes(ctx.run.endsAt!, -LAST_MOMENT_SECONDS / ctx.run.secondsPerMinute);
  // A request that got no reply has no time of its own. It may have worked, and the banks can still tell us.
  if (ctx.now >= lastMoment || !actions.some((a) => isPending(a) && (!a.readyAt || a.readyAt < lastMoment))) return false;
  await advanceSoon(ctx.run.id, ctx.case.id, realTimeOf(ctx.run, lastMoment));
  return true;
}

export async function closeCase(ctx: CaseContext, reading: Reading | null, closing: ClosingFacts & { evidence: string[]; documents?: string[] }) {
  const { caller, bank } = await explain(ctx, reading, closing);
  const evidence = [...new Set(closing.evidence)];
  try {
    await ctx.city.close(ctx.case.cityCaseId, {
      outcome: closing.outcome, message_to_caller: caller, report_to_bank: bank, evidence,
    });
  } catch (error) {
    // Closed already: we closed it, then stopped before we could write that down.
    if (!(error instanceof CityError && error.code === "CASE_CLOSED")) throw error;
  }
  await updateCase(ctx, {
    status: "CLOSED", outcome: closing.outcome, closedAt: ctx.now, messageToCaller: caller, reportToBank: bank, urgent: false,
  });
  await ctx.step({
    kind: "DECISION", title: `Case closed: ${closing.outcome}`, detail: closing.summary, evidence, documents: closing.documents ?? [],
  });
}
