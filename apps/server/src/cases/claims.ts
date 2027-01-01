import type { City } from "../city/client.ts";
import { CityError } from "../city/client.ts";
import type { AccountTransfer, CityFile, Transfer } from "../city/types.ts";
import { db, tables } from "../db.ts";
import { and, eq } from "@golden/db";
import { bankOf } from "@golden/shared";
import { minutesBetween } from "../engine/clock.ts";
import { type Answer, type Reading, readCaller } from "../llm/understand.ts";
import { LARGE_PAYMENT, TONIGHT_MINUTES } from "./assess.ts";
import type { CaseContext, Message, Statement } from "./context.ts";

const TRANSFER_ID = /TX-\d+/g;
/** The crew empties an account in one burst. Payments further apart than this are a different story. */
const BURST_MINUTES = 30;

const idsIn = (text: string) => text.match(TRANSFER_ID) ?? [];

/** A relative who names the victim's account speaks about that one, not about their own (City Notice 2). */
export function accountsToSearch(message: Message, reading: Reading | null, connectedBanks: string[]) {
  if (reading?.aboutOwnAccount === false && reading.accounts.length) return reading.accounts;
  if (message.customerAccounts.length) return message.customerAccounts;
  // The login shows no accounts at banks that aren't connected, so there we go by what the caller says.
  return (reading?.accounts ?? []).filter((id) => !connectedBanks.includes(bankOf(id) ?? ""));
}

/** Every transfer id the caller has given us, in words, in the login event or in a file. */
export function claimedTransfers(message: Message, statements: Statement[]): string[] {
  const reading = message.reading;
  return [...new Set([
    ...(message.transferRef ? [message.transferRef] : []),
    ...idsIn(message.text),
    ...statements.filter((s) => s.messageId === message.id).flatMap((s) => idsIn(s.text)),
    ...(reading?.transferRefs ?? []),
    ...(reading?.files ?? []).flatMap((f) => f.transferRefs),
  ])];
}

/** Null only if the city says there is no such thing. A bank that is down must not look like "nothing found". */
export const orNull = <T>(lookup: Promise<T>): Promise<T | null> => lookup.catch((error) => {
  if (error instanceof CityError && error.status === 404) return null;
  throw error;
});

export const findTransfer = (city: City, ref: string) => orNull(city.transfer(ref));

/**
 * Finds the transfers a caller complains about in the records of `accounts`.
 * Stated ids come first. Then we look for what they described: one payment of a stated amount, or a burst
 * of payments to strangers that adds up to it. We never pick between two equally good matches.
 */
export async function resolveTransfers(input: {
  city: City; accounts: string[]; stated: string[]; reading: Reading | null; now: Date;
  /** The login lists only accounts at connected banks, so an account elsewhere can be the caller's own without our knowing. */
  connectedBanks: string[];
  /** The caller reports a theft from someone else's account, which City Notice 2 allows. */
  forSomeoneElse?: boolean;
  /** Transfers this case already found to be the caller's. They can come from several of their accounts. */
  confirmed?: string[];
}): Promise<{ transfers: Transfer[]; how: string }> {
  const { city, accounts, reading, now } = input;
  const own = new Set(accounts);
  const stated = (await Promise.all(input.stated.map((ref) => findTransfer(city, ref))))
    .filter((t) => t !== null && (input.forSomeoneElse || input.confirmed?.includes(t.ref) || own.has(t.from_account) || !input.connectedBanks.includes(t.from_bank))) as Transfer[];
  const claimed = Math.max(0, ...(reading?.amounts ?? []));
  const statedTotal = stated.reduce((sum, t) => sum + t.amount, 0);
  const wantsMore = claimed > statedTotal * 1.05 || (reading?.numberOfPayments ?? 1) > stated.length;
  if (stated.length && !wantsMore) return { transfers: stated, how: "The caller gave the transfer's id" };

  const strangers = (await Promise.all([...own].map((id) => paymentsToStrangers(city, id, now)))).flat();
  const anchor = stated[0];
  const burst = strangers.filter((t) => anchor
    ? t.account === anchor.from_account && Math.abs(minutesBetween(anchor.at, t.at)) <= BURST_MINUTES
    : true);
  const sameSum = strangers.filter((t) => t.amount === claimed);
  // "85 hajar" can be 84,500. We accept that only when nothing matches exactly.
  const exact = sameSum.length ? sameSum : strangers.filter((t) => Math.abs(t.amount - claimed) <= claimed * 0.05);
  const total = burst.reduce((sum, t) => sum + t.amount, 0);
  // Callers round: "60 hajar er moto". The burst has to come within 5% of it.
  const near = (sum: number) => sum > 0 && Math.abs(total - sum) <= sum * 0.05;
  const inOneGo = burst.length > 1 && spanOf(burst) <= BURST_MINUTES;
  const addsUp = inOneGo && near(claimed);
  // "Three payments of 20,000", or each sum by itself. A number of payments alone is too weak once the sums disagree.
  const payments = reading?.numberOfPayments ?? 1;
  const sums = [payments * claimed, (reading?.amounts ?? []).reduce((sum, a) => sum + a, 0)];
  const countFits = inOneGo && payments > 1 && burst.length === payments && (claimed === 0 || sums.some(near));

  let refs: string[] = [];
  let how = "";
  // Several payments that fit together say more than one of them that fits alone.
  const several = payments > 1 && (addsUp || countFits);
  if (!stated.length && exact.length === 1 && !several) {
    refs = [exact[0]!.ref];
    how = "The only payment of about that amount tonight to someone new";
  } else if (addsUp || countFits) {
    refs = burst.map((t) => t.ref);
    how = `${burst.length} payments to strangers within minutes add up to what the caller lost`;
  } else if (stated.length) {
    return { transfers: stated, how: "The caller gave the transfer's id; the rest of the amount matches nothing in the records" };
  }
  const found = await Promise.all([...new Set([...stated.map((t) => t.ref), ...refs])].map((ref) => findTransfer(city, ref)));
  return { transfers: found.filter((t) => t !== null), how };
}

