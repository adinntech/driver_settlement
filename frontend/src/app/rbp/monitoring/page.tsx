"use client";

import AppShell from "@/components/AppShell";
import { MonitoringList } from "@/components/Monitoring";

export default function RbpMonitoring() {
  return (
    <AppShell role="RBP">
      <div className="page-head">
        <div>
          <h1>Monitoring</h1>
          <p className="muted">Drivers, their campaign and vehicle history, and payments still outstanding.</p>
        </div>
      </div>
      <MonitoringList base="/rbp/monitoring" />
    </AppShell>
  );
}
