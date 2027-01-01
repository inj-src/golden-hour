import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Empty, Loaded, Panel, Tag } from "@/components/common";
import { type Activity as Data, api } from "@/lib/api";
import { realTime } from "@/lib/format";

type Row = { key: string; at: string; title: string; detail?: string | null; bank?: string | null; caseId?: string | null; caseName?: string | null; run?: string };

const Rows = ({ rows }: { rows: Row[] }) => (
  <ul className="max-h-[75dvh] divide-y overflow-y-auto">
    {rows.map((r) => (
      <li key={r.key} className="px-4 py-3 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 font-medium break-words">{r.title}</p>
          <time className="shrink-0 text-xs text-muted-foreground">{realTime(r.at)}</time>
        </div>
        {r.detail && <p className="mt-0.5 line-clamp-2 break-words text-muted-foreground">{r.detail}</p>}
        <div className="mt-1 flex gap-2 text-xs text-muted-foreground">
          {r.caseId && <Link to={`/cases/${r.caseId}`} className="underline underline-offset-4">Case {r.caseName} in {r.run}</Link>}
          {r.bank && <Tag>{r.bank}</Tag>}
        </div>
      </li>
    ))}
  </ul>
);

export function Activity() {
  const query = useQuery({ queryKey: ["admin", "activity"], queryFn: () => api<Data>("/admin/activity") });
  return (
    <Loaded query={query}>
      {({ recent, errors, jobs, llm }) => {
        const failures: Row[] = [
          ...errors.map((e) => ({ ...e, key: `s${e.id}` })),
          ...jobs.map((j) => ({ key: `j${j.id}`, at: j.at, title: j.status === "FAILED" ? `Gave up on a job: ${j.kind}` : `Trying a job again: ${j.kind}`, detail: j.error })),
          ...llm.map((l) => ({ key: `l${l.id}`, at: l.at, title: `The LLM failed to ${l.purpose}`, detail: `After ${(l.ms / 1000).toFixed(1)} s` })),
        ].sort((a, b) => b.at.localeCompare(a.at));
        return (
          <div className="space-y-4">
            <h1>Activity across all banks</h1>
            <div className="grid items-start gap-5 lg:grid-cols-2">
              <Panel title="Latest steps">{recent.length ? <Rows rows={recent.map((r) => ({ ...r, key: String(r.id) }))} /> : <Empty>Nothing has happened yet.</Empty>}</Panel>
              <Panel title="What failed">{failures.length ? <Rows rows={failures} /> : <Empty>Nothing has failed.</Empty>}</Panel>
            </div>
          </div>
        );
      }}
    </Loaded>
  );
}
