import { and, asc, desc, eq, inArray, isNull, sql } from "@golden/db";
import { cityFor } from "../city/client.ts";
import type { CityEvent } from "../city/types.ts";
import { config } from "../config.ts";
import { db, tables } from "../db.ts";
import { log } from "../log.ts";
import { minutesBetween } from "./clock.ts";
import { enqueue } from "./queue.ts";

export type Run = typeof tables.runs.$inferSelect;
const { runs, events } = tables;

export async function getRun(id: string): Promise<Run> {
  const [run] = await db.select().from(runs).where(eq(runs.id, id));
  if (!run) throw new Error(`No run ${id}`);
  return run;
}

/**
 * Finds the run an event belongs to. "R-1" comes back with every new Test Runner container, so an event
 * that contradicts one we already hold under the same number means a new run began under an old name.
 */
async function runOf(event: CityEvent, askedFor?: string): Promise<Run> {
  const [latest] = await db.select().from(runs)
    .where(and(eq(runs.cityUrl, config.CITY_URL), eq(runs.cityRunId, event.run_id)))
    .orderBy(desc(runs.createdAt)).limit(1);
  if (latest) {
    const [held] = await db.select().from(events).where(and(eq(events.runId, latest.id), eq(events.n, event.n)));
    const [{ last } = { last: 0 }] = await db.select({ last: sql<number>`coalesce(max(${events.n}), 0)` }).from(events).where(eq(events.runId, latest.id));
    if (belongs(event, { ended: latest.status === "ENDED", held: held && (held.payload as CityEvent), last, asked: latest.id === askedFor })) return latest;
  }
  const [created] = await db.insert(runs).values({ cityUrl: config.CITY_URL, cityRunId: event.run_id }).returning();
  return created!;
}

/** What a new run opens with. Only these can show that a run we think is still going was cut off and its name used again. */
const OPENING = ["BANK_JOINED", "RUN_STARTED"];

/**
 * An ended run still takes an event that was late, one with a number below its last, and any event it asked for while
 * catching up. A new run starts at 1.
 */
export function belongs(event: CityEvent, run: { ended: boolean; held?: CityEvent; last: number; asked?: boolean }) {
  if (run.held) {
    const same = run.held.kind === event.kind && fingerprint(run.held) === fingerprint(event);
    // The same number with other words, in the middle of a run: the first one counts, and this one is ignored as a repeat.
    return same || (!run.ended && !OPENING.includes(event.kind));
  }
  return !run.ended || run.asked || (event.n > 1 && event.n < run.last);
}

/** Sets our clock by the city's. The start can reach us late, when we were down or the first try failed. */
export async function setClock(run: Run) {
  if (!run.startsAt) return;
  const { at } = await cityFor(run.cityRunId).run();
  const gone = minutesBetween(run.startsAt, at) * run.secondsPerMinute * 1000;
  await db.update(runs).set({ realStart: new Date(Date.now() - gone) }).where(eq(runs.id, run.id));
}

const fingerprint = (event: CityEvent) =>
  event.kind === "BANK_JOINED" ? event.token : event.kind === "MESSAGE" ? event.id + event.text : event.at;

/** Events are stored one at a time, so two first events of a run can't create it twice. */
let intake = Promise.resolve();

/** Stores an event and plans the work. This is all that happens before we answer 200. */
export function receive(event: CityEvent, askedFor?: string): Promise<void> {
  const stored = intake.then(() => store(event, askedFor));
  intake = stored.catch(() => {});
  return stored;
}

async function store(event: CityEvent, askedFor?: string) {
  const run = await runOf(event, askedFor);
  // Before the event is stored: if we stop in between, the repeat does this again. After it, a repeat would be ignored.
  if (event.kind === "RUN_STARTED") {
    await db.update(runs).set({
      status: "RUNNING", startsAt: new Date(event.starts_at), endsAt: new Date(event.ends_at),
      secondsPerMinute: event.seconds_per_minute, realStart: new Date(),
    }).where(and(eq(runs.id, run.id), eq(runs.status, "JOINING")));
  }
  // The first event we ever see of a run is not its first: we began with an empty database. Ask for the rest.
  if (event.n > 1 && !(await db.select({ n: events.n }).from(events).where(eq(events.runId, run.id)).limit(1)).length) {
    catchUpWith(run).catch((error) => log.error("could not catch up", error, { run: run.cityRunId }));
  }
  // Together: a stored event without its job would be ignored when the city sends it again.
  const isNew = await db.transaction(async (tx) => {
    const inserted = await tx.insert(events)
      .values({ runId: run.id, n: event.n, kind: event.kind, at: new Date(event.at), payload: event })
      .onConflictDoNothing().returning();
    if (inserted.length) await enqueue({ lane: `event:${run.id}:${event.n}`, kind: "event", runId: run.id, payload: { n: event.n } }, tx);
    return inserted.length > 0;
  });
  if (!isNew) log.info("repeated event ignored", { run: event.run_id, n: event.n });
}

/**
 * Catches up after a restart: asks the city for everything we missed, and puts events that were stored
 * but never handled back in the queue.
 */
export async function catchUp() {
  const open = await db.select().from(runs)
    .where(and(eq(runs.cityUrl, config.CITY_URL), inArray(runs.status, ["JOINING", "RUNNING"])));
  for (const run of open) await catchUpWith(run);
}

async function catchUpWith(run: Run) {
  try {
    const [last] = await db.select({ n: sql<number>`coalesce(max(${events.n}), 0)` }).from(events).where(eq(events.runId, run.id));
    // Ask from the start: an event can be missing in the middle, and repeats cost nothing.
    const missed = await cityFor(run.cityRunId).inbox(0);
    for (const event of missed.events) await receive(event, run.id);
    await setClock(await getRun(run.id));
    log.info("caught up", { run: run.cityRunId, had: last?.n, now: missed.events.length });
  } catch (error) {
    log.error("could not catch up", error, { run: run.cityRunId });
  }
  const unhandled = await db.select({ n: events.n }).from(events)
    .where(and(eq(events.runId, run.id), isNull(events.handledAt))).orderBy(asc(events.n));
  for (const { n } of unhandled) {
    await enqueue({ lane: `event:${run.id}:${n}`, kind: "event", runId: run.id, payload: { n }, collapse: true });
  }
}
