import { AlertTriangle, ArrowUpRight, Brain, Check, Inbox, Scale, Search } from "lucide-react";
import { useState } from "react";
import { Empty } from "@/components/common";
import { Button } from "@/components/ui/button";
import type { Step } from "@/lib/api";
import { cityTime } from "@/lib/format";
import { cn } from "cn";

const KINDS = {
  EVENT: { icon: Inbox, name: "Something happened" }, LOOKUP: { icon: Search, name: "Checked the records" }, LLM: { icon: Brain, name: "The LLM read or judged" },
  DECISION: { icon: Scale, name: "Decision" }, ACTION: { icon: ArrowUpRight, name: "Asked the city or a bank" }, RESULT: { icon: Check, name: "Answer" },
  ERROR: { icon: AlertTriangle, name: "Something failed" },
} as const;

/** Every step in order. The icon tells what kind of step it is, because that is the one thing the words don't say. */
export function Timeline({ steps }: { steps: Step[] }) {
  const [decisionsOnly, setDecisionsOnly] = useState(false);
  const shown = decisionsOnly ? steps.filter((s) => s.kind === "DECISION" || s.kind === "ERROR") : steps;
  if (!steps.length) return <Empty>Nothing recorded yet.</Empty>;
  return (
    <div>
      <div className="flex justify-end px-4 pt-3">
        <Button variant="outline" size="sm" aria-pressed={decisionsOnly} onClick={() => setDecisionsOnly(!decisionsOnly)}>
          {decisionsOnly ? "Show every step" : "Show decisions only"}
        </Button>
      </div>
      <ol className="px-4 py-3">{shown.map((step) => <Row key={step.id} step={step} />)}</ol>
    </div>
  );
}

function Row({ step }: { step: Step }) {
  const { icon: Icon, name } = KINDS[step.kind];
  const refused = step.kind === "ERROR" || (step.kind === "RESULT" && / refused /.test(`${step.title} `.replace(":", " ")));
  const strong = step.kind === "DECISION";
  return (
    <li className="group relative flex gap-3 pb-5 last:pb-1">
      <span className="absolute top-7 bottom-0 left-3.5 w-px bg-border group-last:hidden" />
      <span title={name} className={cn("z-10 grid size-7 shrink-0 place-items-center rounded-full border bg-card text-muted-foreground",
        strong && "border-primary bg-primary text-primary-foreground", refused && "border-stolen/40 bg-stolen/8 text-stolen")}>
        <Icon className="size-3.5" aria-label={name} />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex items-baseline justify-between gap-3">
          <p className={cn("text-sm break-words", strong && "font-semibold")}>{step.title}</p>
          <time className="shrink-0 text-xs text-muted-foreground">{cityTime(step.cityTime)}</time>
        </div>
        {step.detail && <p className="mt-1 text-sm break-words whitespace-pre-line text-muted-foreground">{step.detail}</p>}
        {(step.documents.length > 0 || step.evidence.length > 0) && (
          <p className="mt-1.5 text-xs text-muted-foreground">
            {step.documents.length > 0 && <>Under <span className="font-medium text-foreground">{step.documents.join(", ")}</span>. </>}
            {step.evidence.length > 0 && <>Evidence: {step.evidence.join(", ")}</>}
          </p>
        )}
        {step.data != null && Object.keys(step.data).length > 0 && (
          <details className="mt-1.5 text-xs">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Show the data</summary>
            <pre className="mt-1 max-h-72 overflow-auto rounded-md bg-secondary p-3 whitespace-pre-wrap">{JSON.stringify(step.data, null, 2)}</pre>
          </details>
        )}
      </div>
    </li>
  );
}
