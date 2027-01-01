import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import type { z } from "zod";
import { config } from "../config.ts";
import { db, tables } from "../db.ts";
import { log } from "../log.ts";
import { masker, type People } from "./mask.ts";

/** US dollars per million tokens. An estimate: change it here if the price list changes. */
const PRICE = { input: 0.25, cached: 0.025, output: 2 };

/** Written out, because without it the library takes OPENAI_BASE_URL for every key. */
const OPENAI_ITSELF = "https://api.openai.com/v1";

/** The base URL belongs to the first key only. The backup goes to OpenAI itself, so it works when the first address is down. */
const providers = [
  createOpenAI({ apiKey: config.OPENAI_API_KEY, baseURL: config.OPENAI_BASE_URL }),
  ...(config.OPENAI_API_KEY_FALLBACK ? [createOpenAI({ apiKey: config.OPENAI_API_KEY_FALLBACK, baseURL: OPENAI_ITSELF })] : []),
];

const MASKED = "People's names are replaced by marks such as [NAME_1]. Copy a mark exactly where you would write that name.";

/** A call with less time than this is not worth starting. */
const SHORTEST_CALL_MS = 1500;

export type LlmFile = { name: string; data: Uint8Array };

/** The only door to the LLM, so this is where people's details are masked and where every call's cost is recorded. */
export async function askLlm<T>(call: {
  purpose: string; instructions: string; input: string; schema: z.ZodType<T>; files?: LlmFile[];
  effort?: "low" | "medium"; runId?: string; caseId?: string | null; messageId?: string; timeoutMs?: number;
  /** Given when the input holds people's words: whose names to hide. Phone numbers and codes are hidden too. */
  people?: People;
  /** The whole call, with its second try, may take no longer than this. */
  withinMs?: number;
}): Promise<T> {
  let lastError: unknown = new Error("no time left to ask the LLM");
  const giveUpAt = Date.now() + (call.withinMs ?? Infinity);
  const mask = call.people && config.MASKING === "on" ? masker(call.people) : null;
  for (let attempt = 0; attempt < Math.max(2, providers.length); attempt++) {
    const provider = providers[attempt % providers.length]!;
    const started = Date.now();
    if (giveUpAt - started < SHORTEST_CALL_MS) break;
    try {
      const { output, usage } = await generateText({
        model: provider(config.LLM_MODEL),
        system: mask ? `${call.instructions}\n${MASKED}` : call.instructions,
        messages: [{
          role: "user",
          content: [
            { type: "text", text: mask ? mask.hide(call.input) : call.input },
            ...(call.files ?? []).map((file) => ({
              type: "file" as const, data: file.data, mediaType: "application/pdf", filename: file.name,
            })),
          ],
        }],
        output: Output.object({ schema: call.schema }),
        providerOptions: { openai: { reasoningEffort: call.effort ?? "low", store: false } },
        abortSignal: AbortSignal.timeout(Math.min(call.timeoutMs ?? 30_000, giveUpAt - started)),
        maxRetries: 0,
      });
      await record(call, usage, Date.now() - started, true);
      return mask ? mask.show(output) : output;
    } catch (error) {
      lastError = error;
      log.error("LLM call failed", error, { purpose: call.purpose, attempt });
      await record(call, {}, Date.now() - started, false);
    }
  }
  throw lastError;
}

type Usage = { inputTokens?: number; outputTokens?: number; inputTokenDetails?: { cacheReadTokens?: number } };

async function record(
  call: { purpose: string; runId?: string; caseId?: string | null; messageId?: string }, usage: Usage, ms: number, ok: boolean,
) {
  const inputTokens = usage.inputTokens ?? 0;
  const cachedTokens = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  const costUsd =
    ((inputTokens - cachedTokens) * PRICE.input + cachedTokens * PRICE.cached + outputTokens * PRICE.output) / 1e6;
  await db.insert(tables.llmCalls).values({
    runId: call.runId, caseId: call.caseId, messageId: call.messageId, purpose: call.purpose,
    model: config.LLM_MODEL, inputTokens, cachedTokens, outputTokens, costUsd, ms, ok,
  });
}
