import type { BankId } from "@golden/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { Accounts } from "@/components/Accounts";
import { CaseStatus, Loaded, Panel, Tag } from "@/components/common";
import { MoneyMap } from "@/components/MoneyMap";
import { Timeline } from "@/components/Timeline";
import { api, type CaseDetail } from "@/lib/api";
import { bankName, cityTime, KIND, taka, usd } from "@/lib/format";

export function CasePage({ scope, bank }: { scope: "admin" | "bank"; bank?: BankId }) {
  const { id } = useParams();
  const query = useQuery({ queryKey: [scope, "case", id], queryFn: () => api<CaseDetail>(`/${scope}/cases/${id}`) });
  return <Loaded query={query}>{(found) => <Case found={found} bank={bank} />}</Loaded>;
}

function Case({ found, bank }: { found: CaseDetail; bank?: BankId }) {
  const frozen = found.freezes.filter((f) => f.status === "ACTIVE" || f.status === "UNDER_REVIEW").reduce((sum, f) => sum + f.amount, 0);
  const customerBank = found.banks.find((b) => b.role === "CUSTOMER")?.bank;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1>{found.customer ?? `Customer of ${bankName(customerBank ?? "")}`}</h1>
            <CaseStatus {...found} />
            {found.urgent && found.running && <Tag tone="stolen">Urgent</Tag>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{KIND[found.kind]}, case {found.name} in run {found.run}</p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <Fact label="Reported" value={taka(found.amount)} />
          <Fact label="Frozen" value={taka(frozen)} />
          <Fact label="Open" value={`${cityTime(found.openedAt)}–${cityTime(found.closedAt) || "now"}`} />
          <Fact label="LLM cost" value={usd(found.costUsd)} />
        </dl>
      </div>

      {found.doubts.length > 0 && (
        <div className="rounded-lg border border-unsure/35 bg-unsure/8 px-4 py-3">
          <h2 className="text-unsure">Unsure about</h2>
          <ul className="mt-1 space-y-1 text-sm">{found.doubts.map((d) => <li key={d}>{d}</li>)}</ul>
        </div>
      )}
      {found.links.length > 0 && (
        <div className="rounded-lg border bg-card px-4 py-3 text-sm">
          <h2>Linked cases</h2>
          <ul className="mt-1 space-y-1">
            {found.links.map((l) => (
              <li key={l.caseId + l.accountId}>
                <Link to={`/cases/${l.caseId}`} className="font-medium underline underline-offset-4">Case {l.name}</Link>: money from both victims reached {l.accountId}
              </li>
            ))}
          </ul>
        </div>
      )}
      {found.movements.length > 0 && <Panel title="Where the money went"><MoneyMap found={found} /></Panel>}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel title="Step by step" aside={found.hiddenSteps > 0 && (
          <span className="text-xs text-muted-foreground">{found.hiddenSteps} steps belong to another bank</span>
        )}>
          <Timeline steps={found.steps} />
        </Panel>
        <div className="space-y-5">
          {found.messageToCaller && <Panel title="Message to the caller"><p className="p-4 text-sm whitespace-pre-line">{found.messageToCaller}</p></Panel>}
          {found.reportToBank && <Panel title="Report to the bank"><p className="p-4 text-sm whitespace-pre-line">{found.reportToBank}</p></Panel>}
          {found.accounts.length > 0 && <Accounts found={found} bank={bank} />}
          {found.messages.length > 0 && (
            <Panel title="What the caller wrote">
              <ul className="divide-y">
                {found.messages.map((m) => (
                  <li key={m.id} className="p-4 text-sm">
                    <div className="mb-1 flex justify-between text-muted-foreground"><span>{m.customerName}</span><time>{cityTime(m.at)}</time></div>
                    <p>{m.text}</p>
                    {m.files.length > 0 && <p className="mt-1 text-muted-foreground">Attached: {m.files.join(", ")}</p>}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div><dt className="text-muted-foreground">{label}</dt><dd className="tabular font-medium">{value}</dd></div>
);
