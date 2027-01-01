import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { OUTCOME, type Tone } from "@/lib/format";
import { cn } from "cn";

const TONES: Record<Tone, string> = {
  safe: "border-safe/30 bg-safe/8 text-safe", stolen: "border-stolen/30 bg-stolen/8 text-stolen",
  unsure: "border-unsure/35 bg-unsure/10 text-unsure", plain: "border-border bg-secondary text-muted-foreground",
};

export const Tag = ({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={cn("inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>
);

export function CaseStatus({ status, outcome, running }: { status: string; outcome: string | null; running: boolean }) {
  if (outcome) return <Tag tone={OUTCOME[outcome]?.tone}>{OUTCOME[outcome]?.text ?? outcome}</Tag>;
  return running ? <Tag tone="unsure">Working on it</Tag> : <Tag>{status === "OPEN" ? "Stopped with the run" : status}</Tag>;
}

export const Panel = ({ title, aside, children, className }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={cn("rounded-lg border bg-card", className)}>
    {title && (
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <h2>{title}</h2>
        {aside}
      </div>
    )}
    {children}
  </section>
);

export const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 py-10 text-center text-sm text-muted-foreground">{children}</p>;

/** Shows a loading or failed state, or the content once the data is there. */
export function Loaded<T>({ query, children }: { query: { data: T | undefined; error: Error | null }; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (query.error) return <Empty>This could not be loaded. It tries again every few seconds.</Empty>;
  return <div className="space-y-3 p-4">{[1, 2, 3].map((n) => <Skeleton key={n} className="h-8" />)}</div>;
}
