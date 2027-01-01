import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Empty, Loaded, Panel, Tag } from "@/components/common";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, type FreezeRow } from "@/lib/api";
import { cityTime, taka } from "@/lib/format";

const STATUS = {
  ACTIVE: { text: "Frozen", tone: "safe" }, UNDER_REVIEW: { text: "Under review", tone: "unsure" }, LAPSED: { text: "Ended", tone: "plain" }, RELEASED: { text: "Released", tone: "plain" },
} as const;

export function Freezes() {
  const query = useQuery({ queryKey: ["bank", "freezes"], queryFn: () => api<FreezeRow[]>("/bank/freezes") });
  return (
    <div className="space-y-4">
      <h1>Freezes on your accounts</h1>
      <Panel>
        <Loaded query={query}>
          {(freezes) => freezes.length === 0 ? <Empty>We have not asked for a freeze on any of your accounts yet.</Empty> : (
            <Table>
              <TableHeader>
                <TableRow><TableHead>Freeze</TableHead><TableHead>Account</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead><TableHead>Under</TableHead><TableHead>Case</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {freezes.map((f) => (
                  <TableRow key={f.run + f.id + f.caseId}>
                    <TableCell>{f.id}</TableCell>
                    <TableCell className="font-medium">{f.accountId}</TableCell>
                    <TableCell className="text-right">{taka(f.amount)}</TableCell>
                    <TableCell>
                      <Tag tone={STATUS[f.status].tone}>{STATUS[f.status].text}</Tag>
                      {f.kind === "TEMPORARY" && f.status === "ACTIVE" && <span className="ml-2 text-xs text-unsure">Temporary, until {cityTime(f.expiresAt)}</span>}
                    </TableCell>
                    <TableCell>{f.basis}</TableCell>
                    <TableCell><Link className="underline underline-offset-4" to={`/cases/${f.caseId}`}>{f.caseName}</Link> <span className="text-muted-foreground">{f.run}</span></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Loaded>
      </Panel>
    </div>
  );
}
