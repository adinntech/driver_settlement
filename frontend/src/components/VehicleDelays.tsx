"use client";

import { useState } from "react";
import { ApprovalBadge } from "@/components/ApprovalTimeline";
import ReadMore from "@/components/ui/ReadMore";
import Select from "@/components/ui/Select";
import TableWrap from "@/components/ui/TableWrap";
import { ConfirmDialog, EmptyState, ErrorState, Skeleton } from "@/components/ui/Ui";
import WorkspaceBadge from "@/components/ui/WorkspaceBadge";
import { useToast } from "@/context/ToastContext";
import { useApi } from "@/hooks/useApi";
import { useDebounce } from "@/hooks/useDebounce";
import { request } from "@/services/api";
import type { CampaignExtension } from "@/types/domain";
import { formatDate, formatDateTime } from "@/utils/format";

const LIMIT = 10;

/** RSOM: approve or reject vehicle delays. An approved delay goes back to RBP for the extra budget, which RSOM then approves as usual. */
export default function VehicleDelays() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounce(q, 300);
  const [status, setStatus] = useState("PENDING");
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), limit: String(LIMIT), ...(status ? { status } : {}), ...(dq.trim() ? { q: dq.trim() } : {}) });
  const list = useApi<{ items: (CampaignExtension & { projectCode?: string | null })[]; total: number }>(`/campaign-extensions/delays?${qs}`);
  const [act, setAct] = useState<{ r: CampaignExtension; approve: boolean } | null>(null);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / LIMIT));

  async function decide() {
    if (!act || busy) return;
    if (!act.approve && !remarks.trim()) return toast("Rejection reason is required", "error");
    setBusy(true);
    try {
      await request(`/campaign-extensions/${act.r._id}/${act.approve ? "approve" : "reject"}`, "POST", { remarks: remarks.trim() || undefined });
      toast(act.approve ? "Vehicle delay approved. RBP will add the budget." : "Vehicle delay rejected. RBP has been notified.");
      setAct(null);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
      list.reload();
    }
  }
  const open = (r: CampaignExtension, approve: boolean) => { setRemarks(""); setAct({ r, approve }); };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Vehicle Delay Approvals</h1>
          <p className="muted">Vehicles returning after their campaign end date. Once approved, RBP adds the extra budget and sends it to you in Budget Approvals.</p>
        </div>
      </div>
      <div className="card">
        <div className="filters filters-rsom">
          <input placeholder="Client, trackup no, PIF, vehicle no, driver" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search vehicle delays" />
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Delay status">
            <option value="">All statuses</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option>
          </Select>
        </div>
        {list.loading && !list.data ? <Skeleton rows={5} /> : list.error && !list.data ? <ErrorState message={list.error} onRetry={list.reload} /> : !list.data?.items.length ? (
          <EmptyState title="No vehicle delays to show" hint="Delays sent by RBP appear here." />
        ) : (
          <>
            <TableWrap>
              <table className="table sticky-act" data-section="vehicle-delays">
                <thead><tr><th>Project Code</th><th>Trackup No</th><th>PIF No</th><th>Vertical</th><th>Client</th><th>Vehicle No</th><th>Driver</th><th>End Date</th><th>Reason</th><th>Attachments</th><th>Requested</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {list.data.items.map((r) => (
                    <tr key={r._id} className={r.delayDecision === "PENDING" ? "row-pending" : ""}>
                      <td className="num">{r.projectCode || "—"}</td>
                      <td className="num">{r.trackupNumber}</td>
                      <td className="num">{r.pifNumber}</td>
                      <td><WorkspaceBadge type={r.projectType} /></td>
                      <td>{r.clientName}</td>
                      <td className="num">{r.vehicleNo ?? "—"}</td>
                      <td>{r.driverName ?? "—"}</td>
                      <td><div className="oc-range"><span>{formatDate(r.fromDate)}</span><span className="muted">→ {formatDate(r.toDate)}</span></div></td>
                      <td className="cell-text"><ReadMore>{r.reason}</ReadMore></td>
                      <td>{r.attachments.length ? r.attachments.map((a) => <div key={a.url}><a className="link-btn" href={a.url} target="_blank" rel="noreferrer">{a.name}</a></div>) : "—"}</td>
                      <td><div className="av-cell"><span>{formatDateTime(r.createdAt)}</span><small>by {r.requestedBy}</small></div></td>
                      <td><div className="av-cell"><ApprovalBadge status={r.delayDecision ?? "PENDING"} />{r.delayRemarks && <small>{r.delayRemarks}</small>}</div></td>
                      <td>
                        {r.status === "DELAY_PENDING" && (
                          <div className="inline row-actions">
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => open(r, true)}>Approve</button>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => open(r, false)}>Reject</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <div className="pager">
              <span className="muted">{list.data.total} delay(s) · page {page} of {pages}</span>
              <div className="inline">
                <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                <button className="btn btn-outline btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
              </div>
            </div>
          </>
        )}
      </div>
      {act && (
        <ConfirmDialog title={act.approve ? "Approve this vehicle delay?" : "Reject this vehicle delay?"} confirmLabel={act.approve ? "Approve" : "Reject"} busy={busy} onCancel={() => setAct(null)} onConfirm={decide}
          message={`${act.r.clientName} · ${act.r.vehicleNo ?? act.r.pifNumber} · ${formatDate(act.r.fromDate)} to ${formatDate(act.r.toDate)}`}>
          <label className="field"><span>{act.approve ? "Remarks (optional)" : "Rejection reason *"}</span><textarea rows={3} maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        </ConfirmDialog>
      )}
    </>
  );
}
