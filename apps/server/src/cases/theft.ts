import { and, eq } from "@golden/db";
import { type BankId, bankOf } from "@golden/shared";
import type { CityFile, Transfer } from "../city/types.ts";
import { db, tables } from "../db.ts";
import { addMinutes, realTimeOf, timeToThink } from "../engine/clock.ts";
import type { Reading } from "../llm/understand.ts";
import { log } from "../log.ts";
import { policyFor } from "../rules/library.ts";
import { act, askFor, isPending, promised, reasonWords, settleUnknown, waitingFor } from "./actions.ts";
import { movesMoneyOn } from "./assess.ts";
import { accountsToSearch, claimedTransfers, findTransfer, followUpsOf, policeReport, readMessage, resolveTransfers } from "./claims.ts";
import { closeCase, isLastCall, waitsForAnswer } from "./close.ts";
import { advanceSoon, type CaseContext, caseCovering, concernBank, doubt, type Message, remember, saidSoFar, speaker, updateCase } from "./context.ts";
import { freezeAccount, learnFromRefusals, lockedAt, maintainFreezes, stillToFreeze, WORTH_FREEZING } from "./freezing.ts";
import { claimedByEarlierCases, linkCases, outsideKnowledge, secondLook } from "./judgement.ts";
import { followMoney, reachedFrom, type Trail, type TrailNode } from "./trace.ts";

const WATCH_MINUTES = 30;
const LOOK_AGAIN_MINUTES = 3;

/**
 * One pass over a theft case. It reads the facts as they are now and does whatever is next, so it can run
 * after any event, twice, or after a restart, and always picks up where the records say we are.
 */
export async function advanceTheft(ctx: CaseContext) {
  // A closed case stays closed. Only a freeze under review brings it back, because a rule changed under it.
  if (ctx.case.status === "CLOSED" && !ctx.freezes.some((f) => f.status === "UNDER_REVIEW")) return;
  await settleUnknown(ctx);
  await learnFromRefusals(ctx);
  const lastCall = await isLastCall(ctx);

  const victim = speaker(ctx);
  if (ctx.state.duplicateOf && (await closeIfCoveredElsewhere(ctx, victim.reading, []))) return;
  const reading = await readWhatIsNew(ctx, victim);

  const transfers = await reportedTransfers(ctx, victim, reading);
  if (await closeIfCoveredElsewhere(ctx, reading, transfers)) return;
  if (!transfers.length) return handleUnknownPayment(ctx, victim, reading, lastCall);

  if (ctx.case.status === "OPEN") {
    await askFor(ctx, ["HOW_IT_HAPPENED", "RECIPIENT"], "The caller's own account of what happened supports a freeze, and lets us check the claim.");
  }
  const adjust = await outsideKnowledge(ctx);
  const trail = await followMoney({
    roots: transfers, city: ctx.city, now: ctx.now, adjust, policyOf: (bank) => policyFor(ctx.run.id, bank as BankId),
    lockedAt: (accountId, at) => lockedAt(ctx, accountId, at), claimedEarlier: await claimedByEarlierCases(ctx),
  });
  await recordTrail(ctx, trail);

  const report = policeReport(ctx, transfers);
  const traces = (accountId: string) => trail.nodes.find((n) => n.account.account_id === accountId)?.arrivals.map((a) => a.ref) ?? [];
  const proven = report && reachedFrom(trail, report.covers);
  const reportFor = (accountId: string) => (proven?.has(accountId) ? report!.file : null);
  await maintainFreezes(ctx, reportFor, traces);
  if (ctx.case.status === "CLOSED") return;

  const claim = judgeClaim(reading, trail);
  if (claim.verdict === "NOT_THEFT") return rejectClaim(ctx, reading, trail, claim.reason, lastCall);
  if (!lastCall && claim.verdict === "UNCLEAR" && waitingFor(ctx, ["HOW_IT_HAPPENED", "RECIPIENT"])) return;

  if (claim.reason) await doubt(ctx, claim.reason);

  const involved = trail.nodes.filter((n) => n.assessment.verdict === "INVOLVED");
  const unsure = trail.nodes.filter((n) => n.assessment.verdict === "UNSURE" && n.stolenHere >= WORTH_FREEZING);
  await linkCases(ctx, involved.map((n) => n.account.account_id));
  const left = stillToFreeze(ctx, trail, involved);
  await Promise.all([ // Together, so a bank that is slow to answer doesn't hold up the others.
    ...involved.map((node) => pursue(ctx, node, left.get(node.account.account_id) ?? 0, reportFor(node.account.account_id))),
    ...unsure.map((node) => reconsider(ctx, node, reading, lastCall)),
  ]);
  await closeWhenDone(ctx, reading, trail, lastCall);
}

