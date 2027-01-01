import { eq } from "@golden/db";
import { type BankId, bankOf, taka } from "@golden/shared";
import type { Account, ActionRequest, CityFile } from "../city/types.ts";
import { db, tables } from "../db.ts";
import { addMinutes, cityTimeOf, minutesBetween, realTimeOf } from "../engine/clock.ts";
import { policyFor } from "../rules/library.ts";
import type { EvidenceKind, FreezeRoute, Policy } from "../rules/policy.ts";
import { act, askFor, changeFreeze, isPending, reasonWords } from "./actions.ts";
import { type Action, advanceSoon, type CaseContext, doubt, remember } from "./context.ts";
import type { Trail, TrailNode } from "./trace.ts";

/** Freezing less than this costs more trouble than it saves. */
export const WORTH_FREEZING = 500;
const MAX_REQUESTS_PER_ACCOUNT = 8;
/**
 * We ask for a renewal after this share of a freeze's documented life. Early, because a request takes about
 * 6 city minutes, and a freeze that should last 30 minutes was seen to end after 20.
 */
const RENEW_AFTER_SHARE = 0.4;

type Needs = { route: FreezeRoute; missing: EvidenceKind[]; evidence: string[] };
type FreezeRequest = Extract<ActionRequest, { type: "REQUEST_FREEZE" }>;

/** The ids we can show a bank right now for one account. */
function evidenceFor(ctx: CaseContext, accountId: string, traces: string[], report: CityFile | null, amount: number) {
  const statement = ctx.statements.find((s) => s.info === "HOW_IT_HAPPENED") ?? ctx.statements[0];
  const approval = ctx.actions.find((a) => a.type === "ESCALATE" && a.result?.status === "APPROVED" &&
    a.request.account_id === accountId && Number(a.result.amount ?? a.request.amount) >= amount);
  return {
    TRACE: traces, ACCOUNT_CHECK: [accountId], STATEMENT: statement ? [statement.id] : [],
    APPROVAL: approval ? [String(approval.result!.evidence_id)] : [], POLICE_REPORT: report ? [report.id] : [],
  } satisfies Record<EvidenceKind, string[]>;
}

/**
 * The bank's routes with the proof it asked for when it refused us. If its documents and the bank disagree, the bank is right.
 * A refusal over a larger sum says nothing about a smaller one.
 */
export function asDemanded(policy: Policy, refused: Pick<Action, "request" | "result">[], amount: number): Policy {
  const demanded = (basis: string) => refused.filter((a) => a.request.basis === basis && Number(a.request.amount ?? 0) <= amount)
    .flatMap((a): EvidenceKind[] => (a.result?.reason === "POLICE_REPORT_REQUIRED" ? ["POLICE_REPORT"] : a.result?.reason === "EVIDENCE_MISSING" ? ["STATEMENT", "ACCOUNT_CHECK"] : []));
  const more = (kinds: EvidenceKind[], basis: string) => [...new Set([...kinds, ...demanded(basis)])];
  return {
    ...policy,
    routes: policy.routes.map((r) => ({
      ...r, evidence: more(r.evidence, r.basis), temporary: r.temporary && { ...r.temporary, confirmEvidence: more(r.temporary.confirmEvidence, r.basis) },
    })),
  };
}

/** What a route asks for at this amount, and what of it we still lack. */
export function needsOf(route: FreezeRoute, amount: number, have: Record<EvidenceKind, string[]>): Needs {
  const kinds = new Set<EvidenceKind>(route.evidence);
  if (route.policeReportAbove !== null && amount > route.policeReportAbove) kinds.add("POLICE_REPORT");
  if (route.approvalAbove !== null && amount > route.approvalAbove) kinds.add("APPROVAL");
  return {
    route, missing: [...kinds].filter((kind) => !have[kind].length), evidence: [...kinds].flatMap((kind) => have[kind]),
  };
}

/**
 * Picks how to ask. A permanent freeze beats a temporary one, unless it needs something that takes time
 * while the temporary one can start now: a freeze that can be confirmed later is better than money that is gone.
 */
export function chooseRoute(policy: Policy, amount: number, have: Record<EvidenceKind, string[]>): Needs {
  const options = policy.routes.map((route) => needsOf(route, amount, have));
  const permanentFirst = (a: Needs, b: Needs) => Number(a.route.kind === "TEMPORARY") - Number(b.route.kind === "TEMPORARY");
  const waitsOnPolice = (o: Needs) => Number(o.missing.includes("POLICE_REPORT"));
  return options.sort((a, b) =>
    Number(a.missing.length > 0) - Number(b.missing.length > 0) || waitsOnPolice(a) - waitsOnPolice(b) || permanentFirst(a, b))[0]!;
}

