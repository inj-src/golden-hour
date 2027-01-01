/**
 * After the last event, has a pass over the case seen everything?
 * Stands for: `store`, `enqueue` with `collapse`, `claim`, `work` and `catchUp` (src/engine). Two events for one case.
 * A pass reads the database when it starts. Passes of one case never overlap (one lane).
 */
type EventState = "COMING" | "STORED" | "QUEUED" | "PASS_QUEUED" | "HANDLED";

let events: [EventState, EventState] = ["COMING", "COMING"];
let pass: "NONE" | "PENDING" | "RUNNING" | "RUNNING_AND_PENDING" | "GAVE_UP" = "NONE";
let loaded = 0;
let seen = 0;
let failures = 0;
const MAX_ATTEMPTS = 2;

const stored = () => events.filter((e) => e !== "COMING").length;
const set = (n: 0 | 1, state: EventState) => {
  events = n === 0 ? [state, events[1]] : [events[0], state];
};

export const storeEvent = (n: 0 | 1) => {
  if (events[n] === "COMING") set(n, "STORED");
};
export const queueEvent = (n: 0 | 1) => {
  if (events[n] === "STORED") set(n, "QUEUED");
};
/** The event's handler calls `advanceSoon`: a pending pass already covers it, a running one doesn't. */
export const eventQueuesPass = (n: 0 | 1) => {
  if (events[n] !== "QUEUED") return;
  if (pass === "NONE" || pass === "GAVE_UP") {
    pass = "PENDING";
    failures = 0;
  } else if (pass === "RUNNING") pass = "RUNNING_AND_PENDING";
  set(n, "PASS_QUEUED");
};
export const markEventHandled = (n: 0 | 1) => {
  if (events[n] === "PASS_QUEUED") set(n, "HANDLED");
};
export const passStarts = () => {
  if (pass !== "PENDING") return;
  pass = "RUNNING";
  loaded = stored();
};
export const passEnds = () => {
  if (pass !== "RUNNING" && pass !== "RUNNING_AND_PENDING") return;
  seen = loaded;
  failures = 0;
  pass = pass === "RUNNING" ? "NONE" : "PENDING";
};
export const passFails = () => {
  if (pass !== "RUNNING" && pass !== "RUNNING_AND_PENDING") return;
  failures += 1;
  if (pass === "RUNNING_AND_PENDING") failures = 0;
  pass = pass === "RUNNING" && failures >= MAX_ATTEMPTS ? "GAVE_UP" : "PENDING";
};
/** Running jobs go back in the queue, and `catchUp` queues every event that isn't handled. */
export const serverRestarts = () => {
  const redo = (e: EventState): EventState => (e === "STORED" || e === "PASS_QUEUED" ? "QUEUED" : e);
  events = [redo(events[0]), redo(events[1])];
  if (pass === "RUNNING" || pass === "RUNNING_AND_PENDING") pass = "PENDING";
};

const settled = () => events.every((e) => e === "HANDLED" || e === "COMING") && pass === "NONE";

/** A pass that failed too often in a row waits for the next event or the planned last call. That is on purpose. */
export const noEventIsOverlooked = () => !(settled() && seen < stored());
