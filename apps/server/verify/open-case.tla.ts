/**
 * Does every reported theft get worked on, even if we restart while opening its case?
 * Stands for: `sortMessage` and `openCase` (src/cases/intake.ts). Each step is one write or one call.
 */
let job: "QUEUED" | "RUNNING" | "DONE" = "QUEUED";
let step: "START" | "OPENED_AT_CITY" | "CASE_STORED" | "MESSAGE_LINKED" = "START";
let messageHasCase = false;
let markedDuplicate = false;
let caseIsQueued = false;
/** Somebody else already reported this theft. */
let isDuplicate: boolean;

export const startSorting = () => {
  if (job !== "QUEUED") return;
  // `if (message.caseId) return advanceSoon(...)`
  if (messageHasCase) {
    caseIsQueued = true;
    job = "DONE";
  } else {
    job = "RUNNING";
    step = "START";
  }
};
export const openAtCity = () => {
  if (job === "RUNNING" && step === "START") step = "OPENED_AT_CITY";
};
/** The case is stored together with what it duplicates. */
export const storeCase = () => {
  if (job !== "RUNNING" || step !== "OPENED_AT_CITY") return;
  markedDuplicate = isDuplicate;
  step = "CASE_STORED";
};
export const linkMessage = () => {
  if (job !== "RUNNING" || step !== "CASE_STORED") return;
  messageHasCase = true;
  step = "MESSAGE_LINKED";
};
export const queueCase = () => {
  if (job !== "RUNNING" || step !== "MESSAGE_LINKED") return;
  caseIsQueued = true;
  job = "DONE";
};
/** A crash, or any error after which the queue tries the job again. */
export const serverRestarts = () => {
  if (job === "RUNNING") job = "QUEUED";
};

export const everyCaseGetsWorkedOn = () => job !== "DONE" || caseIsQueued;
export const duplicatesAreMarked = () => job !== "DONE" || markedDuplicate === isDuplicate;