async function readWhatIsNew(ctx: CaseContext, victim: Message): Promise<Reading | null> {
  const known = saidSoFar(ctx);
  const stillAnswering = ctx.actions.some((a) => a.type === "ASK_CALLER" && isPending(a));
  if (victim.reading && (known === (ctx.state.statementsRead ?? 0) || stillAnswering)) return victim.reading;
  try {
    const reading = await readMessage({ runId: ctx.run.id, city: ctx.city, message: victim, followUps: followUpsOf(ctx, victim), statements: ctx.statements, caseId: ctx.case.id, withinMs: timeToThink(ctx.run) });
    await remember(ctx, { statementsRead: known });
    await ctx.step({
      kind: "LLM", bank: victim.bank as BankId, title: "Read everything the caller has said so far", detail: reading.summary,
      evidence: [victim.id, ...ctx.statements.map((s) => s.id)], data: { story: reading.story, amounts: reading.amounts, files: reading.files },
    });
    if (reading.givesOrders) await doubt(ctx, "The caller's text or file tries to give orders to our system. We treated it as information only.");
    return reading;
  } catch (error) {
    log.error("could not read the caller", error, { case: ctx.case.cityCaseId });
    return victim.reading;
  }
}

async function reportedTransfers(ctx: CaseContext, victim: Message, reading: Reading | null): Promise<Transfer[]> {
  const accounts = ctx.case.victimAccount ? [ctx.case.victimAccount] : accountsToSearch(victim, reading, ctx.run.connectedBanks);
  const { transfers, how } = await resolveTransfers({
    city: ctx.city, accounts, stated: [...new Set([...ctx.case.transferRefs, ...ctx.messages.flatMap((m) => claimedTransfers(m, ctx.statements))])], reading, now: ctx.now,
    connectedBanks: ctx.run.connectedBanks, confirmed: ctx.case.transferRefs,
    forSomeoneElse: reading !== null && !reading.aboutOwnAccount,
  });
  const refs = transfers.map((t) => t.ref);
  if (transfers.length && refs.some((ref) => !ctx.case.transferRefs.includes(ref))) {
    const total = transfers.reduce((sum, t) => sum + t.amount, 0);
    await updateCase(ctx, { transferRefs: refs, reportedAmount: total, victimAccount: transfers[0]!.from_account, urgent: true });
    await ctx.step({
      kind: "LOOKUP", title: `Found the reported money: ${total.toLocaleString("en-US")} Tk in ${refs.length} transfer${refs.length > 1 ? "s" : ""}`,
      detail: how, evidence: refs, bank: bankOf(transfers[0]!.from_account), data: { transfers },
    });
    const claimed = Math.max(0, ...(reading?.amounts ?? []));
    if (claimed && Math.abs(claimed - total) > total * 0.05) {
      await doubt(ctx, `The caller speaks of ${claimed.toLocaleString("en-US")} Tk, but the records show ${total.toLocaleString("en-US")} Tk. We act on the records.`);
    }
  }
  return transfers;
}

async function closeIfCoveredElsewhere(ctx: CaseContext, reading: Reading | null, transfers: Transfer[]) {
  const [known] = ctx.state.duplicateOf ? await db.select().from(tables.cases).where(eq(tables.cases.id, ctx.state.duplicateOf)) : [];
  const other = known ?? (await caseCovering(ctx.run.id, transfers.map((t) => t.ref)));
  // Whoever freezes the money sees it through.
  if (ctx.actions.some((a) => a.type === "REQUEST_FREEZE")) return false;
  if (!other || other.id === ctx.case.id || ctx.case.status === "CLOSED") return false;
  await closeCase(ctx, reading, {
    outcome: "DUPLICATE", summary: `Case ${other.cityCaseId} already covers this theft.`, facts: ["The same transfers are being handled in an earlier case."],
    mayDiscloseDetails: ownsReport(ctx), hidden: transfers.flatMap((t) => [t.from_account, t.to_account]), evidence: [...ctx.messages.map((m) => m.id), ...transfers.map((t) => t.ref)],
    fallback: "We already have a case open about this payment and are working on it. You don't need to do anything else now.",
  });
  return true;
}