const spanOf = (payments: { at: string }[]) => {
  const times = payments.map((t) => new Date(t.at).getTime());
  return (Math.max(...times) - Math.min(...times)) / 60_000;
};

async function paymentsToStrangers(city: City, account: string, now: Date) {
  const transfers = (await orNull(city.accountTransfers(account))) ?? [];
  const isTonight = (t: AccountTransfer) => minutesBetween(t.at, now) <= TONIGHT_MINUTES;
  const before = new Set(transfers.filter((t) => !isTonight(t)).map((t) => t.other));
  return transfers
    .filter((t) => t.dir === "OUT" && isTonight(t) && t.amount >= LARGE_PAYMENT && t.other_bank !== "CASH" && !(t.dealt_before ?? before.has(t.other)))
    .map((t) => ({ ...t, account }));
}

/** What the same customer wrote after their first message in this case. */
export const followUpsOf = (ctx: Pick<CaseContext, "messages">, first: Message) => ctx.messages.filter((m) => m.id !== first.id && m.customerId === first.customerId);

/** Reads (or reads again) what a caller said, with every answer and file so far. */
export async function readMessage(
  input: { runId: string; city: City; message: Message; followUps?: Message[]; statements: Statement[]; caseId?: string | null; withinMs?: number },
): Promise<Reading> {
  const { message, city } = input;
  const statements = input.statements.filter((s) => s.messageId === message.id);
  const followUps = input.followUps ?? [];
  const files = [message, ...followUps].flatMap((m) => m.attachments).concat(statements.flatMap((s) => s.files));
  const unique = [...new Map(files.map((f) => [f.id, f])).values()];
  const reading = await readCaller({
    text: [message.text, ...followUps.map((m) => m.text)].join("\n\nLater they wrote again:\n"), customerName: message.customerName, ownAccounts: message.customerAccounts,
    answers: statements.map((s) => ({ info: s.info as Answer["info"], text: s.text, evidenceId: s.id })),
    files: await Promise.all(unique.map(async (f) => ({ name: f.name, data: await city.file(f.url) }))),
    runId: input.runId, caseId: input.caseId, messageId: message.id, withinMs: input.withinMs,
  });
  await db.update(tables.messages).set({ reading })
    .where(and(eq(tables.messages.runId, input.runId), eq(tables.messages.id, message.id)));
  message.reading = reading;
  return reading;
}

/** The report must name a reported transfer, and the amount of the transfers it names. */
export function reportMatches(report: { transferRefs: string[]; amounts: number[] }, transfers: Transfer[]) {
  const named = transfers.filter((t) => report.transferRefs.includes(t.ref));
  const total = named.reduce((sum, t) => sum + t.amount, 0);
  return named.length > 0 && (report.amounts.includes(total) || named.every((t) => report.amounts.includes(t.amount)));
}

/** Police reports count only if they are about this theft, each only for the money it names: City and bank rules want both to match our records. */
export function policeReports(ctx: Pick<CaseContext, "messages" | "statements">, transfers: Transfer[]): { file: CityFile; covers: string[] }[] {
  return ctx.messages.flatMap((message) => {
    const files = [message, ...followUpsOf(ctx, message)].flatMap((m) => m.attachments)
      .concat(ctx.statements.filter((s) => s.messageId === message.id).flatMap((s) => s.files));
    return (message.reading?.files ?? []).filter((f) => f.kind === "POLICE_REPORT" && reportMatches(f, transfers)).flatMap((report) => {
      const file = files.find((f) => f.name === report.name);
      return file ? [{ file, covers: transfers.filter((t) => report.transferRefs.includes(t.ref)).map((t) => t.ref) }] : [];
    });
  });
}
