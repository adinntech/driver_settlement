"use client";

import Link from "next/link";
import Select from "@/components/ui/Select";
import { useState } from "react";
import { Modal } from "@/components/ui/Ui";
import { useErrorState, useToast } from "@/context/ToastContext";
import { ApiError, request, uploadAttachment } from "@/services/api";
import type { Attachment } from "@/types/domain";
import { REJECTION_REASONS, MAX_REMARKS, financialLabel, outstandingText, validateRejection, type ClearanceDetail } from "@/utils/clearance";
import { formatInr } from "@/utils/format";
import { useActionDate } from "@/components/ui/ActionDate";
import CorrectAllotment, { type CorrectionKind } from "@/components/CorrectAllotment";

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong");

/** RSA: Approve / Reject bar at the bottom of the review page. Approval is disabled (with the reason) while the advance blocks it. */
export function ReviewActions({ d, onDone }: { d: ClearanceDetail; onDone: () => void }) {
  const [dlg, setDlg] = useState<"approve" | "reject" | null>(null);
  const pending = d.status === "YET_TO_APPROVE";
  return (
    <>
      <div className="cl-actions" data-section="review-actions">
        {!pending && <span className="muted">This allocation is already {d.status === "APPROVED" ? "approved" : "rejected"}.</span>}
        {pending && !d.canApprove && d.approveBlockedReason && <span className="text-danger" role="alert">Approval disabled: {d.approveBlockedReason}</span>}
        <button type="button" className="btn btn-primary" disabled={!d.canApprove} onClick={() => setDlg("approve")}>Approve Vehicle &amp; Driver</button>
        <button type="button" className="btn btn-outline btn-danger" disabled={!pending} onClick={() => setDlg("reject")}>Reject Vehicle &amp; Driver</button>
      </div>
      {dlg === "approve" && <ApproveDialog d={d} onClose={() => setDlg(null)} onDone={onDone} />}
      {dlg === "reject" && <RejectDialog d={d} onClose={() => setDlg(null)} onDone={onDone} />}
    </>
  );
}

