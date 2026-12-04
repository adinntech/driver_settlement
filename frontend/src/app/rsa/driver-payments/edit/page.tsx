"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import AppShell from "@/components/AppShell";
import { FinalSettlementEdit } from "@/components/settlement/PaymentForms";
import { Skeleton } from "@/components/ui/Ui";

function Editor() {
  const id = useSearchParams().get("id");
  return id ? <FinalSettlementEdit key={id} id={id} /> : <p className="muted">Open a pending final settlement and choose Edit.</p>;
}

export default function Page() {
  return (
    <AppShell role="RSA">
      <Suspense fallback={<Skeleton rows={10} />}><Editor /></Suspense>
    </AppShell>
  );
}