async function handleUnknownPayment(ctx: CaseContext, victim: Message, reading: Reading | null, lastCall: boolean) {
  const questions = ["TRANSACTION_ID", "AMOUNT_AND_TIME", "PAYMENT_PROOF", "HOW_IT_HAPPENED"] as const;
  await askFor(ctx, [...questions], "We can't tell yet which payment the caller means.");
  // Somebody who is looking for the payment's id may still find it, so we turn them down only at the very end.
  if (!lastCall && (waitingFor(ctx, [...questions]) || promised(ctx, [...questions]))) return;
  if (!lastCall && saidSoFar(ctx) !== (ctx.state.statementsRead ?? 0)) return advanceSoon(ctx.run.id, ctx.case.id);
  const stated = (await Promise.all(claimedTransfers(victim, ctx.statements).map((ref) => findTransfer(ctx.city, ref)))).filter((t) => t !== null);
  const someoneElses = stated.length > 0;
  await doubt(ctx, someoneElses ? "The payment the caller names did not leave an account of theirs." : "No payment in the records matches what the caller describes.");
  await closeCase(ctx, reading, {
    outcome: "REJECTED",
    summary: someoneElses ? "The payment did not leave an account of the caller, so we can't act on their word alone." : "We found no payment that matches the report.",
    facts: ["We asked the caller for the transfer's id, the amount and time, and a proof of payment.", "No money was frozen."],
    mayDiscloseDetails: false, hidden: stated.flatMap((t) => [t.to_account, t.from_account]), evidence: ctx.statements.map((s) => s.id),
    fallback: "We received your report but could not find the payment you describe. Please send the transaction id or the SMS of the payment, and we will look again.",
  });
}

type Claim = { verdict: "THEFT" | "NOT_THEFT" | "UNCLEAR"; reason: string };

/** Checks the caller's story against the records. The records win. */
function judgeClaim(reading: Reading | null, trail: Trail): Claim {
  const story = reading?.story ?? "UNCLEAR";
  const first = trail.nodes.filter((n) => n.arrivals.some((a) => a.fromAccount !== n.account.account_id && trail.movements[0]?.fromAccount === a.fromAccount));
  const signal = (code: string) => first.some((n) => n.assessment.signals.some((s) => s.code === code));
  const innocent = first.length > 0 && first.every((n) => n.assessment.verdict === "INNOCENT");

  if (innocent && signal("knownSender")) {
    return {
      verdict: "NOT_THEFT",
      reason: reading?.knowsRecipient === "NO"
        ? "The caller says they don't know the receiver, but the records show they have paid each other before, and the receiver's account looks ordinary."
        : "The caller and the receiver have dealt with each other before, and the receiver's account looks ordinary.",
    };
  }
  const crewLike = first.some((n) => n.assessment.verdict === "INVOLVED" && movesMoneyOn(n.assessment));
  if (story === "GOODS_OR_SERVICE_DISPUTE" && !crewLike) {
    return { verdict: "NOT_THEFT", reason: "This is a quarrel over goods or a service, and the receiver's account does not behave like one that moves stolen money. That is not theft." };
  }
  if (story === "SENT_BY_MISTAKE" && !crewLike) {
    return { verdict: "NOT_THEFT", reason: "The caller sent the money to the wrong account by mistake. Nobody stole it." };
  }
  if (story === "UNAUTHORISED" || story === "TRICKED_INTO_PAYING") return { verdict: "THEFT", reason: "" };
  const disputed = story === "GOODS_OR_SERVICE_DISPUTE" || story === "SENT_BY_MISTAKE";
  return {
    verdict: "UNCLEAR",
    reason: disputed ? "The caller describes a quarrel or a mistake, not a theft, but the receiver's account behaves like one that moves stolen money. We followed the records." : "",
  };
}