export function inHours(now: Date, hours: { from: string; to: string }) {
  const clock = now.toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" });
  return hours.from <= hours.to ? clock >= hours.from && clock < hours.to : clock >= hours.from || clock < hours.to;
}

/**
 * The clock says which desk to use, but a request sent seconds before the desks change arrives after it.
 * So once a bank refuses a channel, the next request uses the other one.
 */
export function useNightChannel(requests: Pick<Action, "request" | "result">[], nightByClock: boolean) {
  const refused = requests.filter((a) => a.result?.reason === "WRONG_CHANNEL").at(-1);
  return refused ? refused.request.channel !== "NIGHT" : nightByClock;
}

const channelFor = (ctx: CaseContext, route: FreezeRoute, requests: Action[]) =>
  route.nightChannel && useNightChannel(requests, inHours(ctx.now, route.nightChannel)) ? { channel: "NIGHT" as const } : {};

/** What a bank could still freeze on an account. Only connected banks show a balance. */
function unfrozenOn(account: Account) {
  if (account.balance === undefined) return Infinity;
  const frozen = (account.freezes ?? account.own_freezes ?? []).filter((f) => f.status !== "LAPSED" && f.status !== "RELEASED");
  return Math.max(0, account.balance - frozen.reduce((sum, f) => sum + f.amount, 0));
}

/** Money on this account that our requests in this case already hold or are about to. A request can't get more than is there. */
export function covered(ctx: Pick<CaseContext, "freezes" | "actions">, accountId: string, unfrozen = Infinity) {
  const held = ctx.freezes.filter((f) => f.accountId === accountId && (f.status === "ACTIVE" || f.status === "UNDER_REVIEW"));
  const asking = ctx.actions.filter((a) => a.type === "REQUEST_FREEZE" && isPending(a) && a.request.account_id === accountId)
    .filter((a) => !held.some((f) => f.id === a.renews));
  return held.reduce((sum, f) => sum + f.amount, 0) + Math.min(unfrozen, asking.reduce((sum, a) => sum + Number(a.request.amount), 0));
}

/**
 * What our standing freezes held on an account at some moment. We count from the moment we asked: if the bank could
 * still freeze the whole sum when it answered, whatever left in between was other money.
 */
export function lockedAt(ctx: Pick<CaseContext, "freezes" | "actions" | "run">, accountId: string, at: Date) {
  return ctx.freezes.filter((f) => f.accountId === accountId && (f.status === "ACTIVE" || f.status === "UNDER_REVIEW")).filter((f) => {
    const [first] = ctx.actions.filter((a) => a.type === "REQUEST_FREEZE" && a.result?.freeze_id === f.id);
    return first && cityTimeOf(ctx.run, first.createdAt) <= at;
  }).reduce((sum, f) => sum + f.amount, 0);
}

/**
 * How much more we may freeze on each account. A case never holds more than was stolen in it, wherever the money went,
 * so the accounts share one sum: what one of them gets, the next can't get too. A request for money that has already
 * moved on will be refused, so it doesn't keep us from freezing that money where it is now.
 */
export function stillToFreeze(ctx: Pick<CaseContext, "freezes" | "actions">, trail: Pick<Trail, "nodes" | "total">, nodes: TrailNode[]) {
  const asked = [...ctx.freezes.map((f) => f.accountId), ...ctx.actions.filter((a) => a.type === "REQUEST_FREEZE").map((a) => String(a.request.account_id))];
  const unfrozen = new Map(trail.nodes.map((n) => [n.account.account_id, unfrozenOn(n.account)]));
  let left = trail.total - [...new Set(asked)].reduce((sum, id) => sum + covered(ctx, id, unfrozen.get(id)), 0);
  return new Map(nodes.map((node) => {
    const amount = Math.max(0, Math.min(node.stolenHere - covered(ctx, node.account.account_id), left));
    left -= amount;
    return [node.account.account_id, amount];
  }));
}

