import type { Signal, Verdict } from "@golden/shared";
import type { Account, AccountTransfer } from "../city/types.ts";
import { minutesBetween } from "../engine/clock.ts";

export type UsualActivity = { accountType: string; monthlyIn: number; largestPayment: number };

export type AccountFacts = {
  account: Account;
  transfers: AccountTransfer[];
  /** The stolen money's first arrival here. */
  arrival: { at: string; amount: number; stolen: number; from: string };
  usual?: UsualActivity;
  now: Date;
  /** Phones of the other accounts in the trail, by account id. */
  trailPhones: Map<string, string>;
};

export type Assessment = { verdict: Verdict; score: number; signals: Signal[] };

/**
 * How much each finding counts. Positive means suspicion, negative means an ordinary explanation.
 * No single finding can reach INVOLVED_AT alone: City Notice 3 says one sign proves nothing.
 */
const WEIGHTS = {
  strangerPaid: 1.5,
  knownSender: -3,
  passedOn: 2,
  cashedOut: 1,
  busierThanEver: 1.5,
  aboveUsualPayment: 1,
  severalStrangers: 1.5,
  sleepingAccount: 1,
  recentSim: 0.5,
  sharedPhone: 0.5,
  ordinaryBusiness: -3,
  workingAgent: -4,
  ordinaryAmount: -1,
} as const;

const INVOLVED_AT = 3;
const INNOCENT_AT = 0;
export const verdictOf = (score: number): Verdict => (score >= INVOLVED_AT ? "INVOLVED" : score <= INNOCENT_AT ? "INNOCENT" : "UNSURE");

/** Smaller payments say little about theft. */
export const LARGE_PAYMENT = 1000;
/** What counts as tonight, seen from now. */
export const TONIGHT_MINUTES = 12 * 60;
const QUICKLY_MINUTES = 60;
const SIM_IS_RECENT_MINUTES = 7 * 24 * 60;

const taka = (amount: number) => `${Math.round(amount).toLocaleString("en-US")} Tk`;
const average = (numbers: number[]) => (numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : 0);

export function assess(facts: AccountFacts): Assessment {
  const { account, transfers, arrival, usual, now } = facts;
  const signals: Signal[] = [];
  const add = (code: keyof typeof WEIGHTS, text: string) => signals.push({ code, weight: WEIGHTS[code], text });

  const isTonight = (t: AccountTransfer) => minutesBetween(t.at, now) <= TONIGHT_MINUTES;
  const tonight = transfers.filter(isTonight);
  const earlier = transfers.filter((t) => !isTonight(t));
  const dealtBefore = (t: AccountTransfer) => t.dealt_before ?? earlier.some((e) => e.other === t.other);
  const pastMonths = account.monthly.filter((m) => m.month < arrival.at.slice(0, 7));
  const monthlyIn = average(pastMonths.map((m) => m.in));
  const isBusiness = account.type === "BUSINESS";
  const isAgent = account.type === "AGENT";

  const arrived = tonight.find((t) => t.dir === "IN" && t.at === arrival.at && t.amount === arrival.amount);
  const senderKnown = arrived ? dealtBefore(arrived) : earlier.some((t) => t.other === arrival.from);
  if (senderKnown) add("knownSender", "The sender and this account have dealt with each other before");
  else add("strangerPaid", "The sender had never dealt with this account before tonight");

  const sentSoon = tonight.filter(
    (t) => t.dir === "OUT" && minutesBetween(arrival.at, t.at) >= 0 && minutesBetween(arrival.at, t.at) <= QUICKLY_MINUTES,
  );
  const sentToStrangers = sentSoon.filter((t) => t.other_bank === "CASH" || !dealtBefore(t));
  const passedOn = sentToStrangers.reduce((sum, t) => sum + t.amount, 0);
  if (passedOn >= arrival.stolen * 0.5 && !isAgent) {
    add("passedOn", `${taka(passedOn)} left within an hour of the stolen money arriving`);
  }
  if (sentSoon.some((t) => t.other_bank === "CASH" && t.amount >= arrival.stolen * 0.25) && !isAgent) {
    add("cashedOut", "Cash was taken out soon after the money arrived");
  }

  const inTonight = tonight.filter((t) => t.dir === "IN").reduce((sum, t) => sum + t.amount, 0);
  if (inTonight > Math.max(monthlyIn * 1.5, LARGE_PAYMENT) && !isAgent) {
    add("busierThanEver", `${taka(inTonight)} came in tonight; a usual month brings ${taka(monthlyIn)}`);
  }
  if (usual && arrival.amount > usual.largestPayment) {
    add("aboveUsualPayment", `${taka(arrival.amount)} is more than a ${account.type.toLowerCase()} account usually receives at once`);
  }

  // One buyer who pays in two parts is one person, and a payer we can't name may be one we counted already.
  const strangers = new Set(tonight.filter((t) => t.dir === "IN" && t.amount >= LARGE_PAYMENT && t.other_bank !== "CASH" && t.other && !dealtBefore(t)).map((t) => t.other));
  if (strangers.size >= 2 && !isAgent && !isBusiness) {
    add("severalStrangers", `${strangers.size} people paid this account for the first time tonight`);
  }

  const activeMonths = pastMonths.filter((m) => m.count > 0);
  const lastActive = activeMonths[0]?.month;
  const sleeping = !lastActive || monthsBetween(lastActive, arrival.at.slice(0, 7)) >= 3;
  if (sleeping) add("sleepingAccount", lastActive ? `Nothing happened on it since ${lastActive}` : "It has no earlier activity");

  if (account.sim_changed && minutesBetween(account.sim_changed, now) <= SIM_IS_RECENT_MINUTES) {
    add("recentSim", "The SIM on this account was changed in the last week");
  }
  const sharing = [...facts.trailPhones].find(([id, phone]) => id !== account.account_id && phone === account.phone);
  if (sharing) add("sharedPhone", `Its phone is also registered on ${sharing[0]}, which the money touched too`);

  if (isBusiness && activeMonths.length >= 3 && inTonight <= monthlyIn * 1.25 && arrival.amount <= monthlyIn) {
    add("ordinaryBusiness", `A business with a steady history of about ${taka(monthlyIn)} a month; this payment fits it`);
  }
  if (isAgent && activeMonths.length >= 3) {
    const flowsBothWays = average(pastMonths.map((m) => Math.min(m.in, m.out) / Math.max(m.in, m.out, 1))) > 0.6;
    if (flowsBothWays) add("workingAgent", "An agent's account with money moving both ways every month, as an agent's should");
  }
  if (usual && !sleeping && arrival.amount <= usual.largestPayment && inTonight <= monthlyIn) {
    add("ordinaryAmount", "The amount is ordinary for this kind of account");
  }

  const score = signals.reduce((sum, s) => sum + s.weight, 0);
  return { score, signals, verdict: verdictOf(score) };
}

/**
 * Being paid a large sum by a stranger also happens to someone who sells a laptop. These signs are about what the
 * account does, and only they may outweigh an innocent story.
 */
export const movesMoneyOn = (a: Assessment) => a.signals.some((s) => ["passedOn", "cashedOut", "severalStrangers"].includes(s.code));

function monthsBetween(from: string, to: string) {
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
  return index(to) - index(from);
}