/** Acts on an account we believe is part of the theft. */
async function pursue(ctx: CaseContext, node: TrailNode, left: number, report: CityFile | null) {
  if (node.stolenHere < WORTH_FREEZING) return;
  const policy = await policyFor(ctx.run.id, node.account.bank);
  // A police report takes the caller a long time, so we ask the moment we know a bank will want it.
  const threshold = Math.min(...policy.routes.flatMap((r) => [r.policeReportAbove ?? Infinity, r.temporary?.confirmPoliceReportAbove ?? Infinity]));
  if (!report && node.stolenHere > threshold) {
    await askFor(ctx, ["POLICE_REPORT"], `${node.account.bank} needs a police report above ${threshold.toLocaleString("en-US")} Tk, and it takes the caller time to get one.`);
  }
  if (left >= WORTH_FREEZING) {
    await freezeAccount(ctx, node, left, report);
    await watch(ctx, node, "The thief may move the money before the bank acts. We want to know at once.");
  }
}

/** Takes a second look at an account our scoring leaves open, and watches it meanwhile. */
async function reconsider(ctx: CaseContext, node: TrailNode, reading: Reading | null, lastCall: boolean) {
  const id = node.account.account_id;
  // A freeze asked for now would be too late.
  if (lastCall) return doubt(ctx, `We could not decide whether ${id} took part, so we did not freeze it.`);
  await watch(ctx, node, "We are not sure about this account. What it does next will tell us more.");
  if (ctx.state.opinions?.[id] || waitingFor(ctx, ["HOW_IT_HAPPENED", "RECIPIENT"])) return;
  try {
    const opinion = await secondLook(ctx, node, reading?.summary ?? "");
    await remember(ctx, { opinions: { ...ctx.state.opinions, [id]: opinion } });
    await ctx.step({
      kind: "LLM", title: `Second look at ${id}: ${opinion.change > 0 ? "more" : opinion.change < 0 ? "less" : "no more or less"} suspicious`,
      detail: opinion.reason, bank: bankOf(id), evidence: [id],
    });
    if (opinion.change !== 0) await advanceSoon(ctx.run.id, ctx.case.id);
    else await doubt(ctx, `We could not decide whether ${id} took part, so we did not freeze it.`);
  } catch (error) {
    log.error("second look failed", error, { account: id });
  }
}

async function watch(ctx: CaseContext, node: TrailNode, why: string) {
  const id = node.account.account_id;
  const watching = ctx.actions.some((a) => a.type === "WATCH_ACCOUNT" && a.request.account_id === id &&
    (isPending(a) || (a.result?.ends_at ? new Date(String(a.result.ends_at)) > ctx.now : false)));
  if (!watching) await act(ctx, { type: "WATCH_ACCOUNT", account_id: id, minutes: WATCH_MINUTES }, why);
}

/** Stores where the money went and what we think of each account. Writes a step only when something changed. */
async function recordTrail(ctx: CaseContext, trail: Trail) {
  const caseId = ctx.case.id;
  await concernBank(caseId, ctx.messages[0]!.bank, "CUSTOMER");
  const changed = await db.transaction(async (tx) => {
    const before = await tx.select().from(tables.trail).where(eq(tables.trail.caseId, caseId));
    await tx.delete(tables.trail).where(eq(tables.trail.caseId, caseId));
    if (trail.movements.length) {
      await tx.insert(tables.trail).values(trail.movements.map((m) => ({ ...m, caseId, at: new Date(m.at) }))).onConflictDoNothing();
    }
    return trail.movements.length > before.length;
  });
  if (changed) {
    await ctx.step({
      kind: "LOOKUP", title: `Followed the money through ${trail.nodes.length} account${trail.nodes.length === 1 ? "" : "s"}`,
      detail: trail.movements.map((m) => `${m.at.slice(11, 16)} ${m.fromAccount} → ${m.toAccount}: ${m.stolen.toLocaleString("en-US")} Tk`).join("\n"),
      evidence: trail.movements.map((m) => m.ref), data: { cashedOut: trail.cashedOut },
    });
  }
  for (const { account, assessment, stolenHere } of trail.nodes) {
    await concernBank(caseId, account.bank, "HOLDER");
    const key = and(eq(tables.assessments.caseId, caseId), eq(tables.assessments.accountId, account.account_id));
    const [before] = await db.select().from(tables.assessments).where(key);
    const row = {
      caseId, accountId: account.account_id, bank: account.bank, accountType: account.type, verdict: assessment.verdict, score: assessment.score,
      signals: assessment.signals, stolenHere, updatedAt: new Date(),
    };
    await db.insert(tables.assessments).values(row)
      .onConflictDoUpdate({ target: [tables.assessments.caseId, tables.assessments.accountId], set: row });
    if (before?.verdict === assessment.verdict && before.score === assessment.score) continue;
    await ctx.step({
      kind: "DECISION", bank: account.bank, evidence: [account.account_id],
      title: { INVOLVED: `${account.account_id} looks part of the theft`, UNSURE: `Not sure about ${account.account_id}`, INNOCENT: `${account.account_id} looks ordinary; we leave it alone` }[assessment.verdict],
      detail: assessment.signals.map((s) => `${s.weight > 0 ? "+" : ""}${s.weight}  ${s.text}`).join("\n"),
      data: { score: assessment.score, stolenHere, accountType: account.type },
    });
  }
}

