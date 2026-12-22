"use client";

import { useRef, useState, type ReactNode } from "react";
import { ChangeDriverModal } from "@/components/AllotmentModals";
import DateInput from "@/components/ui/DateInput";
import { ErrorState, Modal, Skeleton } from "@/components/ui/Ui";
import { useErrorState, useToast } from "@/context/ToastContext";
import { useApi } from "@/hooks/useApi";
import { request } from "@/services/api";
import type { AllotmentDetailData, AllotmentDriverRef } from "@/types/domain";
import { todayIst } from "@/utils/dates";
import { formatDate, formatDateTime } from "@/utils/format";
import type { OnRoadRow } from "@/components/OnRoadVehicles";

/** Campaign Halt & Resume (RBP): the server decides every rule; these forms only collect the answers and mirror the obvious checks. */
export type CampaignState = "ACTIVE" | "HALTED" | "RESUMED" | "COMPLETED";
export interface CampaignView {
  allotment: string; trackingVehicle: string; state: CampaignState; halted: boolean;
  campaignFrom: string | null; campaignTo: string | null; allotmentEnd: string | null; revisedEndDate: string | null;
  haltedDays: number; executionDays: number; elapsedDays: number;
  openHalt: { reference: string; haltDate: string; reason: string; expectedResumeDate: string | null; remarks: string | null; driver: { driverId: string; driverNumber: string | null; driverName: string | null } | null } | null;
  halts: { reference: string; cycle: number; status: "HALTED" | "RESUMED"; haltDate: string; resumeDate: string | null; haltDays: number | null; reason: string; salaryIncluded: boolean | null; resumeOption: "SAME" | "NEW" | null }[];
  timeline: { at: string; type: string; title: string; detail: string | null; by: string | null }[];
}

export const STATE_LABEL: Record<CampaignState, string> = { ACTIVE: "Active", HALTED: "Halted", RESUMED: "Resumed", COMPLETED: "Completed" };
export const CampaignBadge = ({ state }: { state: CampaignState }) => <span className={`camp-badge camp-${state.toLowerCase()}`}>{STATE_LABEL[state]}</span>;

export function CampaignTimeline({ view }: { view: CampaignView }) {
  return (
    <ol className="camp-timeline" data-section="campaign-timeline">
      {view.timeline.map((t, i) => (
        <li key={`${t.at}-${i}`} className={`tl-${t.type.toLowerCase()}`}>
          <div className="tl-head"><strong>{t.title}</strong><small className="muted">{formatDateTime(t.at)}{t.by ? ` · ${t.by}` : ""}</small></div>
          {t.detail && <div className="tl-detail">{t.detail}</div>}
        </li>
      ))}
    </ol>
  );
}

const Choice = ({ checked, onChange, title, pill, tone, children }: { checked: boolean; onChange: () => void; title: string; pill?: string; tone?: "ok" | "warn"; children?: ReactNode }) => (
  <label className={`onroad-choice${checked ? " on" : ""}`}>
    <input type="radio" checked={checked} onChange={onChange} />
    <span className="oc-text"><strong>{title}</strong>{children && <small className="muted">{children}</small>}</span>
    {pill && <span className={`oc-pill oc-pill-${tone ?? "ok"}`}>{pill}</span>}
  </label>
);
/** A form row with its label above the control (the popup is narrow). */
const Fld = ({ label, req, hint, children }: { label: string; req?: boolean; hint?: string; children: ReactNode }) => (
  <label className="hfld"><span>{label}{req && <span className="req"> *</span>}</span>{children}{hint && <small className="muted">{hint}</small>}</label>
);
const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <section className="onroad-sec"><h4><span className="step-n">{n}</span>{title}</h4>{children}</section>
);

