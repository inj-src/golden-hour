import { type BankId, bankOf } from "@golden/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Panel, Tag } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api, type CaseDetail, type JudgedAccount } from "@/lib/api";
import { taka, VERDICT } from "@/lib/format";

/** How we judged each account the money touched, with the reasons for and against. */
export function Accounts({ found, bank }: { found: CaseDetail; bank?: BankId }) {
  return (
    <Panel title="How we judged each account">
      <ul className="divide-y">
        {found.accounts.map((account, index) => (
          <li key={account.accountId + index} className="space-y-2 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-block font-medium first-letter:uppercase">{account.accountId}</span>
              <Tag tone={VERDICT[account.verdict].tone}>{VERDICT[account.verdict].text}</Tag>
            </div>
            {account.stolenHere > 0 && <p>{taka(account.stolenHere)} of the stolen money is still here</p>}
            {account.signals ? (
              <ul className="space-y-1 text-muted-foreground">
                {account.signals.map((s, i) => (
                  <li key={s.code + i} className="grid grid-cols-[2.5rem_1fr]">
                    <span className={s.weight > 0 ? "tabular text-stolen" : "tabular text-safe"}>{s.weight > 0 ? "+" : "−"}{Math.abs(s.weight)}</span>{s.text}
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted-foreground">Only its own bank can see why.</p>}
            {found.corrections.filter((c) => c.accountId === account.accountId).map((c) => (
              <p key={c.id} className="rounded-md bg-secondary px-3 py-2">An officer corrected this to “{VERDICT[c.rightVerdict].text}”: {c.reason}</p>
            ))}
            {bank && bankOf(account.accountId) === bank && <Correct caseId={found.id} account={account} />}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Correct({ caseId, account }: { caseId: string; account: JudgedAccount }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const choices = (["INVOLVED", "INNOCENT"] as const).filter((v) => v !== account.verdict);
  const [verdict, setVerdict] = useState<string>(choices[0]!);
  const save = useMutation({
    mutationFn: (reason: string) => api(`/bank/cases/${caseId}/corrections`, { method: "POST", body: { accountId: account.accountId, rightVerdict: verdict, reason } }),
    onSuccess: async () => {
      setOpen(false);
      toast.success("Saved. Similar cases will use your correction.");
      await client.invalidateQueries({ queryKey: ["bank", "case", caseId] });
    },
    onError: () => toast.error("The correction was not saved. Try again."),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(String(new FormData(event.currentTarget).get("reason")));
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm">This is wrong</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Correct our view of {account.accountId}</DialogTitle>
          <DialogDescription>This doesn't change the closed case or its freezes. It counts in later cases where an account looks like this one.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="verdict">The account</Label>
            <Select value={verdict} onValueChange={setVerdict}>
              <SelectTrigger id="verdict" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{choices.map((v) => <SelectItem key={v} value={v}>{VERDICT[v].text}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="reason">Why</Label>
            <Textarea id="reason" name="reason" required minLength={10} maxLength={1000} placeholder="This student runs a small shop and often has new customers" />
          </div>
          <DialogFooter><Button disabled={save.isPending}>Save correction</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
