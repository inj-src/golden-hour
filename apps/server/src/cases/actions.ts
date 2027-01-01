import { and, eq } from "@golden/db";
import { type BankId, bankOf, type CallerInfo, INFO_WORDS } from "@golden/shared";
import { CityError } from "../city/client.ts";
import type { ActionRequest } from "../city/types.ts";
import { db, tables } from "../db.ts";
import type { CallerAnswer } from "../city/types.ts";
import { policyFor } from "../rules/library.ts";
import { addMinutes, cityTimeOf, realTimeOf } from "../engine/clock.ts";
import { type Action, advanceSoon, type CaseContext, speaker } from "./context.ts";

const WORDS: Record<ActionRequest["type"], (r: ActionRequest) => string> = {
  WATCH_ACCOUNT: (r) => `Watch ${"account_id" in r ? r.account_id : ""} for new transfers`,
  ASK_CALLER: (r) => `Ask the caller for ${"info" in r ? INFO_WORDS[r.info] : ""}`,
  SEND_CODE: (r) => `Send a one-time code to the phone registered on ${"account_id" in r ? r.account_id : ""}`,
  REQUEST_FREEZE: (r) => ("amount" in r ? `Ask for a freeze of ${r.amount.toLocaleString("en-US")} Tk on ${r.account_id}` : ""),
  CONFIRM_FREEZE: (r) => `Confirm freeze ${"freeze_id" in r ? r.freeze_id : ""}`,
  RELEASE_FREEZE: (r) => `Release freeze ${"freeze_id" in r ? r.freeze_id : ""}`,
  ESCALATE: (r) => ("amount" in r ? `Ask the duty manager to approve a freeze of ${r.amount.toLocaleString("en-US")} Tk` : ""),
  LIST_REQUESTS: () => "Ask the banks which freeze requests they received",
};

/** The bank a request goes to. Only that bank may read the step. Null when it goes to no single bank. */
const bankAsked = (ctx: CaseContext, request: ActionRequest) => {
  const account = "account_id" in request ? request.account_id
    : "freeze_id" in request ? ctx.freezes.find((f) => f.id === request.freeze_id)?.accountId : undefined;
  return account ? bankOf(account) : null;
};

/** Starts an action. Its result comes back later as an event, which wakes the case again. */
export async function act(ctx: CaseContext, request: ActionRequest, why: string, documents: string[] = [], renews: string | null = null) {
  const [action] = await db.insert(tables.actions)
    .values({ runId: ctx.run.id, caseId: ctx.case.id, type: request.type, request, renews }).returning();
  ctx.actions.push(action!);
  await ctx.step({
    kind: "ACTION", title: WORDS[request.type](request), detail: why, documents,
    bank: bankAsked(ctx, request),
    evidence: "evidence" in request ? request.evidence : [], data: { request },
  });
  await send(ctx, action!);
}

/** Sends an action, or sends it again under the same Idempotency-Key. */
export async function send(ctx: CaseContext, action: Action) {
  const save = async (change: Partial<Action>) => {
    Object.assign(action, change);
    await db.update(tables.actions).set(change).where(eq(tables.actions.id, action.id));
  };
  // If we stop while a freeze request is on its way, nobody knows its fate. Saying so first makes a restart check
  // with the banks instead of asking again.
  await save({ attempts: action.attempts + 1, ...(action.type === "REQUEST_FREEZE" ? { status: "UNKNOWN" as const } : {}) });
  try {
    const accepted = await ctx.city.act(ctx.case.cityCaseId, action.request as ActionRequest, action.id);
    const readyAt = new Date(accepted.ready_at);
    await save({ status: "SENT", cityActionId: accepted.action_id, readyAt });
    // The result event can get lost with us while we restart, so look for it ourselves a little later.
    await advanceSoon(ctx.run.id, ctx.case.id, realTimeOf(ctx.run, addMinutes(readyAt, 1)));
  } catch (error) {
    if (!(error instanceof CityError)) throw error;
    if (error.unknownOutcome) {
      await save({ status: "UNKNOWN" });
      await ctx.step({
        kind: "ERROR", title: "The bank didn't answer", detail: "The request may or may not have worked. We check before asking again.",
        data: { action: action.type },
      });
      await advanceSoon(ctx.run.id, ctx.case.id, new Date(Date.now() + 1000));
      return;
    }
    if (error.status === 503 || error.status === 429) {
      await save({ status: "NEW" });
      await ctx.step({ kind: "ERROR", title: "The bank is down", detail: "Nothing happened yet. We try again shortly.", data: { action: action.type } });
      await advanceSoon(ctx.run.id, ctx.case.id, new Date(Date.now() + 3000));
      return;
    }
    await save({ status: "FAILED", result: { status: "REJECTED", reason: error.code } });
    await ctx.step({ kind: "ERROR", title: `The request was refused: ${error.code}`, detail: error.message, data: { action: action.type } });
  }
}

