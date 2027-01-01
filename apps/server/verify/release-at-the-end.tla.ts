/**
 * Is what we tell a customer about their frozen money true?
 * Stands for: `advanceRelease` and `finishRelease` (src/cases/release.ts) near the end of a run.
 */
let release: "NOT_ASKED" | "PENDING" | "ACCEPTED" = "NOT_ASKED";
let lastCall = false;
let lastMoment = false;
let told: "NOTHING" | "RELEASED" | "STAYS_FROZEN" | "ASKED_THE_BANK" = "NOTHING";

/** The records support the story, so the pass asks the bank to release the money. */
export const passAsksForRelease = () => {
  if (told === "NOTHING" && release === "NOT_ASKED") release = "PENDING";
};
export const bankReleases = () => {
  if (release === "PENDING") release = "ACCEPTED";
};
export const endOfRunComesNear = () => {
  lastCall = true;
};
export const noTimeIsLeft = () => {
  if (lastCall) lastMoment = true;
};
/** `waitsForAnswer` and then `finishRelease`. */
export const passCloses = () => {
  if (told !== "NOTHING" || release === "NOT_ASKED") return;
  if (release === "PENDING" && !lastMoment) return;
  told = release === "ACCEPTED" ? "RELEASED" : release === "PENDING" ? "ASKED_THE_BANK" : "STAYS_FROZEN";
};

export const tellsTheTruth = () => !(told === "STAYS_FROZEN" && release === "ACCEPTED");