function ApproveDialog({ d, onClose, onDone }: { d: ClearanceDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const when = useActionDate("Approval");
  const [busy, setBusy] = useState(false);
  const [, setError] = useErrorState<string | null>(null);
  async function go() {
    if (when.error) return setError(when.error);
    setBusy(true);
    setError(null);
    try {
      await request(`/rsa-clearances/${d._id}/approve`, "POST", { version: d.version, ...when.body });
      toast("Vehicle and driver approved");
      onDone();
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }
  return (
    <Modal title="Approve Vehicle & Driver" onClose={onClose}>
      <dl className="kv compact">
        <div><dt>Trackup Number</dt><dd>{d.trackupNumber}</dd></div>
        <div><dt>PIF Number</dt><dd>{d.pifNumber}</dd></div>
        <div><dt>Vehicle Number</dt><dd>{d.vehicleNo}</dd></div>
        <div><dt>Driver</dt><dd>{d.driverNumber} · {d.driverName}{d.oldDriverCode ? ` (Old: ${d.oldDriverCode})` : ""}</dd></div>
        <div><dt>Advance Verification</dt><dd>{financialLabel(d.financial.status)} ({outstandingText(d.financial.outstanding, d.financial.status)})</dd></div>
      </dl>
      <p className="muted">Approve this complete vehicle and driver allocation for on-road operations?</p>
      {when.field}
      <div className="actions-row">
        <button className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" onClick={go} disabled={busy}>{busy ? "Please wait…" : "Confirm Approval"}</button>
      </div>
    </Modal>
  );
}

function RejectDialog({ d, onClose, onDone }: { d: ClearanceDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState<string>(d.financial.status === "OUTSTANDING" ? "Outstanding Driver Advance" : "");
  const [remarks, setRemarks] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [, setError] = useErrorState<string | null>(null);
  const when = useActionDate("Rejection");
  const problems = validateRejection(reason, remarks);
  async function go() {
    if (problems.length || when.error) return setError([...problems, ...(when.error ? [when.error] : [])].join("; "));
    setBusy(true);
    setError(null);
    try {
      const attachments: Attachment[] = file ? [await uploadAttachment(file, "/rsa-clearances/attachments")] : [];
      await request(`/rsa-clearances/${d._id}/reject`, "POST", { version: d.version, reason, remarks: remarks.trim() || undefined, attachments, ...when.body });
      toast("Vehicle and driver rejected");
      onDone();
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }
  return (
    <Modal title="Reject Vehicle & Driver" onClose={onClose}>
      <p className="muted">{d.trackupNumber} · {d.pifNumber} · {d.vehicleNo} · {d.driverNumber} {d.driverName}{d.oldDriverCode ? ` (Old: ${d.oldDriverCode})` : ""} · Outstanding advance: {outstandingText(d.financial.outstanding, d.financial.status)}</p>
      <label className="field"><span>Rejection Reason *</span>
        <Select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Rejection reason">
          <option value="">Select a reason</option>{REJECTION_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </Select>
      </label>
      <label className="field"><span>Additional Remarks{reason === "Other" ? " *" : " (optional)"}</span>
        <textarea value={remarks} maxLength={MAX_REMARKS} rows={3} onChange={(e) => setRemarks(e.target.value)} aria-label="Additional remarks" />
      </label>
      <label className="field"><span>Supporting Attachment (optional)</span>
        <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="Supporting attachment" />
      </label>
      {when.field}
      <div className="actions-row">
        <button className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" onClick={go} disabled={busy || problems.length > 0}>{busy ? "Please wait…" : "Confirm Rejection"}</button>
      </div>
    </Modal>
  );
}

/**
 * RBP: change the vehicle / driver here (the existing allotment forms) while RSA has not approved them. A waiting allocation is
 * updated in place for RSA; a rejected one is then resubmitted as a new version. Once approved nothing can be changed here.
 */
export function RbpActions({ d, onDone }: { d: ClearanceDetail; onDone: () => void }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [correct, setCorrect] = useState<CorrectionKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [, setError] = useErrorState<string | null>(null);
  const when = useActionDate("Resubmission");
  if (d.status === "APPROVED") return null;
  const waiting = d.status === "YET_TO_APPROVE";
  async function go() {
    if (when.error) return setError(when.error);
    setBusy(true);
    setError(null);
    try {
      await request(`/on-road-vehicles/${d._id}/resubmit`, "POST", { ...when.body });
      toast("Allocation resubmitted for RSA approval");
      setConfirm(false);
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card cl-section" data-section="corrective-actions">
      <h3>{waiting ? "Change Vehicle or Driver" : "Corrective Actions"}</h3>
      <p className="muted">{waiting ? "The vehicle and driver can be changed until RSA approves them. RSA then reviews the changed allocation." : "Change the vehicle or driver if needed, then resubmit. The rejected version stays in the history."}</p>
      {!waiting && d.changedSinceSubmission && d.current && <div className="cl-flag warn">The allocation was changed after the rejection: now {d.current.vehicleNo} · {d.current.driverNumber} {d.current.driverName}.</div>}
      {!d.allocationActive && <div className="cl-flag bad" role="alert">No active vehicle and driver allocation exists; allot a vehicle and driver before resubmitting.</div>}
      <div className="actions-row">
        {d.current ? (
          <>
            <button type="button" className="btn btn-outline" onClick={() => setCorrect("vehicle")}>Change Vehicle</button>
            <button type="button" className="btn btn-outline" onClick={() => setCorrect("driver")}>{d.current.hasDriver ? "Change Driver" : "Assign Driver"}</button>
          </>
        ) : (
          <Link className="btn btn-outline" href="/rbp/vehicles/allotment">Allot Vehicle</Link>
        )}
        {!waiting && <button className="btn btn-primary" disabled={!d.canResubmit} onClick={() => setConfirm(true)}>Resubmit for RSA Approval</button>}
      </div>
      {correct && d.current && (
        <CorrectAllotment kind={correct} allotmentId={d.current.allotmentId} projectCode={d.projectCode} onClose={() => setCorrect(null)} onDone={() => { setCorrect(null); onDone(); }} />
      )}
      {confirm && (
        <Modal title="Resubmit for RSA Approval" onClose={() => setConfirm(false)}>
          <p className="muted">Resubmit {d.trackupNumber} ({d.pifNumber}) with the vehicle and driver currently allotted. A new version is created and RSA is notified. Approved budget: {formatInr(d.project.approvedBudgetAmount)}.</p>
          {when.field}
          <div className="actions-row">
            <button className="btn btn-outline" onClick={() => setConfirm(false)} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" onClick={go} disabled={busy}>{busy ? "Please wait…" : "Confirm Resubmission"}</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
