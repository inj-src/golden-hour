import { sql } from "@golden/db";
import { db, tables } from "../db.ts";
import { log, scrub } from "../log.ts";

type Job = { id: number; runId: string | null; lane: string; kind: string; payload: Record<string, unknown>; attempts: number };
export type Handler = (job: Job) => Promise<void>;

const CONCURRENCY = 16;
const MAX_ATTEMPTS = 6;
const IDLE_POLL_MS = 300;

const handlers = new Map<string, Handler>();
export const handle = (kind: string, handler: Handler) => void handlers.set(kind, handler);

let wake = () => {};

/**
 * Adds work. Jobs in one lane run one at a time, in order. A pending job with the same lane and kind
 * and an earlier or equal start time already covers a `collapse` job, so bursts of events cost one pass.
 */
export async function enqueue(job: {
  lane: string; kind: string; runId?: string; payload?: object; runAt?: Date; collapse?: boolean;
}, via: Pick<typeof db, "insert" | "execute"> = db) {
  const runAt = job.runAt ?? new Date();
  if (job.collapse) {
    const covered = await via.execute(sql`
      select 1 from jobs where lane = ${job.lane} and kind = ${job.kind} and status = 'PENDING'
      and run_at <= ${runAt.toISOString()} limit 1`);
    if (covered.rows.length) return;
  }
  await via.insert(tables.jobs).values({ ...job, payload: job.payload ?? {}, runAt });
  wake();
}

async function claim(): Promise<Job | undefined> {
  const { rows } = await db.execute(sql`
    update jobs set status = 'RUNNING', attempts = attempts + 1 where id = (
      select j.id from jobs j
      where j.status = 'PENDING' and j.run_at <= now()
        and not exists (select 1 from jobs r where r.lane = j.lane and r.status = 'RUNNING')
      order by j.run_at, j.id limit 1 for update skip locked)
    returning id, run_id as "runId", lane, kind, payload, attempts`);
  const row = rows[0] as (Omit<Job, "id"> & { id: string }) | undefined;
  return row && { ...row, id: Number(row.id) };
}

async function work(job: Job) {
  try {
    const handler = handlers.get(job.kind);
    if (!handler) throw new Error(`no handler for ${job.kind}`);
    await handler(job);
    await db.execute(sql`update jobs set status = 'DONE' where id = ${job.id}`);
  } catch (error) {
    log.error("job failed", error, { kind: job.kind, lane: job.lane, attempt: job.attempts });
    const reason = scrub(error instanceof Error ? error.message.slice(0, 500) : String(error));
    const gaveUp = job.attempts >= MAX_ATTEMPTS;
    const waitSeconds = Math.min(30, 2 ** job.attempts / 2);
    await db.execute(sql`
      update jobs set status = ${gaveUp ? "FAILED" : "PENDING"}, last_error = ${reason},
      run_at = now() + ${waitSeconds} * interval '1 second' where id = ${job.id}`);
  }
}

/**
 * One claimer hands out jobs, so two jobs of one lane can't be claimed together. This is why the
 * service runs as a single process; a second copy would need a lock per lane.
 */
export async function startWorkers() {
  // Whatever was running when we stopped is run again. Handlers are written to be repeatable.
  await db.execute(sql`update jobs set status = 'PENDING' where status = 'RUNNING'`);
  let running = 0;
  const loop = async () => {
    for (;;) {
      const woken = new Promise<void>((resolve) => (wake = resolve));
      try {
        while (running < CONCURRENCY) {
          const job = await claim();
          if (!job) break;
          running++;
          void work(job).catch((error) => log.error("job bookkeeping failed", error)).finally(() => {
            running--;
            wake();
          });
        }
      } catch (error) {
        log.error("queue can't reach the database", error);
      }
      await Promise.race([woken, new Promise((resolve) => setTimeout(resolve, IDLE_POLL_MS))]);
    }
  };
  void loop();
}
