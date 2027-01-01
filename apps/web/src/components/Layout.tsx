import { NavLink, Outlet } from "react-router";
import { Button } from "@/components/ui/button";
import type { Me } from "@/lib/api";
import { useSignOut } from "@/lib/auth";
import { bankName } from "@/lib/format";
import { cn } from "cn";

export function Layout({ me, links }: { me: Me; links: [string, string][] }) {
  const signOut = useSignOut();
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b bg-card">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4">
          <div className="flex items-center gap-2 font-semibold">
            <img src="/icon.svg" alt="" className="size-6" />
            <span className="hidden sm:inline">Golden Hour</span>
          </div>
          <nav className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
            {links.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) =>
                cn("rounded-md px-3 py-1.5 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground", isActive && "bg-secondary text-foreground")}>
                {label}
              </NavLink>
            ))}
          </nav>
          <span className="hidden text-sm text-muted-foreground md:inline">{me.bankId ? bankName(me.bankId) : me.name}</span>
          <Button variant="outline" size="sm" onClick={signOut}>Sign out</Button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