const MAX_SENDS = 5;

/**
 * Deals with requests whose fate we don't know.
 * A second freeze could lock an innocent amount, so for freezes we first ask what the banks received.
 */
export async function settleUnknown(ctx: CaseContext): Promise<void> {
  for (const action of ctx.actions) {
    if (action.status === "NEW" && action.attempts < MAX_SENDS) await send(ctx, action);
    else if (action.status === "NEW") await finish(ctx, action, { status: "REJECTED", reason: "BANK_UNAVAILABLE" });
  }
  // A result we never heard about, because we were down when the city sent it.
  for (const action of ctx.actions) {
    if (action.status === "SENT" && action.readyAt && action.readyAt < ctx.now && action.cityActionId) {
      const { result } = await ctx.city.action(action.cityActionId);
      if (result) await finish(ctx, action, result);
    }
  }

  const unknown = ctx.actions.filter((a) => a.status === "UNKNOWN");
  for (const action of unknown.filter((a) => a.type !== "REQUEST_FREEZE")) {
    if (action.attempts < MAX_SENDS) await send(ctx, action);
    else await finish(ctx, action, { status: "REJECTED", reason: "NO_ANSWER" });
  }
  const freezes = unknown.filter((a) => a.type === "REQUEST_FREEZE");
  if (!freezes.length) return;

  const lastTry = Math.max(...freezes.map((a) => a.createdAt.getTime()));
  const lists = ctx.actions.filter((a) => a.type === "LIST_REQUESTS" && a.createdAt.getTime() > lastTry);
  const list = lists.at(-1);
  const askedSinceSend = lists.length >= Math.max(...freezes.map((a) => a.attempts));
  if (!list || (list.status === "DONE" && !askedSinceSend) || list.status === "FAILED") {
    await act(ctx, { type: "LIST_REQUESTS" }, "A freeze request got no answer. Asking again blindly could freeze the money twice.");
    return;
  }
  if (list.status !== "DONE") return;

  const received = notYetKnown(ctx, (list.result?.requests ?? []) as ListedRequest[]);
  for (const action of freezes) {
    const index = received.findIndex((r) => isSameRequest(ctx, action, r));
    const [match] = index >= 0 ? received.splice(index, 1) : [];
    if (!match) {
      if (action.attempts < MAX_SENDS) await send(ctx, action);
      else await finish(ctx, action, { status: "REJECTED", reason: "NO_ANSWER" });
    } else if (match.status === "PENDING") {
      await act(ctx, { type: "LIST_REQUESTS" }, "The bank did receive our request and is still working on it.");
      return;
    } else {
      await finish(ctx, action, match);
    }
  }
}

export type ListedRequest = { account_id: string; amount: number; basis: string; sent_at: string; status: string; freeze_id?: string; reason?: string };