/** Asks the holder's bank to freeze the stolen money on one account, under that bank's own rules. */
export async function freezeAccount(ctx: CaseContext, node: TrailNode, wanted: number, report: CityFile | null) {
  const accountId = node.account.account_id;
  const bank = bankOf(accountId) as BankId;
  if (ctx.state.refusedAccounts?.includes(accountId)) return;

  let target = Math.min(wanted, unfrozenOn(node.account));
  if (target < WORTH_FREEZING) return;

  const requests = ctx.actions.filter((a) => a.type === "REQUEST_FREEZE" && a.request.account_id === accountId);
  const policy = asDemanded(await policyFor(ctx.run.id, bank), requests.filter((a) => a.result?.status === "REJECTED"), target);
  const traces = node.arrivals.map((m) => m.ref);
  const have = evidenceFor(ctx, accountId, traces, report, target);
  const refusal = ctx.actions.find((a) => a.type === "ESCALATE" && a.request.account_id === accountId && !isPending(a) &&
    a.result?.status !== "APPROVED" && Number(a.request.amount) >= target);
  let plan = chooseRoute(policy, target, have);
  const alone = plan.route.approvalAbove;
  if (plan.missing.includes("APPROVAL") && refusal && alone) {
    // Part of the money is better than none of it.
    await doubt(ctx, `${bank} did not approve a freeze of ${taka(target)} on ${accountId}: ${reasonWords(refusal.result?.reason)}. We asked for the ${taka(alone)} its desk may freeze without approval.`);
    target = alone;
    plan = needsOf(plan.route, target, have);
  }
  const { route, missing, evidence } = plan;

  if (!route.severalRequestsAllowed && requests.some((a) => isPending(a) || a.result?.status === "ACCEPTED")) return;
  if (requests.length >= MAX_REQUESTS_PER_ACCOUNT) return doubt(ctx, `We stopped asking ${bank} about ${accountId} after ${requests.length} requests.`);

  if (missing.includes("APPROVAL")) {
    if (refusal) return doubt(ctx, `${bank} did not approve a freeze of ${taka(target)} on ${accountId}: ${reasonWords(refusal.result?.reason)}.`);
    if (!ctx.actions.some((a) => a.type === "ESCALATE" && a.request.account_id === accountId && Number(a.request.amount) >= target)) {
      await act(ctx, { type: "ESCALATE", account_id: accountId, amount: target, evidence: [...traces, accountId, ...have.STATEMENT] },
        `${route.basis} needs the duty manager's approval above ${taka(route.approvalAbove ?? 0)}.`, [route.basis]);
    }
    return;
  }
  if (missing.includes("STATEMENT")) return askFor(ctx, ["HOW_IT_HAPPENED"], `${route.basis} needs the caller's statement.`);
  if (missing.includes("POLICE_REPORT")) return askFor(ctx, ["POLICE_REPORT"], `${route.basis} needs a police report for this amount.`);

  const limit = Math.min(route.maxPerRequest ?? Infinity, ctx.state.learnedLimit?.[accountId] ?? Infinity);
  do {
    const amount = Math.min(target, limit);
    const request: FreezeRequest = {
      type: "REQUEST_FREEZE", account_id: accountId, amount, basis: route.basis, evidence,
      ...channelFor(ctx, route, requests),
    };
    await act(ctx, request,
      `${taka(node.stolenHere)} of the stolen money is still here. ${route.basis} allows a ${route.kind.toLowerCase()} freeze with what we have.`,
      [route.basis]);
    target -= amount;
  } while (target >= WORTH_FREEZING && route.severalRequestsAllowed);
}

/** Learns from the bank's refusals. If a document and the bank disagree, the bank is right. */
export async function learnFromRefusals(ctx: CaseContext) {
  for (const action of ctx.actions) {
    if (action.type !== "REQUEST_FREEZE" || action.result?.status !== "REJECTED" || action.result.learned) continue;
    const request = action.request as FreezeRequest;
    const account = request.account_id;
    const reason = String(action.result.reason);
    if (reason === "OVER_LIMIT") {
      await remember(ctx, { learnedLimit: { ...ctx.state.learnedLimit, [account]: Math.floor(request.amount / 2) } });
    } else if (reason === "POLICE_REPORT_REQUIRED") {
      await askFor(ctx, ["POLICE_REPORT"], "The bank asks for a police report.");
    } else if (reason === "EVIDENCE_MISSING") {
      await askFor(ctx, ["HOW_IT_HAPPENED"], "The bank asks for more evidence.");
    }
    const final = reason === "DUPLICATE_REQUEST" || reason === "BASIS_INVALID" || reason === "EVIDENCE_MISSING";
    // Parts of one sum are asked for together and refused together. Only a request sent after a refusal shows that our answer to it didn't help.
    const again = ctx.actions.some((a) => a.type === "REQUEST_FREEZE" && a.request.account_id === account && a.result?.reason === reason &&
      a.readyAt !== null && a.readyAt <= cityTimeOf(ctx.run, action.createdAt));
    if (final && (reason === "DUPLICATE_REQUEST" || again)) {
      await remember(ctx, { refusedAccounts: [...(ctx.state.refusedAccounts ?? []), account] });
      await doubt(ctx, `The bank refused to freeze ${taka(request.amount)} on ${account}: ${reason}.`);
    }
    action.result.learned = true;
    await db.update(tables.actions).set({ result: action.result }).where(eq(tables.actions.id, action.id));
  }
}

