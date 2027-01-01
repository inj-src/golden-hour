import { and, asc, eq } from "@golden/db";
import type { BankId } from "@golden/shared";
import { cityFor, CityError } from "../city/client.ts";
import { db, tables } from "../db.ts";
import { cityNow, timeToThink } from "../engine/clock.ts";
import { enqueue } from "../engine/queue.ts";
import { getRun, type Run } from "../engine/runs.ts";
import { recordStep } from "../engine/steps.ts";
import { readByKeywords } from "../llm/keywords.ts";
import type { Reading } from "../llm/understand.ts";
import { log } from "../log.ts";
import { answerMessage } from "./answers.ts";
import { accountsToSearch, claimedTransfers, readMessage, resolveTransfers } from "./claims.ts";
import { type Case, type CaseState, advanceSoon, concernBank, handledBy, type Message, reportStands } from "./context.ts";

const messageKey = (runId: string, id: string) => and(eq(tables.messages.runId, runId), eq(tables.messages.id, id));

async function getMessage(runId: string, id: string) {
  const [message] = await db.select().from(tables.messages).where(messageKey(runId, id));
  if (!message) throw new Error(`No message ${id}`);
  return message as Message;
}

const TRIES_TO_READ = 4;

/** Reads a new message. Messages are read side by side, then sorted into cases one at a time. */
export async function readNewMessage(runId: string, messageId: string, attempt = 1) {
  const run = await getRun(runId);
  const message = await getMessage(runId, messageId);
  try {
    if (!message.reading) await readMessage({ runId, city: cityFor(run.cityRunId), message, statements: [], withinMs: timeToThink(run) });
  } catch (error) {
    // A theft can't wait for the LLM. With a transfer's id we can already start from the records, and with a sum too once
    // a second try has failed: one slow call must not decide what a message is. Anything else is tried a few times, and
    // then sorted by its words, so that nobody is left without an answer.
    const reading = readByKeywords(message);
    const canStart = message.transferRef !== null || (attempt > 1 && reading.intent === "THEFT_REPORT" && reading.amounts.length > 0);
    if (!canStart && attempt < TRIES_TO_READ && timeToThink(run) > 0) throw error;
    log.error("sorting a message without the LLM", error, { message: messageId });
    await db.update(tables.messages).set({ reading }).where(messageKey(runId, messageId));
  }
  await enqueue({ lane: `intake:${runId}`, kind: "sort", runId, payload: { messageId } });
}

/** Decides what a message needs: a place in a case we have, a new case, or just a reply. */
export async function sortMessage(runId: string, messageId: string) {
  const run = await getRun(runId);
  const message = await getMessage(runId, messageId);
  // We stopped after giving this message a case. Another look at the case costs nothing and makes sure it is worked on.
  if (message.caseId) return advanceSoon(runId, message.caseId);
  if (message.repliedAt) return;
  const { reading } = message;
  const city = cityFor(run.cityRunId);

  const intent = reading?.intent ?? "THEFT_REPORT";
  const own = new Set(message.customerAccounts);
  const aboutOthers = reading !== null && (!reading.aboutOwnAccount || reading.accounts.some((id) => !own.has(id)));

  if (intent === "THEFT_REPORT") {
    const { known, whole } = await matchingCase(run, message, reading);
    // Keywords can't tell a relative from the owner, so then only someone with the robbed account may join its case.
    const mayJoin = reading?.aboutOwnAccount !== false && (!reading?.byKeywords || (!!known?.victimAccount && own.has(known.victimAccount)));
    if (known && known.status === "OPEN" && mayJoin) {
      // In the case's own lane, so nobody can join while its closing message is being written for those already in it.
      return enqueue({ lane: `case:${known.id}`, kind: "join", runId, payload: { caseId: known.id, messageId } });
    }
    // Someone else's report of a theft we already handle gets its own short answer, so that nothing
    // about the owner's case can reach them (City Notice 2).
    return advanceSoon(runId, await openCase(run, message, "THEFT", reading, known && whole ? { duplicateOf: known.id } : {}));
  }
  if (intent === "RELEASE_REQUEST") return advanceSoon(runId, await openCase(run, message, "RELEASE", reading));
  if (intent === "ACCOUNT_QUESTION" && aboutOthers) return advanceSoon(runId, await openCase(run, message, "QUESTION", reading));

  // In the message's own lane, so that a theft report behind a question doesn't wait for its answer.
  return enqueue({ lane: `message:${runId}:${messageId}`, kind: "answer", runId, payload: { messageId } });
}

/** Writes and sends the reply to a message that needs no case. */
export async function answerWithoutCase(runId: string, messageId: string) {
  const run = await getRun(runId);
  const message = await getMessage(runId, messageId);
  if (message.repliedAt) return;
  const { reading } = message;
  const city = cityFor(run.cityRunId);
  const { reply, sources } = message.reply ? { reply: message.reply, sources: [] } : await answerMessage(run, city, message, reading!);
  // Stored first, so a repeat after a restart sends the same words and not a second opinion.
  await db.update(tables.messages).set({ reply }).where(messageKey(runId, messageId));
  await city.reply(message.id, reply);
  await db.update(tables.messages).set({ repliedAt: cityNow(run) }).where(messageKey(runId, messageId));
  await recordStep(run, { messageId }, {
    kind: "DECISION", bank: message.bank as BankId, title: "Answered without opening a case", detail: reading!.summary, documents: sources.filter((id) => /^[A-Z]{2}-/.test(id)),
    data: { intent: reading!.intent, sources },
  });
}

/**
 * A case about the same theft: the same transfer, or the same victim and amount. `whole` is false when the message
 * also names stolen transfers that no case handles yet.
 */