/** An older request for the same sum may be listed too, so the time counts. Our clocks can differ by a moment. */
const isSameRequest = (ctx: CaseContext, action: Action, listed: ListedRequest) =>
  listed.account_id === action.request.account_id && listed.amount === action.request.amount && listed.basis === action.request.basis &&
  new Date(listed.sent_at) >= addMinutes(cityTimeOf(ctx.run, action.createdAt), -1);

/** Leaves out the listed requests whose answers we have or are waiting for, each once. */
export function notYetKnown(ctx: CaseContext, listed: ListedRequest[]) {
  const left = [...listed];
  const known = ctx.actions.filter((a) => a.type === "REQUEST_FREEZE" && (a.status === "DONE" || a.status === "SENT"));
  for (const action of known) {
    const byFreeze = left.findIndex((r) => r.freeze_id && r.freeze_id === action.result?.freeze_id);
    const index = byFreeze >= 0 ? byFreeze : left.findIndex((r) => isSameRequest(ctx, action, r) &&
      (action.status === "SENT" || r.status === "PENDING" || r.status === action.result?.status));
    if (index >= 0) left.splice(index, 1);
  }
  return left;
}

/**
 * Stores an action's result and turns an accepted freeze, confirmation or release into our own records.
 * The action is marked DONE last, so if we stop halfway, the repeat does all of it again. Every write here can be repeated.
 */
export async function finish(ctx: CaseContext, action: Action, result: Record<string, unknown>) {
  if (action.status === "DONE") return;
  const request = action.request as ActionRequest;
  const accepted = result.status === "ACCEPTED";

  if (request.type === "REQUEST_FREEZE" && accepted) {
    const bank = bankOf(request.account_id) as BankId;
    const route = (await policyFor(ctx.run.id, bank)).routes.find((r) => r.basis === request.basis);
    const temporary = result.kind === "TEMPORARY";
    const freeze = {
      runId: ctx.run.id, id: String(result.freeze_id), caseId: ctx.case.id, accountId: request.account_id, bank,
      amount: request.amount, kind: temporary ? "TEMPORARY" as const : "PERMANENT" as const, status: "ACTIVE" as const,
      basis: request.basis, evidence: request.evidence,
      expiresAt: temporary ? addMinutes(action.readyAt ?? ctx.now, route?.temporary?.minutes ?? 30) : null,
    };
    // A freeze we already know keeps its status: the city may have ended it in the meantime.
    const { status: _status, ...known } = freeze;
    const [stored] = await db.insert(tables.freezes).values(freeze)
      .onConflictDoUpdate({ target: [tables.freezes.runId, tables.freezes.id], set: known }).returning();
    upsertFreeze(ctx, stored!);
  }
  if (request.type === "CONFIRM_FREEZE" && accepted) {
    await changeFreeze(ctx, request.freeze_id, {
      kind: "PERMANENT", status: "ACTIVE", expiresAt: null, basis: request.basis, evidence: request.evidence,
    });
  }
  if (request.type === "ASK_CALLER") await storeAnswer(ctx, request.info, request.message_id, result as CallerAnswer);
  if (request.type === "RELEASE_FREEZE" && accepted) await changeFreeze(ctx, request.freeze_id, { status: "RELEASED" });

  await ctx.step({
    kind: "RESULT", title: resultTitle(request, result),
    bank: request.type === "ASK_CALLER" ? ((ctx.messages.find((m) => m.id === request.message_id) ?? ctx.messages[0]!).bank as BankId) : bankAsked(ctx, request),
    evidence: typeof result.evidence_id === "string" ? [result.evidence_id] : [],
    // The one-time code proves who is calling. It is checked in code and never kept in a readable trace.
    data: request.type === "SEND_CODE" ? { sent: true } : { result },
  });
  await db.update(tables.actions).set({ status: "DONE", result }).where(eq(tables.actions.id, action.id));
  Object.assign(action, { status: "DONE", result });
}

