import { z } from "zod";
import type { CityEvent } from "./types.ts";

const id = z.string().min(1);
const attachments = z.array(z.looseObject({ id, name: z.string() })).nullish().transform((files) => files ?? []);
const time = z.string().refine((text) => !Number.isNaN(Date.parse(text)), "not a time");

const envelope = z.looseObject({ run_id: id, n: z.number().int().min(0).max(2 ** 31 - 1), kind: id, at: time });

/** Only what we can't work without. Anything else the city adds passes through untouched. */
const KINDS: Record<string, z.ZodType> = {
  BANK_JOINED: z.looseObject({ bank: id, token: id }),
  RUN_STARTED: z.looseObject({ starts_at: time, ends_at: time, seconds_per_minute: z.number().positive() }),
  MESSAGE: z.looseObject({
    id, bank: id, text: z.string(), attachments,
    customer: z.looseObject({ id, name: z.string(), accounts: z.array(z.string()).nullish().transform((ids) => ids ?? []) }),
  }),
  ACTION_RESULT: z.looseObject({ action_id: id, result: z.looseObject({}) }),
  CALLER_UPDATE: z.looseObject({ message_id: id, info: id, evidence_id: id, text: z.string(), attachments }),
  TRANSFER_SEEN: z.looseObject({ action_id: id, account_id: id, transfer: z.looseObject({ ref: id, amount: z.number(), dir: id }) }),
  FREEZE_LAPSED: z.looseObject({ freeze_id: id, account_id: id, amount: z.number() }),
  RULE_CHANGE: z.looseObject({ bank: id, document: z.looseObject({ id }) }),
};

/**
 * Checks an event before we say 200 to it, because after that nobody sends it again. A kind we don't know is kept:
 * it does nothing, but it still counts as received. On a fault, `fault` names the field.
 */
export function readEvent(raw: unknown): { event: CityEvent } | { fault: string } {
  const outer = envelope.safeParse(raw);
  const inner = outer.success && Object.hasOwn(KINDS, outer.data.kind) ? KINDS[outer.data.kind]!.safeParse(raw) : outer;
  if (inner.success) return { event: inner.data as CityEvent };
  return { fault: inner.error!.issues.map((issue) => issue.path.join(".") || "body").join(", ") };
}
