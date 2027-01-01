/**
 * Can one freeze request lock the money twice when a bank doesn't answer, or when we restart?
 * Stands for: `send` and `settleUnknown` (src/cases/actions.ts). `bankKnowsKeys` is false for a bank that ignores our
 * Idempotency-Key, which the city's guide allows ("If the bank recognises a key it has already seen").
 */
let bankKnowsKeys: boolean;
let status: "NEW" | "SENDING" | "UNKNOWN" | "SENT" = "NEW";
let sends = 0;
let atBank = 0;
let list: "NONE" | "ASKED" | "SHOWS_IT" | "SHOWS_NOTHING" = "NONE";

const arrives = () => {
  if (atBank === 0 || !bankKnowsKeys) atBank += 1;
};
const startSending = () => {
  status = "SENDING";
  sends += 1;
};

/** `settleUnknown`: an action that is still NEW is sent. */
export const passSendsNew = () => {
  if (status === "NEW" && sends < 3) startSending();
};
export const bankAnswers = () => {
  if (status !== "SENDING") return;
  arrives();
  status = "SENT";
};
export const bankTimesOut = (worked: boolean) => {
  if (status !== "SENDING") return;
  if (worked) arrives();
  status = "UNKNOWN";
  list = "NONE";
};
/** 503: nothing happened. */
export const bankIsDown = () => {
  if (status === "SENDING") status = "NEW";
};
export const passAsksForList = () => {
  if (status === "UNKNOWN" && list === "NONE") list = "ASKED";
};
export const listArrives = () => {
  if (list === "ASKED") list = atBank > 0 ? "SHOWS_IT" : "SHOWS_NOTHING";
};
export const passReadsList = () => {
  if (status !== "UNKNOWN") return;
  if (list === "SHOWS_IT") status = "SENT";
  else if (list === "SHOWS_NOTHING" && sends < 3) startSending();
};
/** We stop while the request is on its way. The database says UNKNOWN, because `send` wrote that first. */
export const serverRestarts = (worked: boolean) => {
  if (status !== "SENDING") return;
  if (worked) arrives();
  status = "UNKNOWN";
  list = "NONE";
};

export const neverFreezesTwice = () => atBank <= 1;
