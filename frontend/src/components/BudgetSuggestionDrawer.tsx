"use client";

import { useEffect } from "react";
import type { BudgetSuggestion } from "@/utils/budgetSuggestion";
import { describeBudget } from "@/utils/budgetDescribe";
import { formatDateTime, formatInr } from "@/utils/format";

const STATUS = { DRAFT: "Draft", PENDING: "Waiting for approval", APPROVED: "Approved" } as const;

/** Right-side offer to start from the budget of another vehicle of the same type in this project. */
export default function BudgetSuggestionDrawer({ source, onApply, onClose }: { source: BudgetSuggestion; onApply: () => void; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const vehicle: [string, string][] = [
    ["PIF Number", source.pifNumber],
    ["Trackup Number", source.trackupNumber],
    ["Vehicle", `Vehicle ${source.vehicleIndex}${source.vehicleType ? ` · ${source.vehicleType}` : ""}`],
    ["Vehicle No", source.vehicleNo ?? "Not allotted"],
    ["Budget", `${source.budgetNumber} · ${STATUS[source.status]}`],
    ["Last updated", formatDateTime(source.updatedAt)],
    ["Total Value", formatInr(source.total)],
  ];
  return (
    <div className="rsa-drawer-root" data-section="budget-suggestion">
      <div className="rsa-scrim" aria-hidden="true" />
      <aside className="rsa-drawer budget-suggest" role="dialog" aria-modal="true" aria-label="Use an existing budget">
        <div className="rsa-drawer-head">
          <h3>Same vehicle type</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="rsa-drawer-body">
          <p><strong>Use this existing budget for the current vehicle?</strong></p>
          <p className="muted">The values are copied into this form, where you can edit them. The source budget is not changed.</p>
          <dl className="kv compact">
            {vehicle.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          <h4 className="sub">Budget values</h4>
          <dl className="kv compact">
            {describeBudget(source.data).map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{d.value || "—"}</dd></div>)}
          </dl>
        </div>
        <div className="budget-suggest-foot">
          <button type="button" className="btn btn-primary" onClick={onApply}>Apply</button>
        </div>
      </aside>
    </div>
  );
}
