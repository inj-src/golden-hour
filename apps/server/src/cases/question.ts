import { closeCase, isLastCall } from "./close.ts";
import { settleUnknown } from "./actions.ts";
import { orNull } from "./claims.ts";
import type { CaseContext } from "./context.ts";
import { verifyCaller } from "./identity.ts";

/** Someone asks about an account that isn't theirs. They hear about it only after the full check of City Notice 2. */
export async function advanceQuestion(ctx: CaseContext) {
  await settleUnknown(ctx);
  const lastCall = await isLastCall(ctx);
  if (ctx.case.status === "CLOSED") return;
  const message = ctx.messages[0]!;
  const target = message.reading?.accounts.find((id) => !message.customerAccounts.includes(id));
  const account = target ? await orNull(ctx.city.account(target)) : null;
  const transfers = account ? (await orNull(ctx.city.accountTransfers(account.account_id))) ?? [] : [];

  const identity = account ? await verifyCaller(ctx, account, transfers) : { result: "NO" as const, why: "The caller did not name an account we can find." };
  if (identity.result === "WAIT" && !lastCall) return;
  const allowed = identity.result === "YES" && account !== null;
  const facts = allowed
    ? [`The balance is ${account.balance?.toLocaleString("en-US")} Tk.`, ...transfers.slice(0, 5).map((t) => `${t.at.slice(0, 16).replace("T", " ")}: ${t.amount.toLocaleString("en-US")} Tk ${t.dir === "IN" ? "came in" : "went out"}.`)]
    : [];
  await closeCase(ctx, message.reading, {
    outcome: "REJECTED", documents: ["CN-02"],
    summary: allowed ? "The caller passed the full check, so we answered the question. There was no theft to act on."
      : `We shared nothing about the account. ${identity.result === "NO" ? identity.why : "The identity check did not finish in time."}`,
    facts, mayDiscloseDetails: allowed, hidden: allowed ? [] : [account?.owner ?? "", String(account?.balance ?? "")],
    evidence: [message.id, ...ctx.statements.map((s) => s.id)],
    fallback: allowed ? facts.join(" ")
      : "We received your report. We can't share anything about an account with someone who doesn't own it. If its owner sees a payment they didn't make, please ask them to contact their bank now.",
  });
}
