import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { CaseStatus, Empty, Loaded, Panel, Tag } from "@/components/common";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, type CaseRow } from "@/lib/api";
import { bankName, cityTime, KIND, taka, usd } from "@/lib/format";

const FILTERS = {
  all: { label: "All", test: () => true },
  open: { label: "Open", test: (c: CaseRow) => c.status === "OPEN" && c.running },
  unsure: { label: "Unsure", test: (c: CaseRow) => c.doubts > 0 },
  frozen: { label: "Money frozen", test: (c: CaseRow) => c.frozen > 0 },
} as const;
type Filter = keyof typeof FILTERS;

/** Urgent cases first, then the ones we were unsure about, then the newest. */
const rank = (c: CaseRow) => (c.urgent && c.running ? 0 : c.doubts && c.running ? 1 : 2);

export function Cases({ scope }: { scope: "admin" | "bank" }) {
  const query = useQuery({ queryKey: [scope, "cases"], queryFn: () => api<CaseRow[]>(`/${scope}/cases`) });
  const [filter, setFilter] = useState<Filter>("all");
  const [run, setRun] = useState("all");
  const navigate = useNavigate();

  return (
    <Loaded query={query}>
      {(cases) => {
        const runs = [...new Set(cases.map((c) => c.run))];
        const inRun = cases.filter((c) => run === "all" || c.run === run);
        const shown = inRun.filter(FILTERS[filter].test).sort((a, b) => rank(a) - rank(b));
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1>Cases</h1>
              <div className="flex flex-wrap gap-3">
                <Tabs value={filter} onValueChange={(value) => setFilter(value as Filter)}>
                  <TabsList>
                    {(Object.keys(FILTERS) as Filter[]).map((key) => (
                      <TabsTrigger key={key} value={key}>{FILTERS[key].label} <span className="tabular text-muted-foreground">{inRun.filter(FILTERS[key].test).length}</span></TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
                <Select value={run} onValueChange={setRun}>
                  <SelectTrigger aria-label="Shift" className="w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All runs</SelectItem>
                    {runs.map((name) => <SelectItem key={name} value={name}>Run {name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Panel>
              {shown.length === 0 ? <Empty>{cases.length ? "No case matches this filter." : "No cases yet. They appear here when a customer writes to us."}</Empty> : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Case</TableHead><TableHead>Customer</TableHead><TableHead>Opened</TableHead><TableHead>Result</TableHead>
                      <TableHead className="text-right">Reported</TableHead><TableHead className="text-right">Frozen</TableHead>
                      <TableHead>Banks</TableHead>{scope === "admin" && <TableHead className="text-right">LLM cost</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((c) => (
                      <TableRow key={c.id} className="cursor-pointer" onClick={() => navigate(`/cases/${c.id}`)}>
                        <TableCell>
                          <Link to={`/cases/${c.id}`} className="font-medium underline-offset-4 hover:underline" onClick={(e) => e.stopPropagation()}>{c.name}</Link>
                          <span className="ml-2 text-muted-foreground">{c.run}</span>
                        </TableCell>
                        <TableCell>
                          <div>{c.customer ?? <span className="text-muted-foreground">Customer of {bankName(c.customerBank)}</span>}</div>
                          <div className="text-xs text-muted-foreground">{KIND[c.kind]}</div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{cityTime(c.openedAt)}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1.5">
                            <CaseStatus {...c} />
                            {c.urgent && c.running && <Tag tone="stolen">Urgent</Tag>}
                            {c.doubts > 0 && <Tag tone="unsure">Unsure</Tag>}
                            {c.linked > 0 && <Tag>Linked</Tag>}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">{taka(c.amount)}</TableCell>
                        <TableCell className="text-right">{c.frozen ? taka(c.frozen) : "—"}</TableCell>
                        <TableCell className="text-muted-foreground">{c.banks.join(", ")}</TableCell>
                        {scope === "admin" && <TableCell className="text-right">{usd(c.costUsd)}</TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Panel>
          </div>
        );
      }}
    </Loaded>
  );
}