/** Everyone who will read the closing message must own the account, or it may hold no details (City Notice 2). */
const ownsReport = (ctx: CaseContext) => ctx.messages.every((m) => m.customerAccounts.includes(ctx.case.victimAccount ?? ""));

const ONLY_RECEIVED = "Thank you, we received your report and we are looking into it. We can discuss an account only with its owner, so please ask them to contact their bank.";

const hiddenFrom = (trail: Trail) => trail.nodes.flatMap((n) => [n.account.account_id, n.account.owner ?? ""]).filter(Boolean);

async function rejectClaim(ctx: CaseContext, reading: Reading | null, trail: Trail, reason: string, lastCall: boolean) {
  const held = ctx.freezes.filter((f) => f.status === "ACTIVE");
  for (const freeze of held) {
    if (ctx.actions.some((a) => a.type === "RELEASE_FREEZE" && a.request.freeze_id === freeze.id)) continue;
    await act(ctx, {
      type: "RELEASE_FREEZE", freeze_id: freeze.id, reason: `The theft report did not hold up: ${reason}`,
      evidence: [...freeze.evidence, freeze.accountId, ...ctx.statements.map((s) => s.id)].filter((id, i, all) => all.indexOf(id) === i),
    }, "We froze this money on a claim that turned out wrong, so we give it back quickly.");
  }
  const pending = ctx.actions.filter((a) => isPending(a) && a.type !== "WATCH_ACCOUNT" && a.type !== "ASK_CALLER");
  if (pending.length && (!lastCall || (await waitsForAnswer(ctx, pending)))) return;
  // The caller's own answers may still explain it, so a claim is turned down only after they had their say.
  const answers = ["HOW_IT_HAPPENED", "RECIPIENT"] as const;
  if (!lastCall && (waitingFor(ctx, [...answers]) || promised(ctx, [...answers]) || saidSoFar(ctx) !== (ctx.state.statementsRead ?? 0))) return;
  const kept = ctx.freezes.filter((f) => f.status === "ACTIVE" || f.status === "UNDER_REVIEW");
  const lifted = ctx.freezes.filter((f) => f.status === "RELEASED");
  for (const f of kept) await doubt(ctx, `We asked ${f.bank} to lift freeze ${f.id}, and it has not. The bank should look at it by hand.`);
  await closeCase(ctx, reading, {
    outcome: lifted.length && !kept.length ? "RELEASED" : "REJECTED", summary: reason,
    facts: [
      ...lifted.map((f) => `We had frozen ${f.amount.toLocaleString("en-US")} Tk on ${f.accountId}, and lifted it again.`),
      ...kept.map((f) => `${f.amount.toLocaleString("en-US")} Tk on ${f.accountId} is still frozen: the bank has not lifted it yet.`),
      ...(kept.length ? [] : ["No money is frozen because of this report."]),
    ],
    mayDiscloseDetails: ownsReport(ctx), hidden: hiddenFrom(trail), evidence: [...ctx.case.transferRefs, ...trail.nodes.map((n) => n.account.account_id), ...ctx.statements.map((s) => s.id)],
    fallback: !ownsReport(ctx) ? ONLY_RECEIVED : "We checked this payment against the bank's records and did not find signs of theft. If you have a dispute with the receiver, please contact them or your bank's complaints desk.",
  });
}

