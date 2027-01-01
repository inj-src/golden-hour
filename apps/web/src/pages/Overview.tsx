import { useQuery } from "@tanstack/react-query";
import { Loaded, Panel, Tag } from "@/components/common";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, type Overview as Data } from "@/lib/api";
import { OUTCOME, realTime, taka, usd } from "@/lib/format";

export function Overview() {
  const query = useQuery({ queryKey: ["admin", "overview"], queryFn: () => api<Data>("/admin/overview") });
  return (
    <Loaded query={query}>
      {({ frozen, llm, cases, outcomes, purposes, runs }) => (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end gap-x-12 gap-y-4">
            <div>
              <h1 className="text-sm font-normal tracking-normal text-muted-foreground">Stolen money frozen</h1>
              <p className="tabular text-4xl font-semibold tracking-tight">{taka(frozen)}</p>
            </div>
            <dl className="flex flex-wrap gap-x-10 gap-y-2 text-sm">
              <div><dt className="text-muted-foreground">Cases</dt><dd className="tabular font-medium">{cases.all}</dd></div>
              <div><dt className="text-muted-foreground">LLM cost</dt><dd className="tabular font-medium">{usd(llm.usd)}</dd></div>
              <div><dt className="text-muted-foreground">LLM cost per case</dt><dd className="tabular font-medium">{cases.all ? usd(llm.usd / cases.all) : "—"}</dd></div>
            </dl>
          </div>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Panel title="Runs">
              <Table>
                <TableHeader><TableRow><TableHead>Run</TableHead><TableHead>Started</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Cases</TableHead><TableHead className="text-right">LLM cost</TableHead></TableRow></TableHeader>
                <TableBody>
                  {runs.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">{r.name}</TableCell><TableCell className="text-muted-foreground">{realTime(r.createdAt)}</TableCell>
                      <TableCell><Tag tone={r.status === "RUNNING" ? "unsure" : "plain"}>{{ RUNNING: "Running", ENDED: "Ended", JOINING: "Starting" }[r.status] ?? r.status}</Tag></TableCell>
                      <TableCell className="text-right">{r.cases}</TableCell><TableCell className="text-right">{usd(r.costUsd)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Panel>
            <div className="space-y-5">
              <Panel title="How cases ended">
                <ul className="divide-y text-sm">
                  {outcomes.map((o) => (
                    <li key={o.outcome ?? "open"} className="flex justify-between px-4 py-2.5"><span>{o.outcome ? OUTCOME[o.outcome]?.text : "Still open"}</span><span className="tabular">{o.n}</span></li>
                  ))}
                </ul>
              </Panel>
              <Panel title="What the LLM is used for">
                <Table>
                  <TableHeader><TableRow><TableHead>Use</TableHead><TableHead className="text-right">Calls</TableHead><TableHead className="text-right">Cost</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {purposes.map((p) => (
                      <TableRow key={p.purpose}><TableCell className="first-letter:uppercase">{p.purpose}</TableCell><TableCell className="text-right">{p.calls}</TableCell><TableCell className="text-right">{usd(p.usd)}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Panel>
            </div>
          </div>
        </div>
      )}
    </Loaded>
  );
}
