import type { Outcome } from "@golden/shared";
import { z } from "zod";
import type { Reading } from "../llm/understand.ts";
import { askLlm } from "../llm/gateway.ts";
import { realTimeOf } from "../engine/clock.ts";
import { log, scrub } from "../log.ts";
import type { CaseContext } from "./context.ts";

const WRITE = `You write the closing texts of a bank fraud case. Use only the facts given. Invent nothing and promise nothing that is not in them.
callerMessage: to the customer, in their own language and script (Bangla in Bangla letters, Banglish in Latin letters, or English). Warm, plain, at most 90 words. Say what was done, what was not, and what they should do next.
Never name or describe other people or their accounts to the caller, never give a phone number, and never explain how we detect fraud. When a theft victim's money is frozen, say the bank will handle returning it to them; don't say it has been returned.
When outcome is RELEASE_REFUSED, the caller holds the frozen money and may be the one who took it: never say anything will be returned or paid to them, and never say what the records show or lack. Say the freeze stays, and that they can bring papers showing where the money came from to their bank.
If the facts say the caller may not be told about the account, say only that the report was received and what they can do next.
bankReport: to the bank's fraud officers, in English, at most 130 words. What happened, what we did and why, which documents we relied on, and what we were unsure about.`;

/** A case left open when the run ends counts for nothing, so we stop writing in time to close it. */
const TIME_TO_CLOSE_MS = 2500;

export type ClosingFacts = {
  outcome: Outcome; summary: string; facts: string[]; mayDiscloseDetails: boolean;
  /** Ids and names the caller must not be told. */
  hidden: string[]; fallback: string;
};

/** Writes both explanations. If the LLM fails or lets something slip, plain prepared text goes out instead. */
export async function explain(ctx: CaseContext, reading: Reading | null, closing: ClosingFacts) {
  const report = [closing.summary, ...closing.facts, ...ctx.case.doubts.map((d) => `Unsure: ${d}`)].join("\n");
  try {
    const text = await askLlm({
      purpose: "write explanations", instructions: WRITE, runId: ctx.run.id, caseId: ctx.case.id, timeoutMs: 20_000,
      withinMs: realTimeOf(ctx.run, ctx.run.endsAt!).getTime() - Date.now() - TIME_TO_CLOSE_MS,
      schema: z.object({ callerMessage: z.string(), bankReport: z.string() }),
      input: JSON.stringify({
        callerLanguage: reading?.language ?? "ENGLISH", callerSaid: reading?.summary, outcome: closing.outcome,
        mayDiscloseDetailsToCaller: closing.mayDiscloseDetails, summary: closing.summary, facts: closing.facts, unsureAbout: ctx.case.doubts,
      }),
    });
    const slipped = closing.hidden.filter((secret) => secret.length > 2 && text.callerMessage.toLowerCase().includes(secret.toLowerCase()));
    if (!slipped.length) return { caller: scrub(text.callerMessage), bank: scrub(text.bankReport) };
    log.info("explanation named someone it must not; using the prepared text", { case: ctx.case.cityCaseId });
  } catch (error) {
    log.error("could not write explanations", error, { case: ctx.case.cityCaseId });
  }
  return { caller: closing.fallback, bank: scrub(report) };
}
