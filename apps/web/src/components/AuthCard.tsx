import type { ReactNode } from "react";

export const AuthCard = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="grid min-h-dvh place-items-center px-4 py-10">
    <div className="w-full max-w-sm">
      <div className="mb-6 flex items-center gap-2 font-semibold"><img src="/icon.svg" alt="" className="size-7" />Golden Hour</div>
      <div className="rounded-lg border bg-card p-6">
        <h1 className="mb-5">{title}</h1>
        {children}
      </div>
    </div>
  </div>
);
