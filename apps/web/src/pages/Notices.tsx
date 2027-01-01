import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Empty, Loaded, Panel } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, type Notice } from "@/lib/api";
import { realTime } from "@/lib/format";

type Draft = { id?: string; title: string; body: string };

export function Notices() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["bank", "notices"], queryFn: () => api<Notice[]>("/bank/notices") });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Notice | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ["bank", "notices"] });
  const failed = () => toast.error("The change was not saved. Try again.");

  const save = useMutation({
    mutationFn: ({ id, ...body }: Draft) => api(`/bank/notices${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", body }),
    onSuccess: async () => { setDraft(null); await refresh(); }, onError: failed,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/bank/notices/${id}`, { method: "DELETE" }),
    onSuccess: async () => { setRemoving(null); await refresh(); }, onError: failed,
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({ id: draft?.id, title: String(form.get("title")), body: String(form.get("body")) });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3"><h1>Notices</h1><Button onClick={() => setDraft({ title: "", body: "" })}>Add notice</Button></div>
      <p className="text-sm text-muted-foreground">We use these to answer your customers from the next message on. They never change how we freeze money.</p>
      <Panel>
        <Loaded query={query}>
          {(notices) => notices.length === 0 ? <Empty>You have no notices. Add one when something changes, such as your opening hours.</Empty> : (
            <ul className="divide-y">
              {notices.map((n) => (
                <li key={n.id} className="flex flex-wrap items-start justify-between gap-4 p-4">
                  <div className="min-w-0 flex-1 basis-64">
                    <h2 className="break-words">{n.title}</h2>
                    <p className="mt-1 text-sm break-words whitespace-pre-line">{n.body}</p>
                    <p className="mt-2 text-xs text-muted-foreground">Changed {realTime(n.updatedAt)}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setDraft(n)}>Edit</Button>
                    <Button variant="outline" size="sm" onClick={() => setRemoving(n)}>Remove</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Loaded>
      </Panel>

      <Dialog open={draft !== null} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>{draft?.id ? "Edit notice" : "New notice"}</DialogTitle></DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="title">Title</Label><Input id="title" name="title" defaultValue={draft?.title} required minLength={3} maxLength={120} /></div>
            <div className="space-y-2">
              <Label htmlFor="body">Notice</Label>
              <Textarea id="body" name="body" defaultValue={draft?.body} required minLength={3} maxLength={2000} rows={5} placeholder="On Thursday our branches close at 2 PM." />
            </div>
            <DialogFooter><Button disabled={save.isPending}>Save notice</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Remove “{removing?.title}”?</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">We stop using it in answers straight away.</p>
          <DialogFooter><Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(removing!.id)}>Remove notice</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
