import type { tables } from "../db.ts";

type Run = typeof tables.runs.$inferSelect;

/** What the city's clock shows now. */
export function cityNow(run: Run): Date {
  if (!run.startsAt || !run.realStart) return run.startsAt ?? new Date();
  const minutes = (Date.now() - run.realStart.getTime()) / 1000 / run.secondsPerMinute;
  const now = run.startsAt.getTime() + minutes * 60_000;
  return new Date(run.endsAt ? Math.min(now, run.endsAt.getTime()) : now);
}

/** What the city's clock showed at a real moment. */
export function cityTimeOf(run: Run, real: Date): Date {
  if (!run.startsAt || !run.realStart) return real;
  return new Date(run.startsAt.getTime() + ((real.getTime() - run.realStart.getTime()) / run.secondsPerMinute / 1000) * 60_000);
}

/** The real moment at which the city's clock will show `cityTime`. */
export function realTimeOf(run: Run, cityTime: Date): Date {
  if (!run.startsAt || !run.realStart) return new Date();
  const minutes = (cityTime.getTime() - run.startsAt.getTime()) / 60_000;
  return new Date(run.realStart.getTime() + minutes * run.secondsPerMinute * 1000);
}

/** Closing a case takes a few lookups and one more text, so no other LLM call may run into that time. */
const TIME_TO_CLOSE_MS = 15_000;

/** How long an LLM call may take before it would cost us the closing of the case. */
export const timeToThink = (run: Run) => (run.endsAt ? realTimeOf(run, run.endsAt).getTime() - Date.now() - TIME_TO_CLOSE_MS : Infinity);

export const addMinutes = (time: Date, minutes: number) => new Date(time.getTime() + minutes * 60_000);
export const minutesBetween = (from: Date | string, to: Date | string) =>
  (new Date(to).getTime() - new Date(from).getTime()) / 60_000;
