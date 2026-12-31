"use client";

import Link from "next/link";
import { useState } from "react";
import AppShell from "@/components/AppShell";
import BulkPaymentModal from "@/components/BulkPaymentModal";
import OnRoadActions from "@/components/OnRoadActions";
import DateInput from "@/components/ui/DateInput";
import Select from "@/components/ui/Select";
import { CampaignBadge, HaltModal, ResumeModal } from "@/components/CampaignHalt";
import TableWrap from "@/components/ui/TableWrap";
import WorkspaceBadge from "@/components/ui/WorkspaceBadge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/Ui";
import { useApi } from "@/hooks/useApi";
import { useDebounce } from "@/hooks/useDebounce";
import { useToast } from "@/context/ToastContext";
import { downloadFile } from "@/services/api";
import { formatDate, formatDateTime } from "@/utils/format";
import { STATUS_LABEL, dailyPaymentHref, paymentsBase, type SettlementStatus } from "@/utils/settlement";

const NO_FILTERS = { q: "", project: "", vehicleNo: "", driver: "", location: "", projectType: "", from: "", to: "", ended: "" };

export interface OnRoadRow {
  deliveredOn?: string | null;
  historical?: boolean; // a Historical allotment: never delivered
  campaignState?: "ACTIVE" | "HALTED"; // Campaign Halt & Resume
  finalSettlement?: { paymentNumber: string; status: string } | null;
  finalSettlements?: { paymentNumber: string; status: string; driverName: string | null }[];
  clearanceId: string; trackingVehicle: string; allotment: string; projectCode?: string | null; trackupNumber: string; pifNumber: string;
  projectType: string | null; clientName: string | null; toLocation?: string | null; projectName: string | null; vehicleNo: string | null; driverNumber: string | null; oldDriverCode?: string | null; driverName: string | null;
  campaignFromDate: string | null; campaignToDate: string | null; deliveredAt: string | null; deliveredBy: string | null;
  requestedVehicleType?: string | null;
  dailyPayments: { count: number; pending: number; rejected: number; lastPaidUpTo: string | null };
}

/** Short daily-payment state for one on-road vehicle. */
export function dailyPaymentText(p: OnRoadRow["dailyPayments"]): string {
  if (!p.count) return "No daily payments yet";
  const parts = [`${p.count} payment${p.count > 1 ? "s" : ""}`];
  if (p.pending) parts.push(`${p.pending} pending RSOM`);
  if (p.rejected) parts.push(`${p.rejected} rejected`);
  if (p.lastPaidUpTo) parts.push(`up to ${formatDate(p.lastPaidUpTo)}`);
  return parts.join(" · ");
}

/**
 * On Road Vehicles (RBP + RSA): vehicles that were RSA-approved and delivered and are still on their project. Daily Vehicle
 * Payments start here and open the existing payment form (same workflow, permissions and approval by RSOM).
 */
