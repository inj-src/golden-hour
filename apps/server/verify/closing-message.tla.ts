/**
 * Can someone who doesn't own the account be told details of its case?
 * Stands for: `closeWhenDone` and `closeCase` in the case's lane, and `joinCase`, which runs in the same
 * lane, so it waits while the closing text is being written (that takes the LLM several seconds).
 * The city sends the closing message to everyone whose message is in the case at that moment.
 */
let strangerInCase = false;
let caseClosed = false;
let draft: "NONE" | "WITH_DETAILS" | "WITHOUT_DETAILS" = "NONE";
let strangerToldDetails = false;

/** `ownsReport(ctx)`, decided from the messages that were loaded when the pass began. */
export const passWritesClosingText = () => {
  if (caseClosed || draft !== "NONE") return;
  draft = strangerInCase ? "WITHOUT_DETAILS" : "WITH_DETAILS";
};
/** `joinCase`: a message that names the same transfer is added to the open case, never in the middle of a pass. */
export const strangerJoins = () => {
  if (caseClosed || strangerInCase || draft !== "NONE") return;
  strangerInCase = true;
};
export const passCloses = () => {
  if (caseClosed || draft === "NONE") return;
  caseClosed = true;
  if (strangerInCase && draft === "WITH_DETAILS") strangerToldDetails = true;
};

export const detailsOnlyToOwners = () => !strangerToldDetails;
