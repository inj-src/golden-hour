import { AuthCard } from "@/components/AuthCard";
import { Button } from "@/components/ui/button";
import type { Me } from "@/lib/api";
import { useSignOut } from "@/lib/auth";
import { bankName } from "@/lib/format";

export function Waiting({ me }: { me: Me }) {
  const signOut = useSignOut();
  const suspended = me.bankStatus === "SUSPENDED";
  return (
    <AuthCard title={suspended ? "Your portal is suspended" : "Waiting for approval"}>
      <p className="text-sm text-muted-foreground">
        {suspended
          ? `Golden Hour closed the portal of ${bankName(me.bankId!)}. We still handle your customers' cases. Contact us to open it again.`
          : `We are checking your request for ${bankName(me.bankId!)}. This page opens the portal by itself once we approve it.`}
      </p>
      <Button variant="outline" className="mt-5" onClick={signOut}>Sign out</Button>
    </AuthCard>
  );
}