export default function OnRoadVehicles({ role }: { role: "RBP" | "RSA" }) {
  const [f, setF] = useState(NO_FILTERS);
  const df = useDebounce(f, 300);
  // every filter works together with the search; the list is never paged
  const filterParams = (x: typeof f) => new URLSearchParams(Object.entries(x).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
  const qs = filterParams(df);
  const list = useApi<{ items: OnRoadRow[]; total: number; finalSettled: number; campaignEnded?: number; vehiclesInUse: number }>(`/settlements/on-road?${qs}`);
  const setFilter = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const exportExcel = async () => {
    setExporting(true);
    // the same filters as the list, without its page: the file holds every matching record
    const filters = filterParams(f);
    try {
      await downloadFile(`/settlements/on-road/export?${filters}`, "On-Road-Vehicles.xlsx");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setExporting(false);
    }
  };
  // Bulk Payment (RBP and RSA). The selection is kept by project vehicle id across searches and filters: changing or clearing a
  // filter never unselects anything; only unchecking, Clear Selection or a submitted payment does.
  const [picked, setPicked] = useState<Map<string, OnRoadRow>>(new Map());
  const [paying, setPaying] = useState<OnRoadRow[] | null>(null);
  // RBP only (the allotment routes are RBP routes): Vehicle Number -> Change Vehicle / Extend / Release, Driver -> Change Driver
  const canAct = role !== "RSA";
  const [acting, setActing] = useState<{ row: OnRoadRow; kind: "vehicle" | "driver" } | null>(null);
  const [haltFor, setHaltFor] = useState<{ row: OnRoadRow; mode: "halt" | "resume" } | null>(null);
  const rows = list.data?.items ?? [];
  // every selected vehicle, with the latest row data where it is on screen
  const fresh = new Map(rows.map((r) => [r.trackingVehicle, r]));
  const selected = [...picked.keys()].map((tv) => fresh.get(tv) ?? picked.get(tv)!);
  const shownPicked = rows.filter((r) => picked.has(r.trackingVehicle)).length;
  const allPicked = rows.length > 0 && shownPicked === rows.length;
  const clear = () => setPicked(new Map());
  const toggle = (r: OnRoadRow) => setPicked((s) => { const next = new Map(s); if (!next.delete(r.trackingVehicle)) next.set(r.trackingVehicle, r); return next; });
  // Select All adds every vehicle of the current filter; when all of them are selected it removes only those
  const toggleAll = () => setPicked((s) => { const next = new Map(s); for (const r of rows) if (allPicked) next.delete(r.trackingVehicle); else next.set(r.trackingVehicle, r); return next; });

  return (
    <AppShell role={role}>
      <div className="page-head">
        <div>
          <h1>On Road Vehicles</h1>
          <p className="muted">Delivered vehicles whose campaign is running. Enter Daily Vehicle Payments here; they go to RSOM for approval as before.</p>
        </div>
        <div className="inline ds-gap">
          <Link href={paymentsBase(role)} className="btn btn-outline">All Driver Payments</Link>
          <button type="button" className="btn btn-primary" disabled={exporting} aria-busy={exporting} onClick={exportExcel}>{exporting ? "Preparing…" : "Export Excel"}</button>
        </div>
      </div>
      {list.data && (
        <p data-section="vehicles-in-use">
          Total Vehicles In Use: <strong>{list.data.vehiclesInUse}</strong> · Showing <strong>{list.data.total}</strong> vehicle{list.data.total === 1 ? "" : "s"}
          {list.data.finalSettled > 0 && <span className="muted"> ({list.data.finalSettled} final-settled hidden; see Final Settlement)</span>}
          {!!list.data.campaignEnded && (
            <span className="muted"> · {list.data.campaignEnded} with an ended campaign {f.ended ? "shown" : "hidden"}{" "}
              <button type="button" className="link-btn" onClick={() => setFilter("ended", f.ended ? "" : "true")}>{f.ended ? "Hide" : "Show"}</button>
            </span>
          )}
        </p>
      )}
      <div className="filters-vehicle rsa-filters" data-section="on-road-filters">
        <input className="search-wide" placeholder="Search trackup no, PIF, client, location, vehicle no, driver" value={f.q} onChange={(e) => setFilter("q", e.target.value)} aria-label="Search on road vehicles" />
        <input aria-label="Project filter" placeholder="Project code / name" value={f.project} onChange={(e) => setFilter("project", e.target.value)} />
        <input aria-label="Vehicle number filter" placeholder="Vehicle no" value={f.vehicleNo} onChange={(e) => setFilter("vehicleNo", e.target.value)} />
        <input aria-label="Driver filter" placeholder="Driver name / number" value={f.driver} onChange={(e) => setFilter("driver", e.target.value)} />
        <input aria-label="Location filter" placeholder="Location" value={f.location} onChange={(e) => setFilter("location", e.target.value)} />
        <Select value={f.projectType} aria-label="Vertical filter" onChange={(e) => setFilter("projectType", e.target.value)}>
          <option value="">All verticals</option><option value="SIGNAGE">Signage</option><option value="ROADSHOW">Roadshow</option>
        </Select>
        <label className="rsa-range">Campaign from<DateInput value={f.from} aria-label="Campaign date from" onChange={(e) => setFilter("from", e.target.value)} /></label>
        <label className="rsa-range">to<DateInput value={f.to} min={f.from || undefined} aria-label="Campaign date to" onChange={(e) => setFilter("to", e.target.value)} /></label>
        <button type="button" className="btn btn-outline" onClick={() => setF(NO_FILTERS)} disabled={!Object.values(f).some((v) => v)}>Clear Filters</button>
      </div>
      {selected.length > 0 && (
        <div className="inline ds-gap" data-section="bulk-selection">
          <span><strong>{selected.length}</strong> vehicle{selected.length > 1 ? "s" : ""} selected{selected.length > shownPicked ? ` (${selected.length - shownPicked} not in the current filter)` : ""}</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setPaying(selected)}>Bulk Payment</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={clear}>Clear Selection</button>
        </div>
      )}
      {list.loading && !list.data ? (
        <Skeleton rows={6} />
      ) : list.error || !list.data ? (
        <ErrorState message={list.error ?? "Could not load on road vehicles"} onRetry={list.reload} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No vehicles on road" hint="A vehicle appears here once RSA has approved it and it has been delivered in Vehicle Deliver. Vehicles with a Final Settlement or an ended campaign are not listed; enter their payments in Driver Payments." />
      ) : (
        <div className="card">
          <TableWrap>
            <table className="table sticky-act" data-section="on-road-vehicles">
              <thead>
                <tr>
                  <th>
                    <input type="checkbox" aria-label="Select all vehicles" checked={allPicked}
                      ref={(el) => { if (el) el.indeterminate = shownPicked > 0 && !allPicked; }}
                      onChange={toggleAll} />
                  </th>
                  <th>Project Code</th><th>Trackup No</th><th>PIF No</th><th>Client</th><th>To Location</th><th>Vertical</th><th>Vehicle No</th><th>Driver</th><th>Campaign</th><th>Delivered</th><th>Daily Payments</th><th />
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((r) => (
                  <tr key={r.clearanceId} className={r.campaignState === "HALTED" ? "row-halted" : undefined}>
                    <td><input type="checkbox" aria-label={`Select PIF ${r.pifNumber}`} checked={picked.has(r.trackingVehicle)} onChange={() => toggle(r)} /></td>
                    <td className="num">{r.projectCode || "—"}</td>
                    <td className="num">{r.trackupNumber}</td>
                    <td className="num">{r.pifNumber}{r.historical && <><br /><small className="muted">Historical</small></>}</td>
                    <td>{r.clientName ?? "—"}</td>
                    <td data-col="to-location">{r.toLocation ?? "—"}</td>
                    <td><WorkspaceBadge type={r.projectType} /></td>
                    <td className="num">{canAct && r.vehicleNo ? <button type="button" className="link-btn" onClick={() => setActing({ row: r, kind: "vehicle" })} aria-label={`Vehicle actions for ${r.vehicleNo}`}>{r.vehicleNo}</button> : r.vehicleNo ?? "—"}{r.campaignState === "HALTED" && <><br /><CampaignBadge state="HALTED" /></>}{r.requestedVehicleType && <><br /><small className="muted">{r.requestedVehicleType}</small></>}</td>
                    <td>{canAct && r.driverName ? <button type="button" className="link-btn" onClick={() => setActing({ row: r, kind: "driver" })} aria-label={`Driver actions for ${r.driverName}`}>{r.driverName}</button> : r.driverName ?? "—"}{r.driverNumber ? <small className="muted oc-sub">{r.driverNumber}{r.oldDriverCode ? ` (Old: ${r.oldDriverCode})` : ""}</small> : null}</td>
                    <td>{r.campaignFromDate ? <div className="oc-range"><span>{formatDate(r.campaignFromDate)}</span><span className="muted">→ {formatDate(r.campaignToDate)}</span></div> : "—"}</td>
                    <td><div className="av-cell"><span>{formatDateTime(r.deliveredOn ?? r.deliveredAt)}</span>{r.deliveredBy && <small>by {r.deliveredBy}</small>}</div></td>
                    <td className="oc-pay">{dailyPaymentText(r.dailyPayments)}{(r.finalSettlements ?? []).map((x, _, all) => <span key={x.paymentNumber}><br /><small className="muted">Final {x.paymentNumber}{all.length > 1 && x.driverName ? ` (${x.driverName})` : ""} · {STATUS_LABEL[x.status as SettlementStatus]}</small></span>)}</td>
                    <td>
                      <div className="inline row-actions onroad-act">
                        {!r.finalSettlement && <Link href={dailyPaymentHref(role, r.trackingVehicle)} className="btn btn-primary btn-sm">+ Daily Vehicle Payment</Link>}
                        {r.historical && !r.finalSettlement && <Link href={`${paymentsBase(role)}/final?tv=${r.trackingVehicle}`} className="btn btn-outline btn-sm">Final Settlement</Link>}
                        {canAct && !r.historical && !r.finalSettlement && (r.campaignState === "HALTED"
                          ? <button type="button" className="btn btn-outline btn-sm btn-resume" onClick={() => setHaltFor({ row: r, mode: "resume" })} aria-label={`Resume campaign of ${r.vehicleNo}`}>Resume Campaign</button>
                          : <button type="button" className="btn btn-outline btn-sm btn-halt" onClick={() => setHaltFor({ row: r, mode: "halt" })} aria-label={`Halt campaign of ${r.vehicleNo}`}>Halt</button>)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      )}
      {haltFor?.mode === "halt" && <HaltModal row={haltFor.row} onClose={() => setHaltFor(null)} onDone={() => { setHaltFor(null); list.reload(); }} />}
      {haltFor?.mode === "resume" && <ResumeModal row={haltFor.row} onClose={() => setHaltFor(null)} onDone={() => { setHaltFor(null); list.reload(); }} />}
      {acting && <OnRoadActions row={acting.row} kind={acting.kind} onClose={() => setActing(null)} onDone={list.reload} />}
      {paying && (
        <BulkPaymentModal
          vehicles={paying}
          onClose={(submitted) => {
            setPaying(null);
            setPicked((s) => new Map([...s].filter(([tv]) => !submitted.includes(tv))));
            list.reload();
          }}
        />
      )}
    </AppShell>
  );
}