// ---------------------------------------------------------------- Halt
export function HaltModal({ row, onClose, onDone }: { row: OnRoadRow; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const today = todayIst();
  const [f, setF] = useState({ reason: "", haltDate: today, expectedResumeDate: "", remarks: "" });
  const [, setErrors] = useErrorState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const inflight = useRef(false);
  async function submit() {
    const e: string[] = [];
    if (!f.reason.trim()) e.push("Halt reason is required");
    if (!f.haltDate) e.push("Halt date is required");
    else if (f.haltDate > today) e.push("The halt date cannot be in the future");
    if (f.expectedResumeDate && f.haltDate && f.expectedResumeDate < f.haltDate) e.push("Expected resume date cannot be before the halt date");
    setErrors(e);
    if (e.length || inflight.current) return;
    inflight.current = true;
    setBusy(true);
    try {
      await request(`/vehicle-allotments/${row.allotment}/halt`, "POST", { reason: f.reason, haltDate: f.haltDate, expectedResumeDate: f.expectedResumeDate || undefined, remarks: f.remarks || undefined });
      toast(`Campaign halted: ${row.vehicleNo ?? ""}`);
      onDone();
    } catch (err) {
      setErrors([(err as Error).message]);
      inflight.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal title={`Halt Campaign · ${row.vehicleNo ?? ""}`} onClose={onClose} className="modal-onroad modal-halt">
      <div className="onroad-body">
        <div className="halt-note" role="note">
          <strong>What happens when you halt</strong>
          <ul>
            {row.driverName && <li><b>{row.driverName}</b> is released and can be assigned to another project.</li>}
            <li>No salary or payment accrues for the halted days.</li>
            <li>The vehicle stays on this campaign; its history is kept.</li>
          </ul>
        </div>
        <section className="onroad-sec">
          <h4>Halt Details</h4>
          <div className="hform">
            <Fld label="Halt Reason" req>
              <textarea rows={3} value={f.reason} maxLength={300} aria-label="Halt Reason" onChange={(e) => setF((s) => ({ ...s, reason: e.target.value }))} placeholder="Why is the campaign being halted?" />
            </Fld>
            <div className="hform-2">
              <Fld label="Halt Date" req>
                <DateInput value={f.haltDate} max={today} min={row.campaignFromDate ?? undefined} aria-label="Halt Date" onChange={(e) => setF((s) => ({ ...s, haltDate: e.target.value }))} />
              </Fld>
              <Fld label="Expected Resume Date" hint="Optional">
                <DateInput value={f.expectedResumeDate} min={f.haltDate || undefined} aria-label="Expected Resume Date" onChange={(e) => setF((s) => ({ ...s, expectedResumeDate: e.target.value }))} />
              </Fld>
            </div>
            <Fld label="Remarks" hint="Optional">
              <textarea rows={2} value={f.remarks} maxLength={300} aria-label="Remarks" onChange={(e) => setF((s) => ({ ...s, remarks: e.target.value }))} />
            </Fld>
          </div>
        </section>
      </div>
      <div className="inline onroad-foot">
        <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? "Halting…" : "Confirm Halt"}</button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Resume
export function ResumeModal({ row, onClose, onDone }: { row: OnRoadRow; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const camp = useApi<CampaignView>(`/vehicle-allotments/${row.allotment}/campaign`);
  const detail = useApi<AllotmentDetailData>(`/vehicle-allotments/${row.allotment}`);
  const [option, setOption] = useState<"SAME" | "NEW" | "">("");
  const [salary, setSalary] = useState<"" | "YES" | "NO">("");
  const [salaryReason, setSalaryReason] = useState("");
  const [asNew, setAsNew] = useState(false);
  const [, setErrors] = useErrorState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const inflight = useRef(false);

  const halt = camp.data?.openHalt;
  if (!camp.data || !detail.data || !halt) {
    return (
      <Modal title={`Resume Campaign · ${row.vehicleNo ?? ""}`} onClose={onClose} className="modal-onroad modal-halt">
        <div className="onroad-body">
          {camp.error || detail.error ? <ErrorState message={camp.error ?? detail.error ?? ""} onRetry={() => { camp.reload(); detail.reload(); }} /> : camp.data && !halt ? <p className="muted">This campaign is not halted.</p> : <Skeleton rows={3} />}
        </div>
      </Modal>
    );
  }
  const d = detail.data.driver;
  const orig: AllotmentDriverRef = { driverId: halt.driver?.driverId ?? "", driverNumber: halt.driver?.driverNumber ?? null, driverName: halt.driver?.driverName ?? null, driverType: d?.driverType ?? null, mobileNumber: d?.mobileNumber ?? null, oldDriverCode: d?.oldDriverCode ?? null, assignedAt: d?.assignedAt ?? null };
  const today = todayIst();
  const haltedDays = today > halt.haltDate ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${halt.haltDate}T00:00:00Z`)) / 86_400_000) : 0;
  const available = d?.status === "AVAILABLE";
  const plural = `${haltedDays} day${haltedDays === 1 ? "" : "s"}`;

  if (asNew) {
    return (
      <ChangeDriverModal resume target={{ _id: row.allotment, vehicleNo: row.vehicleNo ?? "", trackupNumber: row.trackupNumber, pifNumber: row.pifNumber, projectName: row.projectName ?? undefined }}
        current={orig} onClose={() => setAsNew(false)} onDone={onDone} />
    );
  }
  async function submitSame() {
    const e: string[] = [];
    if (!salary) e.push("Say whether salary is included for the halted days");
    if (salary === "YES" && !salaryReason.trim()) e.push("Give the reason for including salary for the halted days");
    setErrors(e);
    if (e.length || inflight.current) return;
    inflight.current = true;
    setBusy(true);
    try {
      await request(`/vehicle-allotments/${row.allotment}/resume`, "POST", { option: "SAME", salaryIncluded: salary === "YES", salaryReason: salaryReason || undefined });
      toast(`Campaign resumed with ${orig.driverName ?? "the same driver"}`);
      onDone();
    } catch (err) {
      setErrors([(err as Error).message]);
      inflight.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal title={`Resume Campaign · ${row.vehicleNo ?? ""}`} onClose={onClose} className="modal-onroad modal-halt">
      <div className="onroad-body">
        <section className="onroad-sec" data-section="halt-summary">
          <h4>Halt Summary</h4>
          <dl className="onroad-kv">
            <div><dt>Halted Since</dt><dd><strong className="num onroad-key">{formatDate(halt.haltDate)}</strong></dd></div>
            <div><dt>Halted Days So Far</dt><dd>{plural}</dd></div>
            <div><dt>Original Driver</dt><dd>{[orig.driverNumber, orig.driverName].filter(Boolean).join(" · ") || "—"}</dd></div>
            <div><dt>Expected Resume</dt><dd>{halt.expectedResumeDate ? formatDate(halt.expectedResumeDate) : "—"}</dd></div>
            <div className="wide"><dt>Reason</dt><dd>{halt.reason}</dd></div>
          </dl>
        </section>
        <Step n={1} title="Who drives on resume?">
          <div className="onroad-choices" role="radiogroup" aria-label="Driver on resume">
            <Choice checked={option === "SAME"} onChange={() => setOption("SAME")} title={`Same driver: ${orig.driverNumber ?? ""} ${orig.driverName ?? ""}`.trim()}
              pill={available ? "Available now" : "Not available"} tone={available ? "ok" : "warn"}>
              {available ? "Continue with the original driver." : `${d?.status ? d.status.replace(/_/g, " ").toLowerCase() + ": " : ""}the server will refuse until the driver is free.`}
            </Choice>
            <Choice checked={option === "NEW"} onChange={() => setOption("NEW")} title="Assign a new driver">
              Uses Change Driver: the original driver stays in the history and the new driver goes through RSA clearance.
            </Choice>
          </div>
        </Step>
        {option === "SAME" && (
          <Step n={2} title={`Salary for the halted days (${plural})`}>
            <div className="onroad-choices" role="radiogroup" aria-label="Salary for the halted days">
              <Choice checked={salary === "YES"} onChange={() => setSalary("YES")} title="Yes, include salary for the halted days">Paid at the same per-day rate as a working day; Sundays follow the campaign&apos;s Sunday-halt rule.</Choice>
              <Choice checked={salary === "NO"} onChange={() => setSalary("NO")} title="No, exclude salary for the halted days">The halted days are removed from the driver&apos;s salary days.</Choice>
            </div>
            <Fld label="Reason" req={salary === "YES"} hint={salary === "YES" ? undefined : "Optional"}>
              <textarea rows={2} value={salaryReason} maxLength={300} aria-label="Salary reason" onChange={(e) => setSalaryReason(e.target.value)} placeholder="Recorded with the salary decision" />
            </Fld>
          </Step>
        )}
      </div>
      <div className="inline onroad-foot">
        <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        {option === "NEW" ? (
          <button type="button" className="btn btn-primary" onClick={() => setAsNew(true)}>Continue</button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={submitSame} disabled={busy || option !== "SAME"}>{busy ? "Resuming…" : "Resume Campaign"}</button>
        )}
      </div>
    </Modal>
  );
}