/** Keeps what a caller answered. It can be cited as evidence, and stays a claim. */
async function storeAnswer(ctx: CaseContext, info: CallerInfo, messageId: string | undefined, answer: CallerAnswer) {
  if (!answer.evidence_id) return;
  const statement = {
    runId: ctx.run.id, id: answer.evidence_id, caseId: ctx.case.id, messageId: messageId ?? ctx.messages[0]!.id, info,
    text: answer.text ?? "", files: answer.attachments ?? [], at: ctx.now,
  };
  await db.insert(tables.statements).values(statement).onConflictDoNothing();
  if (!ctx.statements.some((s) => s.id === statement.id)) ctx.statements.push(statement);
}

export const reasonWords = (reason: unknown) => String(reason ?? "no reason given").toLowerCase().replaceAll("_", " ");

function resultTitle(request: ActionRequest, result: Record<string, unknown>) {
  if (request.type === "ASK_CALLER") {
    return { AVAILABLE: `The caller answered: ${result.text}`, LATER: `The caller will send ${INFO_WORDS[request.info]} later` }[String(result.status)]
      ?? `The caller doesn't have ${INFO_WORDS[request.info]}`;
  }
  if (request.type === "WATCH_ACCOUNT") return `Watching ${request.account_id}`;
  if (request.type === "SEND_CODE") return "The code was sent";
  if (request.type === "LIST_REQUESTS") return "The banks listed the requests they received";
  return result.status === "REJECTED" || result.status === "REFUSED"
    ? `${WORDS[request.type](request)}: refused (${reasonWords(result.reason)})`
    : `${WORDS[request.type](request)}: accepted`;
}

function upsertFreeze(ctx: CaseContext, freeze: CaseContext["freezes"][number]) {
  const index = ctx.freezes.findIndex((f) => f.id === freeze.id);
  if (index >= 0) ctx.freezes[index] = freeze;
  else ctx.freezes.push(freeze);
}

export async function changeFreeze(ctx: CaseContext, id: string, change: Partial<typeof tables.freezes.$inferInsert>) {
  await db.update(tables.freezes).set(change).where(and(eq(tables.freezes.runId, ctx.run.id), eq(tables.freezes.id, id)));
  const freeze = ctx.freezes.find((f) => f.id === id);
  if (freeze) Object.assign(freeze, change);
}

export const isPending = (action: Action) => action.status === "NEW" || action.status === "SENT" || action.status === "UNKNOWN";

/** Our question to the person who speaks for this case. What we asked a relative before the victim wrote doesn't count. */
export const asked = (ctx: CaseContext, info: CallerInfo) => {
  const { id } = speaker(ctx);
  return ctx.actions.find((a) => a.type === "ASK_CALLER" && a.request.info === info && (a.request.message_id ?? ctx.messages[0]!.id) === id);
};

/** What this pass is asking right now. Two accounts worked on side by side may need the same answer. */
const asking = new WeakMap<CaseContext, Set<CallerInfo>>();

/** Asks the caller for things we haven't asked for yet. */
export async function askFor(ctx: CaseContext, infos: CallerInfo[], why: string) {
  const already = asking.get(ctx) ?? new Set();
  asking.set(ctx, already);
  const open = infos.filter((info) => !asked(ctx, info) && !already.has(info));
  for (const info of open) already.add(info);
  await Promise.all(open.map((info) =>
    act(ctx, { type: "ASK_CALLER", info, message_id: speaker(ctx).id }, why)));
}

/** True when the caller said they would send one of these later, and has not yet. */
export const promised = (ctx: CaseContext, infos: CallerInfo[]) =>
  infos.some((info) => asked(ctx, info)?.result?.status === "LATER" && !ctx.statements.some((s) => s.info === info));

/** True while an answer to one of these may still arrive soon. "LATER" answers don't hold a case up. */
export const waitingFor = (ctx: CaseContext, infos: CallerInfo[]) =>
  infos.some((info) => { const action = asked(ctx, info); return action && isPending(action); });
