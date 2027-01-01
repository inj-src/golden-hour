import { BANK_IDS } from "@golden/shared";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { AuthCard } from "@/components/AuthCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { authClient } from "@/lib/auth";
import { bankName } from "@/lib/format";

export function SignUp() {
  const client = useQueryClient();
  const [bankId, setBankId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bankId) return setError("Choose your bank.");
    const form = new FormData(event.currentTarget);
    const account = { name: String(form.get("name")), email: String(form.get("email")), password: String(form.get("password")), bankId };
    setBusy(true);
    const result = await authClient.signUp.email(account);
    setBusy(false);
    if (result.error) return setError(result.error.message ?? "We could not create the account.");
    await client.invalidateQueries({ queryKey: ["me"] });
  }

  return (
    <AuthCard title="Ask for access for your bank">
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="bank">Bank</Label>
          <Select value={bankId} onValueChange={setBankId}>
            <SelectTrigger id="bank" className="w-full"><SelectValue placeholder="Choose one" /></SelectTrigger>
            <SelectContent>{BANK_IDS.map((id) => <SelectItem key={id} value={id}>{bankName(id)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-2"><Label htmlFor="name">Your name</Label><Input id="name" name="name" autoComplete="name" required /></div>
        <div className="space-y-2"><Label htmlFor="email">Work email</Label><Input id="email" name="email" type="email" autoComplete="email" required /></div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
          <p className="text-xs text-muted-foreground">At least 10 characters</p>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" disabled={busy}>Ask for access</Button>
      </form>
      <p className="mt-5 text-sm text-muted-foreground">Already have an account? <Link to="/sign-in" className="text-foreground underline underline-offset-4">Sign in</Link></p>
    </AuthCard>
  );
}
