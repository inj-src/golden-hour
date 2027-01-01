import type { Outcome } from "@golden/shared";
import { z } from "zod";
import type { Reading } from "../llm/understand.ts";
import { askLlm } from "../llm/gateway.ts";
import { realTimeOf } from "../engine/clock.ts";
import { log, scrub } from "../log.ts";
import { type CaseContext, peopleIn } from "./context.ts";

const WRITE = `You write the closing texts of a bank fraud case. Use only the facts given. Invent nothing and promise nothing that is not in them.
callerMessage: to the customer, in their own language and script (Bangla in Bangla letters, Banglish in Latin letters, or English). Warm, plain, at most 90 words. Say what was done, what was not, and what they should do next.
Never name or describe other people or their accounts to the caller, never give a phone number, and never explain how we detect fraud. When a theft victim's money is frozen, say the bank will handle returning it to them; don't say it has been returned.
When outcome is RELEASE_REFUSED, the caller holds the frozen money and may be the one who took it: never say anything will be returned or paid to them, and never say what the records show or lack. Say the freeze stays, and that they can bring papers showing where the money came from to their bank.
bankReport: to the bank's fraud officers, in English, at most 130 words. What happened, what we did and why, which documents we relied on, and what we were unsure about.`;

/**
 * All that somebody who doesn't own the account is told, whatever we found. It is fixed text, because the
 * LLM knows the findings and could hint at a freeze or a payment.
 */
const ONLY_WITH_OWNER: Record<Reading["language"], string> = {
  ENGLISH: "Thank you, we received your message. We can discuss an account only with its owner. Please ask the owner to contact their own bank as soon as they can.",
  BANGLISH: "Dhonnobad, apnar message amra peyechi. Account-er bepare amra shudhu tar malik-er shathei kotha bolte pari. Doya kore malik-ke joto taratari shombhob tar nijer bank-e jogajog korte bolun.",
  BANGLA: "ধন্যবাদ, আপনার বার্তা আমরা পেয়েছি। অ্যাকাউন্টের ব্যাপারে আমরা শুধু তার মালিকের সঙ্গেই কথা বলতে পারি। দয়া করে মালিককে যত তাড়াতাড়ি সম্ভব তাঁর নিজের ব্যাংকে যোগাযোগ করতে বলুন।",
};

/** Goes before prepared English text when the LLM can't write in the caller's language. It must be true for every outcome. */
const PREPARED: Record<Reading["language"], string> = {
  ENGLISH: "",
  BANGLISH: "Apnar message amra peyechi ebong apnar case ta dekhechi. Folafol niche English-e deya holo. Bujhte oshubidha hole apnar bank-e jogajog korun.\n\n",
  BANGLA: "আপনার বার্তা আমরা পেয়েছি এবং আপনার কেসটি দেখেছি। ফলাফল নিচে ইংরেজিতে দেওয়া হলো। বুঝতে অসুবিধা হলে আপনার ব্যাংকে যোগাযোগ করুন।\n\n",
};

/** A case left open when the run ends counts for nothing, so we stop writing in time to close it. */
const TIME_TO_CLOSE_MS = 2500;

export type ClosingFacts = {
  outcome: Outcome; summary: string; facts: string[];
  /** False when the caller doesn't own the account. Then nothing below reaches them. */
  mayDiscloseDetails: boolean;
  /** Ids and names the caller must not be told. */
  hidden: string[]; fallback: string;
};

/** Writes both explanations. If the LLM fails or lets something slip, plain prepared text goes out instead. */
export async function explain(ctx: CaseContext, reading: Reading | null, closing: ClosingFacts) {
  const language = reading?.language ?? "ENGLISH";
  const fixed = closing.mayDiscloseDetails ? null : ONLY_WITH_OWNER[language];
  const report = [closing.summary, ...closing.facts, ...ctx.case.doubts.map((d) => `Unsure: ${d}`)].join("\n");
  try {
    const text = await askLlm({
      purpose: "write explanations", instructions: WRITE, runId: ctx.run.id, caseId: ctx.case.id, timeoutMs: 20_000,
      people: peopleIn(ctx, closing.hidden.filter((secret) => !/\d/.test(secret))),
      withinMs: realTimeOf(ctx.run, ctx.run.endsAt!).getTime() - Date.now() - TIME_TO_CLOSE_MS,
      schema: z.object({ callerMessage: fixed ? z.null() : z.string(), bankReport: z.string() }),
      input: JSON.stringify({
        callerLanguage: language, callerSaid: reading?.summary, outcome: closing.outcome,
        callerOwnsTheAccount: closing.mayDiscloseDetails, summary: closing.summary, facts: closing.facts, unsureAbout: ctx.case.doubts,
      }),
    });
    const caller = fixed ?? text.callerMessage ?? closing.fallback;
    const slipped = closing.hidden.filter((secret) => secret.length > 2 && caller.toLowerCase().includes(secret.toLowerCase()));
    return { caller: slipped.length ? closing.fallback : scrub(caller), bank: scrub(text.bankReport) };
  } catch (error) {
    log.error("could not write explanations", error, { case: ctx.case.cityCaseId });
  }
  return { caller: fixed ?? PREPARED[language] + closing.fallback, bank: scrub(report) };
}
