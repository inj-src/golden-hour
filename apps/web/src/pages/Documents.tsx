import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Empty, Loaded, Panel } from "@/components/common";
import { Input } from "@/components/ui/input";
import { api, type BankDocument } from "@/lib/api";
import { cn } from "cn";

/** Most documents are Markdown. Text taken from a PDF is not, and there every line break counts. */
function Body({ text }: { text: string }) {
  if (!text.startsWith("# ")) return <div className="whitespace-pre-wrap">{text}</div>;
  // The panel already shows the title.
  return <Markdown remarkPlugins={[remarkGfm]}>{text.slice(text.indexOf("\n") + 1)}</Markdown>;
}

export function Documents() {
  const query = useQuery({ queryKey: ["bank", "documents"], queryFn: () => api<BankDocument[]>("/bank/documents"), refetchInterval: false });
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Your bank's documents</h1>
        <Input type="search" aria-label="Search documents" placeholder="Search documents" className="w-64" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <Loaded query={query}>
        {(documents) => {
          const words = search.toLowerCase();
          const shown = documents.filter((d) => `${d.docId} ${d.title} ${d.body}`.toLowerCase().includes(words));
          const open = shown.find((d) => d.id === chosen) ?? shown[0];
          const newer = documents.find((d) => d.replaces === open?.docId && (!d.run || d.run === open?.run));
          if (!open) return <Panel><Empty>No document has these words.</Empty></Panel>;
          return (
            <div className="grid items-start gap-5 md:grid-cols-[18rem_minmax(0,1fr)]">
              <Panel>
                <ul className="max-h-[70dvh] overflow-y-auto p-2">
                  {shown.map((d) => (
                    <li key={d.id}>
                      <button type="button" onClick={() => setChosen(d.id)} aria-current={d === open}
                        className={cn("w-full rounded-md px-3 py-2 text-left text-sm hover:bg-secondary", d === open && "bg-secondary")}>
                        <span className="text-muted-foreground">{d.docId}{d.run && `, only in run ${d.run}`}</span><br />{d.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </Panel>
              <Panel title={open.title}>
                <div className="p-4">
                  <p className="text-sm text-muted-foreground">
                    {open.docId}, in force from {open.effective}{open.run && ` in run ${open.run} only`}{open.replaces && `, replaces ${open.replaces}`}{newer && `. Replaced by ${newer.docId} on ${newer.effective}`}
                  </p>
                  <div className="document mt-4 max-w-prose text-sm leading-relaxed break-words"><Body text={open.body} /></div>
                </div>
              </Panel>
            </div>
          );
        }}
      </Loaded>
    </div>
  );
}
