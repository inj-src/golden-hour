/**
 * Do we ever freeze more on one account than the stolen money on it?
 * Stands for: `freezeAccount`, `covered` and the renewal in `maintainFreezes` (src/cases/freezing.ts).
 * One unit is one payment of the same size. Left out: request limits, refusals, and the account's balance.
 */
type Freeze = { amount: number; status: "ACTIVE" | "LAPSED" };
/** `renews` is the place of the freeze it prolongs, or -1. */
type Request = { amount: number; status: "SENT" | "DONE"; renews: number };

let stolenHere = 1;
let freezes: Freeze[] = [];
let requests: Request[] = [];

const isHeld = (place: number) => place >= 0 && freezes[place].status === "ACTIVE";

/** Copied from `covered`, with temporary freezes only. */
const covered = () => {
  const held = freezes.filter((f) => f.status === "ACTIVE");
  const asking = requests.filter((r) => r.status === "SENT").filter((r) => !isHeld(r.renews));
  return held.reduce((sum, f) => sum + f.amount, 0) + asking.reduce((sum, r) => sum + r.amount, 0);
};

/** A second stolen payment of the same size reaches the account. */
export const moreStolenMoneyArrives = () => {
  if (stolenHere < 2) stolenHere += 1;
};

/** One pass over the case: `freezeAccount` asks for whatever isn't covered yet. */
export const passAsksForFreeze = () => {
  const target = stolenHere - covered();
  if (target < 1 || requests.length >= 4) return;
  requests = [...requests, { amount: target, status: "SENT", renews: -1 }];
};

/** `maintainFreezes` renews a temporary freeze unless its renewal is already out. */
export const passRenews = (place: 0 | 1) => {
  if (place >= freezes.length || !isHeld(place) || requests.length >= 4) return;
  if (requests.some((r) => r.status === "SENT" && r.renews === place)) return;
  requests = [...requests, { amount: freezes[place].amount, status: "SENT", renews: place }];
};

/** A temporary freeze ends before its renewal is answered. */
export const freezeEnds = (place: 0 | 1) => {
  if (place >= freezes.length || !isHeld(place)) return;
  freezes = freezes.map((f, i) => (i === place ? { ...f, status: "LAPSED" as const } : f));
};

/** The bank answers the oldest request. A renewal of a live freeze extends it; anything else is a new freeze. */
export const bankAccepts = () => {
  const index = requests.findIndex((r) => r.status === "SENT");
  if (index < 0) return;
  const request = requests[index];
  requests = requests.map((r, i) => (i === index ? { ...r, status: "DONE" as const } : r));
  if (!isHeld(request.renews)) freezes = [...freezes, { amount: request.amount, status: "ACTIVE" }];
};

export const neverFreezesInnocentMoney = () =>
  freezes.filter((f) => f.status === "ACTIVE").reduce((sum, f) => sum + f.amount, 0) <= stolenHere;