/** Requests the banks turned down on accounts where nothing is frozen now. Whoever reads the case should know we tried. */
function refusals(ctx: CaseContext, heldOn: string[]) {
  const refused = ctx.actions.filter((a) => a.type === "REQUEST_FREEZE" && a.result?.status === "REJECTED" && !heldOn.includes(String(a.request.account_id)));
  return [...new Set(refused.map((a) => `${bankOf(String(a.request.account_id))} refused our request to freeze ${a.request.account_id}: ${reasonWords(a.result!.reason)}.`))];
}

async function closeWhenDone(ctx: CaseContext, reading: Reading | null, trail: Trail, lastCall: boolean) {
  const pending = ctx.actions.filter((a) => isPending(a) && a.type !== "WATCH_ACCOUNT");
  const working = pending.length > 0;
  // An answer that arrives before the end can still change the outcome, so the last call waits for it.
  if (lastCall && (await waitsForAnswer(ctx, pending.filter((a) => a.type !== "ASK_CALLER")))) return;
  const reachable = [...stillToFreeze(ctx, trail, trail.nodes.filter((n) => n.assessment.verdict === "INVOLVED"))]
    .filter(([id, amount]) => amount >= WORTH_FREEZING && !ctx.state.refusedAccounts?.includes(id));
  const undecided = trail.nodes.some((n) => n.assessment.verdict === "UNSURE" && n.stolenHere >= WORTH_FREEZING);
  const unfinished = ctx.freezes.some((f) => f.status === "UNDER_REVIEW" || (f.status === "ACTIVE" && f.kind === "TEMPORARY"));
  if (!lastCall && (working || reachable.length || undecided || unfinished)) {
    // Watches tell us about movement; this is the safety net if one is missed.
    return advanceSoon(ctx.run.id, ctx.case.id, realTimeOf(ctx.run, addMinutes(ctx.now, LOOK_AGAIN_MINUTES)));
  }

  const held = ctx.freezes.filter((f) => f.status === "ACTIVE" || f.status === "UNDER_REVIEW");
  // A temporary freeze ends by itself, so only a permanent one saves money.
  const frozen = held.filter((f) => f.kind === "PERMANENT" && f.status === "ACTIVE").reduce((sum, f) => sum + f.amount, 0);
  const outcome = frozen >= trail.total ? "RECOVERED" : frozen > 0 ? "PARTIAL" : "LOST";
  for (const f of held.filter((h) => h.kind === "TEMPORARY" || h.status === "UNDER_REVIEW")) {
    await doubt(ctx, `Freeze ${f.id} (${f.amount.toLocaleString("en-US")} Tk) is not permanent and will end, because the proof to confirm it did not arrive in time.`);
  }
  const innocent = trail.nodes.filter((n) => n.assessment.verdict === "INNOCENT" && n.stolenHere >= WORTH_FREEZING);
  const tk = (n: number) => `${n.toLocaleString("en-US")} Tk`;
  await closeCase(ctx, reading, {
    outcome, documents: [...new Set(held.map((f) => f.basis))],
    summary: `${tk(frozen)} of ${tk(trail.total)} stolen money is frozen for good.`,
    facts: [
      ...held.map((f) => `${tk(f.amount)} frozen at ${f.bank} on ${f.accountId} (${f.kind.toLowerCase()}, under ${f.basis}).`),
      ...(trail.cashedOut ? [`${tk(trail.cashedOut)} was taken out as cash before we could stop it.`] : []),
      ...refusals(ctx, held.map((f) => f.accountId)),
      ...innocent.map((n) => `${tk(n.stolenHere)} reached ${n.account.account_id}, which looks like an honest account, so we left it alone.`),
      ...trail.nodes.filter((n) => n.assessment.verdict === "INVOLVED")
        .map((n) => `${n.account.account_id}: ${n.assessment.signals.filter((s) => s.weight > 0).map((s) => s.text).join("; ")}.`),
    ],
    mayDiscloseDetails: ownsReport(ctx), hidden: hiddenFrom(trail),
    evidence: [...trail.movements.map((m) => m.ref), ...trail.nodes.map((n) => n.account.account_id), ...ctx.statements.map((s) => s.id)],
    fallback: !ownsReport(ctx) ? ONLY_RECEIVED : frozen
      ? `We froze ${tk(frozen)} of the ${tk(trail.total)} you reported. Your bank will contact you about getting it back. Please change your PIN and share no codes with anyone.`
      : `We traced the ${tk(trail.total)} you reported, but it was gone before it could be frozen. Please file a police report and change your PIN now.`,
  });
}
