import { Navigate, Route, Routes } from "react-router";
import { Layout } from "@/components/Layout";
import { useMe } from "@/lib/auth";
import { Activity } from "@/pages/Activity";
import { Banks } from "@/pages/Banks";
import { CasePage } from "@/pages/CasePage";
import { Cases } from "@/pages/Cases";
import { Documents } from "@/pages/Documents";
import { Freezes } from "@/pages/Freezes";
import { Notices } from "@/pages/Notices";
import { Overview } from "@/pages/Overview";
import { SignIn } from "@/pages/SignIn";
import { SignUp } from "@/pages/SignUp";
import { Waiting } from "@/pages/Waiting";

export function App() {
  const { data: me, isPending } = useMe();
  if (isPending) return null;
  if (!me) {
    return (
      <Routes>
        <Route path="/sign-up" element={<SignUp />} />
        <Route path="/sign-in" element={<SignIn />} />
        <Route path="*" element={<Navigate to="/sign-in" replace />} />
      </Routes>
    );
  }
  if (me.role === "ADMIN") {
    return (
      <Routes>
        <Route element={<Layout me={me} links={[["/", "Overview"], ["/banks", "Banks"], ["/cases", "Cases"], ["/activity", "Activity"]]} />}>
          <Route index element={<Overview />} />
          <Route path="banks" element={<Banks />} />
          <Route path="cases" element={<Cases scope="admin" />} />
          <Route path="cases/:id" element={<CasePage scope="admin" />} />
          <Route path="activity" element={<Activity />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    );
  }
  if (me.bankStatus !== "APPROVED") return <Waiting me={me} />;
  return (
    <Routes>
      <Route element={<Layout me={me} links={[["/", "Cases"], ["/freezes", "Freezes"], ["/notices", "Notices"], ["/documents", "Documents"]]} />}>
        <Route index element={<Cases scope="bank" />} />
        <Route path="cases/:id" element={<CasePage scope="bank" bank={me.bankId!} />} />
        <Route path="freezes" element={<Freezes />} />
        <Route path="notices" element={<Notices />} />
        <Route path="documents" element={<Documents />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
