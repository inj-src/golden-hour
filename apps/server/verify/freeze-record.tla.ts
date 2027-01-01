/**
 * Does our record of a freeze always end up the same as the bank's?
 * Stands for: `finish` (src/cases/actions.ts), which runs in the case's lane, and the FREEZE_LAPSED and RULE_CHANGE
 * events (src/cases/news.ts), which run in lanes of their own, so in any order.
 * A crash can fall between any two database writes. The queue then runs the job again.
 */
type Status = "NONE" | "ACTIVE" | "LAPSED" | "UNDER_REVIEW";
type Job = "WAITING" | "QUEUED" | "FREEZE_STORED" | "HANDLED";

let atBank: Status = "NONE";
let ours: Status = "NONE";
let actionDone = false;
let result: Job = "WAITING";
let lapse: Job = "WAITING";
let review: Job = "WAITING";

export const bankAcceptsFreeze = () => {
  if (atBank !== "NONE") return;
  atBank = "ACTIVE";
  result = "QUEUED";
};
export const bankEndsFreeze = () => {
  if (atBank !== "ACTIVE") return;
  atBank = "LAPSED";
  lapse = "QUEUED";
};
export const bankChangesRule = () => {
  if (atBank !== "ACTIVE") return;
  atBank = "UNDER_REVIEW";
  review = "QUEUED";
};

/** `finish`, first write: the freeze. If we know it already, its status stays. A repeat of a DONE action returns here. */
export const finishStoresFreeze = () => {
  if (result !== "QUEUED") return;
  if (actionDone) result = "HANDLED";
  else {
    if (ours === "NONE") ours = "ACTIVE";
    result = "FREEZE_STORED";
  }
};
/** `finish`, last write: the action is DONE. */
export const finishMarksActionDone = () => {
  if (result !== "FREEZE_STORED") return;
  actionDone = true;
  result = "HANDLED";
};
/** `updateFreeze`: news about a freeze we don't know waits while an answer from that bank is still open. */
const mustWait = () => ours === "NONE" && !actionDone;
export const handleLapse = () => {
  if (lapse !== "QUEUED" || mustWait()) return;
  if (ours !== "NONE") ours = "LAPSED";
  lapse = "HANDLED";
};
export const handleRuleChange = () => {
  if (review !== "QUEUED" || mustWait()) return;
  if (ours !== "NONE") ours = "UNDER_REVIEW";
  review = "HANDLED";
};
export const serverRestarts = () => {
  if (result === "FREEZE_STORED") result = "QUEUED";
};

const settled = () => [result, lapse, review].every((job) => job === "WAITING" || job === "HANDLED");

export const neverForgetsAFreeze = () => !(settled() && atBank !== "NONE" && ours === "NONE");
export const knowsWhenAFreezeEnded = () => !(settled() && atBank === "LAPSED" && ours === "ACTIVE");
export const knowsWhenAFreezeIsUnderReview = () => !(settled() && atBank === "UNDER_REVIEW" && ours === "ACTIVE");
