import { setTimeout as sleep } from "node:timers/promises";
import { config } from "../config.ts";
import type {
  Account, AccountTransfer, ActionRequest, CityDocument, CityEvent, CloseRequest, Transfer,
} from "./types.ts";

export class CityError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
  }
  /** The bank may or may not have done what we asked. */
  get unknownOutcome() {
    return this.status === 504 || this.status === 0;
  }
}

/** The city allows 10 requests a second per run. We space them out instead of running into 429s. */
const SPACING_MS = 112;
const nextSlot = new Map<string, number>();

async function waitForSlot(lane: string) {
  const now = Date.now();
  const slot = Math.max(now, nextSlot.get(lane) ?? 0);
  nextSlot.set(lane, slot + SPACING_MS);
  await sleep(slot - now);
}

const RETRIES = 4;

async function request(lane: string, path: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    await waitForSlot(lane);
    let response: Response;
    try {
      response = await fetch(config.CITY_URL + path, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${config.CITY_KEY}`, "content-type": "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      if (!init.method && attempt < RETRIES) {
        await sleep(250 * 2 ** attempt);
        continue;
      }
      throw new CityError(0, "NO_ANSWER", error instanceof Error ? error.message : "no answer");
    }
    if (response.ok) return response;

    // 429 and 503 mean "it did not happen", so anything can be sent again. Reads can always be repeated.
    const safeToRepeat = response.status === 429 || response.status === 503 || (!init.method && response.status >= 500);
    if (safeToRepeat && attempt < RETRIES) {
      await sleep(300 * 2 ** attempt);
      continue;
    }
    const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new CityError(response.status, body.error ?? "UNKNOWN", body.message ?? response.statusText);
  }
}

const read = async <T>(lane: string, path: string) => (await request(lane, path)).json() as Promise<T>;

const send = async <T>(lane: string, path: string, body: unknown, headers?: Record<string, string>) =>
  (await request(lane, path, { method: "POST", body: JSON.stringify(body), headers })).json() as Promise<T>;

export const library = {
  async documents() {
    const all: CityDocument[] = [];
    for (let path: string | null = "/v1/documents?limit=50"; path; ) {
      const page: { documents: CityDocument[]; next: string | null } = await read("library", path);
      all.push(...page.documents);
      path = page.next;
    }
    return all;
  },
  file: async (path: string) => new Uint8Array(await (await request("library", path)).arrayBuffer()),
};

/** The Byte City API for one run. */
export function cityFor(cityRunId: string) {
  const base = `/v1/runs/${cityRunId}`;
  const lane = cityRunId;
  return {
    connect: (bank: string, token: string) => send(lane, `${base}/banks/${bank}/connect`, { token }),
    run: () => read<{ at: string }>(lane, base),
    inbox: (after: number) => read<{ events: CityEvent[] }>(lane, `${base}/inbox?after=${after}`),
    transfer: (ref: string) => read<Transfer>(lane, `${base}/transfers/${ref}`),
    account: (id: string) => read<Account>(lane, `${base}/accounts/${id}`),
    accountTransfers: (id: string) =>
      read<{ transfers: AccountTransfer[] }>(lane, `${base}/accounts/${id}/transfers`).then((r) => r.transfers),
    action: (id: string) =>
      read<{ action_id: string; result: Record<string, unknown> | null }>(lane, `${base}/actions/${id}`),
    file: async (path: string) => new Uint8Array(await (await request(lane, path)).arrayBuffer()),
    reply: (messageId: string, message: string) => send(lane, `${base}/messages/${messageId}/reply`, { message }),
    openCase: (messageIds: string[]) => send<{ case_id: string }>(lane, `${base}/cases`, { message_ids: messageIds }),
    addMessage: (caseId: string, messageId: string) =>
      send(lane, `${base}/cases/${caseId}/messages`, { message_id: messageId }),
    act: (caseId: string, action: ActionRequest, idempotencyKey: string) =>
      send<{ action_id: string; ready_at: string }>(lane, `${base}/cases/${caseId}/actions`, action, {
        "idempotency-key": idempotencyKey,
      }),
    close: (caseId: string, body: CloseRequest) => send(lane, `${base}/cases/${caseId}/close`, body),
  };
}

export type City = ReturnType<typeof cityFor>;