async function matchingCase(run: Run, message: Message, reading: Reading | null): Promise<{ known?: Case; whole: boolean }> {
  const { transfers } = await resolveTransfers({
    city: cityFor(run.cityRunId), accounts: accountsToSearch(message, reading, run.connectedBanks), stated: claimedTransfers(message, []), reading, now: cityNow(run),
    connectedBanks: run.connectedBanks, forSomeoneElse: reading?.aboutOwnAccount === false,
  });
  const handled = await handledBy(run.id, transfers.map((t) => t.ref));
  const covering = [...handled.values()];
  if (transfers.length) return { known: covering.find((c) => c.status === "OPEN") ?? covering[0], whole: handled.size === transfers.length };

  const candidates = await db.select({ found: tables.cases, victim: tables.messages }).from(tables.cases)
    .innerJoin(tables.messages, eq(tables.messages.caseId, tables.cases.id))
    .where(and(eq(tables.cases.runId, run.id), eq(tables.cases.kind, "THEFT"), reportStands)).orderBy(asc(tables.cases.createdAt));
  const sameAmount = (found: Case, victim: Message) => {
    const known = [found.reportedAmount, ...(victim.reading?.amounts ?? [])].filter((a) => a !== null);
    return !reading?.amounts.length || !known.length || reading.amounts.some((a) => known.includes(a));
  };
  const same = candidates.find(({ found, victim: row }) => {
    const victim = row as Message;
    const sameVictim = victim.customerId === message.customerId || sameName(reading?.otherPerson, victim.customerName) ||
      (reading?.accounts ?? []).some((id) => victim.customerAccounts.includes(id));
    return sameVictim && sameAmount(found, victim);
  });
  // The same customer can be robbed twice. Without an amount, a new message isn't about a case that is over.
  const vague = same?.found.status === "CLOSED" && !reading?.amounts.length && reading?.aboutOwnAccount !== false;
  return { known: same?.found, whole: !vague };
}

/** "Rahima Khatun", "rahima khatun (amma)" and "Mrs Rahima Khatun" are one person; a shared surname isn't enough. */
export function sameName(said: string | null | undefined, real: string) {
  const words = (name: string) => name.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
  const spoken = new Set(words(said ?? ""));
  const needed = words(real);
  return needed.length > 1 && needed.every((word) => spoken.has(word));
}

async function openCase(run: Run, message: Message, kind: Case["kind"], reading: Reading | null, known: CaseState = {}) {
  // No number of answers equals -1, so the case reads the caller again until the LLM has understood them.
  const state = reading?.byKeywords ? { ...known, statementsRead: -1 } : known;
  const city = cityFor(run.cityRunId);
  let cityCaseId: string;
  try {
    cityCaseId = (await city.openCase([message.id])).case_id;
  } catch (error) {
    // We opened it, then stopped before writing that down. The city's answer names the case.
    const named = error instanceof CityError && error.code === "MESSAGE_IN_CASE" ? error.message.match(/K-\d+/)?.[0] : undefined;
    if (!named) throw error;
    cityCaseId = named;
  }
  const [opened] = await db.insert(tables.cases)
    .values({ runId: run.id, cityCaseId, kind, state, openedAt: cityNow(run), urgent: kind === "THEFT" })
    .onConflictDoUpdate({ target: [tables.cases.runId, tables.cases.cityCaseId], set: { kind, state } }).returning();
  await concernBank(opened!.id, message.bank, "CUSTOMER");
  await recordStep(run, { caseId: opened!.id, messageId: message.id }, {
    kind: "EVENT", bank: message.bank as BankId, title: `${message.customerName} wrote to ${message.bank}`, detail: message.text, evidence: [message.id],
    data: { files: message.attachments.map((f) => f.name), transferRef: message.transferRef },
  });
  if (reading) {
    await recordStep(run, { caseId: opened!.id, messageId: message.id }, {
      kind: reading.byKeywords ? "DECISION" : "LLM", bank: message.bank as BankId, title: `Understood as: ${{ THEFT: "a theft report", RELEASE: "a request to release frozen money", QUESTION: "a question about someone else's account" }[kind]}`,
      detail: reading.summary, evidence: [message.id],
      data: { amounts: reading.amounts, transferRefs: reading.transferRefs, story: reading.story, aboutOwnAccount: reading.aboutOwnAccount, files: reading.files },
    });
  }
  // Last, because a message that has a case is never sorted again.
  await db.update(tables.messages).set({ caseId: opened!.id }).where(messageKey(run.id, message.id));
  return opened!.id;
}

/** Adds a message to a case we have. Runs in the case's lane, so the case can't be closing at the same time. */
export async function joinCase(runId: string, messageId: string, caseId: string) {
  const run = await getRun(runId);
  const message = await getMessage(runId, messageId);
  if (message.caseId) return advanceSoon(runId, message.caseId);
  const [known] = await db.select().from(tables.cases).where(eq(tables.cases.id, caseId));
  // It closed while the message waited. Sorting again opens a new case for it.
  if (known!.status === "CLOSED") return enqueue({ lane: `intake:${runId}`, kind: "sort", runId, payload: { messageId } });
  try {
    await cityFor(run.cityRunId).addMessage(known!.cityCaseId, message.id);
  } catch (error) {
    if (!(error instanceof CityError && error.code === "MESSAGE_IN_CASE")) throw error;
  }
  await db.update(tables.messages).set({ caseId }).where(messageKey(run.id, message.id));
  await concernBank(caseId, message.bank, "CUSTOMER");
  await recordStep(run, { caseId, messageId: message.id }, {
    kind: "EVENT", bank: message.bank as BankId, title: `${message.customerName} wrote again about the same theft`, detail: message.text, evidence: [message.id],
  });
  await advanceSoon(run.id, caseId);
}

