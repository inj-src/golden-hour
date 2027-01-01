import type { Edge, Node } from "@xyflow/react";
import type { CaseDetail, Movement } from "./api";

export type AccountNode = Node<{
  account: string; bank: string; verdict: "INVOLVED" | "UNSURE" | "INNOCENT" | null; arrived: number; left: number; frozen: number; isVictim: boolean;
  /** Another bank holds this account, and we may not say whether it froze the money. */
  notOurs: boolean;
}, "account">;

const COLUMN = 300;
const ROW = 150;

/** Places each account one column after the account its money came from, so the map reads left to right. */
function columns(movements: Movement[]) {
  const column = new Map<string, number>();
  for (const m of movements) {
    if (!column.has(m.fromAccount)) column.set(m.fromAccount, 0);
    if (!column.has(m.toAccount)) column.set(m.toAccount, column.get(m.fromAccount)! + 1);
  }
  return column;
}

export function drawMap(found: CaseDetail): { nodes: AccountNode[]; edges: Edge[] } {
  // Cash is an end, not a place: cash taken from two accounts must not look like one pile.
  const movements = found.movements.map((m) => (m.toAccount === "CASH" ? { ...m, toAccount: `CASH from ${m.fromAccount}` } : m));
  const column = columns(movements);
  const used = new Set<string>();
  const rowOf = new Map<string, number>();
  const out = (account: string) => movements.filter((m) => m.fromAccount === account);
  const nodes = [...column].map(([account, at]): AccountNode => {
    const into = movements.filter((m) => m.toAccount === account);
    // Next to where its money came from if that place is free, so lines cross as little as possible.
    let row = rowOf.get(into[0]?.fromAccount ?? "") ?? 0;
    while (used.has(`${at}:${row}`)) row++;
    used.add(`${at}:${row}`);
    rowOf.set(account, row);
    const bank = account.startsWith("CASH") ? "" : into[0]?.toBank ?? out(account)[0]!.fromBank;
    const sum = (list: Movement[]) => list.reduce((total, m) => total + m.stolen, 0);
    return {
      id: account, type: "account", position: { x: at * COLUMN, y: row * ROW },
      data: {
        account: !bank ? "Cash" : account.startsWith("an account") ? "Account number hidden" : account, bank,
        notOurs: found.onlyFreezesOf !== null && bank !== found.onlyFreezesOf,
        verdict: found.accounts.find((a) => a.accountId === account)?.verdict ?? null, arrived: sum(into), left: sum(out(account)), isVictim: !into.length,
        frozen: found.freezes.filter((f) => f.accountId === account && (f.status === "ACTIVE" || f.status === "UNDER_REVIEW")).reduce((t, f) => t + f.amount, 0),
      },
    };
  });
  const lines = new Map<string, Movement>();
  for (const m of movements) {
    const key = `${m.fromAccount}>${m.toAccount}`;
    const same = lines.get(key);
    lines.set(key, same ? { ...same, stolen: same.stolen + m.stolen } : m);
  }
  const edges = [...lines].map(([id, m]): Edge => ({
    id, source: m.fromAccount, target: m.toAccount, label: `${m.stolen.toLocaleString("en-US")} Tk`, animated: false,
    style: { stroke: "var(--stolen)", strokeWidth: 1.5 }, labelStyle: { fontSize: 12, fontWeight: 500 },
    labelBgPadding: [6, 3], labelBgBorderRadius: 6, labelBgStyle: { fill: "var(--card)", stroke: "var(--border)" },
  }));
  return { nodes, edges };
}
