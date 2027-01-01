import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loaded, Panel, Tag } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type AdminBank, api } from "@/lib/api";
import { taka } from "@/lib/format";

const STATUS = {
  NONE: { text: "No account", tone: "plain" }, PENDING: { text: "Waiting for approval", tone: "unsure" },
  APPROVED: { text: "Approved", tone: "safe" }, SUSPENDED: { text: "Suspended", tone: "stolen" },
} as const;

export function Banks() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["admin", "banks"], queryFn: () => api<AdminBank[]>("/admin/banks") });
  const decide = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "APPROVED" | "SUSPENDED" | "DECLINED" }) => api(`/admin/banks/${id}`, { method: "POST", body: { status } }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "banks"] }),
    onError: () => toast.error("The bank's status did not change. Try again."),
  });
  return (
    <div className="space-y-4">
      <h1>Banks</h1>
      <p className="text-sm text-muted-foreground">Suspending a bank closes its portal. We keep handling its customers' cases.</p>
      <Panel>
        <Loaded query={query}>
          {(banks) => (
            <Table>
              <TableHeader>
                <TableRow><TableHead>Bank</TableHead><TableHead>Portal</TableHead><TableHead>Account</TableHead><TableHead className="text-right">Cases</TableHead><TableHead className="text-right">Frozen there</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {banks.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-medium">{b.name}</TableCell>
                    <TableCell><Tag tone={STATUS[b.status].tone}>{STATUS[b.status].text}</Tag></TableCell>
                    <TableCell>{b.applicant ? <><div>{b.applicant}</div><div className="text-xs text-muted-foreground">{b.email}</div></> : "—"}</TableCell>
                    <TableCell className="text-right">{b.cases}{b.openCases > 0 && ` (${b.openCases} open)`}</TableCell>
                    <TableCell className="text-right">{taka(b.frozen)}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        {(b.status === "PENDING" || b.status === "SUSPENDED") && <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: b.id, status: "APPROVED" })}>{b.status === "PENDING" ? "Approve" : "Open again"}</Button>}
                        {b.status === "PENDING" && <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: b.id, status: "DECLINED" })}>Decline</Button>}
                        {b.status === "APPROVED" && <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: b.id, status: "SUSPENDED" })}>Suspend</Button>}
                      </div>
                    </TableCell>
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
