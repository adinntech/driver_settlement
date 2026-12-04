"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import AppShell from "@/components/AppShell";
import { MonitoringDriverHistory } from "@/components/Monitoring";
import { ErrorState, Skeleton } from "@/components/ui/Ui";

export default function RsaMonitoringDriver() {
  return (
    <AppShell role="RSA">
      <Suspense fallback={<Skeleton rows={8} />}>
        <View />
      </Suspense>
    </AppShell>
  );
}

function View() {
  const id = useSearchParams().get("id");
  return id ? <MonitoringDriverHistory key={id} id={id} /> : <ErrorState message="No driver selected." />;
}