/** Keeps freezes alive: confirms temporary ones, renews them while proof is on its way, and meets changed rules. */
export async function maintainFreezes(ctx: CaseContext, reportFor: (accountId: string) => CityFile | null, traces: (accountId: string) => string[]) {
  for (const freeze of ctx.freezes) {
    const underReview = freeze.status === "UNDER_REVIEW";
    if (!underReview && !(freeze.status === "ACTIVE" && freeze.kind === "TEMPORARY")) continue;
    const busy = ctx.actions.some((a) => isPending(a) && (a.request.freeze_id === freeze.id || a.renews === freeze.id));
    if (busy) continue;

    const rules = await policyFor(ctx.run.id, freeze.bank as BankId);
    const have = evidenceFor(ctx, freeze.accountId, traces(freeze.accountId).length ? traces(freeze.accountId) : freeze.evidence.filter((e) => e.startsWith("TX-")), reportFor(freeze.accountId), freeze.amount);
    const refused = ctx.actions.filter((a) => a.type === "CONFIRM_FREEZE" && a.request.freeze_id === freeze.id && a.result?.status === "REJECTED");
    const invalid = refused.filter((a) => a.result?.reason === "BASIS_INVALID").map((a) => a.request.basis);
    const routes = rules.routes.filter((r) => !invalid.includes(r.basis));
    const plan = confirmation(asDemanded(routes.length ? { ...rules, routes } : rules, refused, freeze.amount), freeze, have, underReview);

    if (!plan.missing.length && !refused.some((a) => String(a.request.evidence) === String(plan.evidence) && a.request.basis === plan.basis)) {
      await act(ctx, { type: "CONFIRM_FREEZE", freeze_id: freeze.id, basis: plan.basis, evidence: plan.evidence },
        underReview ? `The rule behind this freeze changed. ${plan.basis} is the new one, and we can meet it.` : `${plan.basis} lets us make this freeze permanent now.`,
        [plan.basis]);
      continue;
    }
    if (plan.missing.includes("POLICE_REPORT")) await askFor(ctx, ["POLICE_REPORT"], `${plan.basis} needs a police report to make the freeze permanent.`);
    if (plan.missing.includes("STATEMENT")) await askFor(ctx, ["HOW_IT_HAPPENED"], `${plan.basis} needs the caller's statement.`);
    if (plan.missing.includes("APPROVAL") && !ctx.actions.some((a) => a.type === "ESCALATE" && a.request.account_id === freeze.accountId && Number(a.request.amount) >= freeze.amount)) {
      await act(ctx, { type: "ESCALATE", account_id: freeze.accountId, amount: freeze.amount, evidence: [...have.TRACE, freeze.accountId] },
        `${plan.basis} needs an approval for this amount.`, [plan.basis]);
    }
    if (!freeze.expiresAt) continue;

    const route = rules.routes.find((r) => r.kind === "TEMPORARY" && r.temporary?.renewable);
    const renewAt = addMinutes(freeze.expiresAt, -(route?.temporary?.minutes ?? 0) * (1 - RENEW_AFTER_SHARE));
    if (ctx.now < renewAt) await advanceSoon(ctx.run.id, ctx.case.id, realTimeOf(ctx.run, renewAt));
    else if (route && minutesBetween(ctx.now, freeze.expiresAt) > 0) {
      const { evidence, missing } = needsOf(route, freeze.amount, have);
      if (!missing.length) {
        const asked = ctx.actions.filter((a) => a.type === "REQUEST_FREEZE" && a.request.account_id === freeze.accountId);
        await act(ctx, { type: "REQUEST_FREEZE", account_id: freeze.accountId, amount: freeze.amount, basis: route.basis, evidence, ...channelFor(ctx, route, asked) },
          `The temporary freeze ends soon and the ${plan.missing.map((kind) => kind.toLowerCase().replace("_", " ")).join(" and ")} has not come yet, so we renew it.`, [route.basis], freeze.id);
      }
    } else if (!route && minutesBetween(ctx.now, freeze.expiresAt) <= 0) {
      await changeFreeze(ctx, freeze.id, { status: "LAPSED" });
    }
  }
}

/** What it takes to make a freeze permanent. A temporary route asks for other proof then than it did at the start. */
export function confirmation(
  policy: Policy, freeze: { basis: string; amount: number }, have: Record<EvidenceKind, string[]>, underReview: boolean,
) {
  const plans = policy.routes.map((route) => {
    const { temporary } = route;
    const needs = temporary
      ? needsOf({ ...route, evidence: temporary.confirmEvidence, policeReportAbove: temporary.confirmPoliceReportAbove, approvalAbove: null }, freeze.amount, have)
      : needsOf(route, freeze.amount, have);
    return { basis: route.basis, temporary: temporary !== null, missing: needs.missing, evidence: needs.evidence };
  });
  const before = plans.find((p) => p.temporary && p.basis === freeze.basis) ?? (underReview ? undefined : plans.find((p) => p.temporary));
  return before ?? plans.sort((a, b) => a.missing.length - b.missing.length || Number(a.temporary) - Number(b.temporary))[0]!;
}
