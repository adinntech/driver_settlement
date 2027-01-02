"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import AppShell from "@/components/AppShell";
import ProofUpload, { proofError } from "@/components/ProofUpload";
import DateInput from "@/components/ui/DateInput";
import StatCard from "@/components/ui/StatCard";
import TableWrap from "@/components/ui/TableWrap";
import { ConfirmDialog, EmptyState, ErrorState, Modal, Skeleton } from "@/components/ui/Ui";
import WorkspaceBadge from "@/components/ui/WorkspaceBadge";
import { useErrorState, useToast } from "@/context/ToastContext";
import { useApi } from "@/hooks/useApi";
import { useDebounce } from "@/hooks/useDebounce";
import { request, uploadAttachment } from "@/services/api";
import type { Attachment, CampaignExtension } from "@/types/domain";
import { EXPIRING_CHANGED, EXTENSION_LABEL, MAX_PROOF_MB, STAGES, canComplete, countdown, stageOf, stageText, stageTone, extensionErrors, extensionStatusText, nextDay, type AutoComplete, type ExtensionForm, type Stage } from "@/utils/campaignExtension";
import { formatDate, formatDateTime } from "@/utils/format";

interface Row {
  trackingVehicle: string; projectCode?: string | null; trackupNumber: string; pifNumber: string; projectType: string | null; clientName: string | null; toLocation: string | null; vehicleNo: string | null;
  driverName: string | null; campaignFromDate: string | null; campaignToDate: string; halted: boolean; released: boolean; completionConfirmed: boolean; request: CampaignExtension | null;
  daysLeft: number | null; autoComplete?: AutoComplete;
}
interface Bd { _id: string; name: string; employeeCode: string | null; email: string | null }

const Fld = ({ label, req, hint, children }: { label: string; req?: boolean; hint?: string; children: ReactNode }) => (
  <div className="hfld"><span>{label}{req && <span className="req"> *</span>}</span>{children}{hint && <small className="muted">{hint}</small>}</div>
);

/** Live clock to the automatic completion. It ticks by itself, so the table is not drawn again every second. */
function Countdown({ value }: { value: AutoComplete }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const c = countdown(value, now);
  return <span className="exp-clock" title={c.waiting ? `Starts ${formatDateTime(value.from!)}` : `Completes ${formatDateTime(value.at)}`}>{c.text}</span>;
}

/** Expiring Campaigns (RBP): On Road campaigns ending within 5 days. Complete, Campaign Extend (Roadshow) or Vehicle Delay. */
export default function ExpiringCampaigns() {
  const router = useRouter();
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounce(q, 300);
  const list = useApi<{ items: Row[]; total: number; days: number }>(`/campaign-extensions/expiring${dq.trim() ? `?q=${encodeURIComponent(dq.trim())}` : ""}`);
  const [stage, setStage] = useState<Stage | null>(null);
  const { reload } = list;
  useEffect(() => {
    const t = setInterval(reload, 60_000); // days and finished countdowns move on without a page refresh
    return () => clearInterval(t);
  }, [reload]);
  const all = list.data?.items ?? [];
  const rows = stage === null ? all : all.filter((r) => stageOf(r) === stage);
  const changed = () => {
    list.reload();
    window.dispatchEvent(new Event(EXPIRING_CHANGED));
  };
  const [completing, setCompleting] = useState<Row | null>(null);
  const [cancelling, setCancelling] = useState<Row | null>(null);
  const [extending, setExtending] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const budgetHref = (tv: string) => `/rbp/budget?vehicle=${tv}`;

  async function run(path: string, done: string) {
    if (busy) return;
    setBusy(true);
    try {
      await request(path, "POST", {});
      toast(done);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
      setCompleting(null);
      setCancelling(null);
      changed();
    }
  }

  return (
    <AppShell role="RBP">
      <div className="page-head">
        <div>
          <h1>Expiring Campaigns</h1>
          <p className="muted">On road campaigns ending within {list.data?.days ?? 5} days. Without any action, the vehicle and driver become Available 3 working hours after the end date.</p>
        </div>
      </div>
      <div className="stat-row exp-cards">
        {STAGES.map((s) => (
          <StatCard key={s} label={s === "HOURS" ? "3 Hrs" : `${s} Day${s === 1 ? "" : "s"}`} value={all.filter((r) => stageOf(r) === s).length} tone={`exp-${stageTone(s)}`} active={stage === s}
            onClick={() => setStage(stage === s ? null : s)} />
        ))}
      </div>
      <div className="filters-vehicle rsa-filters">
        <input className="search-wide" placeholder="Search trackup no, PIF, client, location, vehicle no, driver" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search expiring campaigns" />
      </div>
      {list.loading && !list.data ? <Skeleton rows={6} /> : list.error && !list.data ? <ErrorState message={list.error} onRetry={list.reload} /> : !rows.length ? (
        <EmptyState title="No expiring campaigns" hint="A delivered vehicle appears here 5 days before its campaign ends." />
      ) : (
        <div className="card">
          <TableWrap>
            <table className="table sticky-act" data-section="expiring-campaigns">
              <thead>
                <tr><th>Project Code</th><th>Trackup No</th><th>PIF No</th><th>Client</th><th>To Location</th><th>Vertical</th><th>Vehicle No</th><th>Driver</th><th>Campaign</th><th>Expires In</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.trackingVehicle} className={r.autoComplete ? "row-expiring" : ""}>
                    <td className="num">{r.projectCode || "—"}</td>
                    <td className="num">{r.trackupNumber}</td>
                    <td className="num">{r.pifNumber}</td>
                    <td>{r.clientName ?? "—"}</td>
                    <td>{r.toLocation ?? "—"}</td>
                    <td><WorkspaceBadge type={r.projectType} /></td>
                    <td className="num">{r.vehicleNo ?? "—"}</td>
                    <td>{r.driverName ?? "—"}</td>
                    <td><div className="oc-range"><span>{formatDate(r.campaignFromDate)}</span><span className="muted">→ {formatDate(r.campaignToDate)}</span></div></td>
                    <td>
                      {r.autoComplete ? <span className="badge exp-badge exp-red"><Countdown key={r.autoComplete.at} value={r.autoComplete} /></span>
                        : stageOf(r) ? <span className={`badge exp-badge exp-${stageTone(stageOf(r)!)}`}>{stageText(r.daysLeft!)}</span> : "—"}
                    </td>
                    <td>
                      {r.request ? (
                        <div className="av-cell"><span>{EXTENSION_LABEL[r.request.type]} to {formatDate(r.request.toDate)}</span><small>{extensionStatusText(r.request.status)}{r.released ? " · vehicle no longer on road" : ""}</small></div>
                      ) : r.halted ? "Halted" : r.completionConfirmed ? "Completes on the end date" : "—"}
                    </td>
                    <td>
                      <div className="inline row-actions onroad-act">
                        {r.request ? (
                          <>
                            {["BUDGET_REQUIRED", "BUDGET_REJECTED"].includes(r.request.status) && <button type="button" className="btn btn-primary btn-sm" onClick={() => router.push(budgetHref(r.trackingVehicle))}>{r.request.status === "BUDGET_REJECTED" ? "Edit Budget" : "Add Budget"}</button>}
                            {r.request.status !== "BUDGET_PENDING" && <button type="button" className="btn btn-outline btn-sm" onClick={() => setCancelling(r)}>Cancel Request</button>}
                          </>
                        ) : r.halted ? (
                          <small className="muted">Resume the campaign first</small>
                        ) : (
                          <>
                            {!r.completionConfirmed && canComplete(r) && <button type="button" className="btn btn-primary btn-sm" onClick={() => setCompleting(r)}>Complete</button>}
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => setExtending(r)}>Extend</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </div>
      )}
      {completing && (
        <ConfirmDialog title={`Complete campaign · ${completing.vehicleNo ?? completing.pifNumber}`} confirmLabel="Complete" busy={busy}
          message={`The campaign ends on ${formatDate(completing.campaignToDate)}. The vehicle and driver become Available as soon as that date is over.`}
          onCancel={() => setCompleting(null)} onConfirm={() => run(`/campaign-extensions/vehicles/${completing.trackingVehicle}/complete`, "Campaign marked as completed")} />
      )}
      {cancelling?.request && (
        <ConfirmDialog title="Cancel this request?" confirmLabel="Cancel Request" busy={busy} message={`The campaign keeps its end date ${formatDate(cancelling.campaignToDate)}.`}
          onCancel={() => setCancelling(null)} onConfirm={() => run(`/campaign-extensions/${cancelling.request!._id}/cancel`, "Request cancelled")} />
      )}
      {extending && (
        <ExtendCampaignModal row={extending} onClose={() => setExtending(null)}
          onDone={(type) => {
            setExtending(null); // the page stays mounted behind the next one
            changed();
            if (type === "CAMPAIGN_EXTENDED") router.push(budgetHref(extending.trackingVehicle));
            else toast("Vehicle delay sent to RSOM for approval");
          }} />
      )}
    </AppShell>
  );
}

export function ExtendCampaignModal({ row, onClose, onDone }: { row: Pick<Row, "trackingVehicle" | "projectType" | "vehicleNo" | "pifNumber" | "campaignToDate">; onClose: () => void; onDone: (type: ExtensionForm["type"]) => void }) {
  const roadshow = row.projectType === "ROADSHOW";
  const [f, setF] = useState<ExtensionForm>({ type: roadshow ? "" : "VEHICLE_DELAY", billing: "", bdId: "", bdEmployeeCode: "", proof: null, reason: "", attachments: [], toDate: "" });
  const [bd, setBd] = useState<Bd | null>(null);
  const [, setErrors] = useErrorState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const inflight = useRef(false);
  const set = (patch: Partial<ExtensionForm>) => setF((s) => ({ ...s, ...patch }));
  const extend = f.type === "CAMPAIGN_EXTENDED";

  async function pickProof(file: File | undefined) {
    if (!file) return;
    const bad = !/\.pdf$/i.test(file.name) ? "Only a PDF file is allowed" : file.size > MAX_PROOF_MB * 1024 * 1024 ? `File is too large (maximum ${MAX_PROOF_MB} MB)` : proofError(file);
    if (bad) return setErrors([bad]);
    setUploading(true);
    try {
      set({ proof: await uploadAttachment(file, "/campaign-extensions/proof") });
    } catch (e) {
      setErrors([(e as Error).message]);
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    const e = extensionErrors(f, row.campaignToDate, !!bd && !bd.employeeCode);
    setErrors(e);
    if (e.length || inflight.current) return;
    inflight.current = true;
    setBusy(true);
    try {
      const { type, toDate } = f;
      await request(`/campaign-extensions/vehicles/${row.trackingVehicle}`, "POST", extend
        ? { type, toDate, billing: f.billing, bdId: f.bdId, bdEmployeeCode: f.bdEmployeeCode || undefined, proof: f.proof }
        : { type, toDate, reason: f.reason, attachments: f.attachments });
      onDone(type);
    } catch (err) {
      setErrors([(err as Error).message]);
      inflight.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal title={`Extend · ${row.vehicleNo ?? row.pifNumber}`} onClose={onClose} className="modal-onroad modal-halt">
      <div className="onroad-body">
        <section className="onroad-sec">
          <h4>Extension Type</h4>
          <div className="seg" role="group" aria-label="Extension type">
            {roadshow && <button type="button" className={extend ? "on" : ""} aria-pressed={extend} onClick={() => set({ type: "CAMPAIGN_EXTENDED" })}>Campaign Extend</button>}
            <button type="button" className={f.type === "VEHICLE_DELAY" ? "on" : ""} aria-pressed={f.type === "VEHICLE_DELAY"} onClick={() => set({ type: "VEHICLE_DELAY" })}>Vehicle Delay</button>
          </div>
        </section>
        {f.type && (
          <section className="onroad-sec">
            <h4>{extend ? "Campaign Extend" : "Vehicle Delay"} Details</h4>
            <div className="hform">
              {extend ? (
                <>
                  <Fld label="Billing" req>
                    <div className="seg" role="group" aria-label="Billing">
                      <button type="button" className={f.billing === "BILLABLE" ? "on" : ""} aria-pressed={f.billing === "BILLABLE"} onClick={() => set({ billing: "BILLABLE" })}>Billable</button>
                      <button type="button" className={f.billing === "FOC" ? "on" : ""} aria-pressed={f.billing === "FOC"} onClick={() => set({ billing: "FOC" })}>FOC</button>
                    </div>
                  </Fld>
                  {f.billing && (
                    <>
                      <BdPicker value={bd} onError={(m) => setErrors([m])} onChange={(x) => { setBd(x); set({ bdId: x?._id ?? "", bdEmployeeCode: "" }); }} />
                      {bd && !bd.employeeCode && (
                        <Fld label="Employee Code" req hint={`${bd.name} has no employee code yet. It is saved for the next time.`}>
                          <input value={f.bdEmployeeCode} maxLength={30} aria-label="Employee Code" onChange={(e) => set({ bdEmployeeCode: e.target.value })} />
                        </Fld>
                      )}
                      <Fld label="Proof of Extension" req hint={`PDF, maximum ${MAX_PROOF_MB} MB`}>
                        <input type="file" accept=".pdf,application/pdf" disabled={uploading || busy} aria-label="Proof of Extension" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; void pickProof(file); }} />
                        {uploading && <small className="muted">Uploading…</small>}
                        {f.proof && <span className="chg-file">{f.proof.name}<button type="button" className="icon-btn" aria-label={`Remove ${f.proof.name}`} onClick={() => set({ proof: null })}>✕</button></span>}
                      </Fld>
                    </>
                  )}
                </>
              ) : (
                <>
                  <Fld label="Delay Reason" req>
                    <textarea rows={3} maxLength={500} value={f.reason} aria-label="Delay Reason" placeholder="e.g. night travel, vehicle repair" onChange={(e) => set({ reason: e.target.value })} />
                  </Fld>
                  <Fld label="Attachments" hint="Optional: images or PDF">
                    <ProofUpload value={f.attachments} label="Delay attachments" path="/campaign-extensions/attachments" disabled={busy} onBusy={setUploading} onError={(m) => setErrors([m])} onChange={(attachments: Attachment[]) => set({ attachments })} />
                  </Fld>
                </>
              )}
              <Fld label={extend ? "Extend Until" : "Delayed Until"} req hint={`Current end date: ${formatDate(row.campaignToDate)}`}>
                <DateInput value={f.toDate} min={nextDay(row.campaignToDate)} aria-label="New end date" onChange={(e) => set({ toDate: e.target.value })} />
              </Fld>
            </div>
          </section>
        )}
      </div>
      <div className="inline row-actions onroad-foot">
        <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Close</button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={busy || uploading || !f.type}>{busy ? "Saving…" : extend ? "Next" : "Send for Approval"}</button>
      </div>
    </Modal>
  );
}

/** BD search by name, employee code or email, with "New" beside it for a person who is not in the list. */
function BdPicker({ value, onChange, onError }: { value: Bd | null; onChange: (bd: Bd | null) => void; onError: (message: string) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounce(q, 250);
  const [rows, setRows] = useState<Bd[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [n, setN] = useState({ name: "", employeeCode: "", email: "" });
  const [busy, setBusy] = useState(false);
  const onErrorRef = useRef(onError);
  useEffect(() => { onErrorRef.current = onError; });
  useEffect(() => {
    if (!dq.trim()) return;
    let live = true;
    request<Bd[]>(`/campaign-extensions/bd?q=${encodeURIComponent(dq.trim())}`).then((r) => live && setRows(r)).catch((e) => live && onErrorRef.current((e as Error).message));
    return () => { live = false; };
  }, [dq]);

  async function add() {
    if (!n.name.trim() || !n.employeeCode.trim()) return onError("BD name and employee code are required");
    setBusy(true);
    try {
      onChange(await request<Bd>("/campaign-extensions/bd", "POST", n));
      setAdding(false);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (value)
    return (
      <Fld label="BD" req>
        <div className="inline ds-gap"><span><strong>{value.name}</strong> <small className="muted">{[value.employeeCode, value.email].filter(Boolean).join(" · ")}</small></span>
          <button type="button" className="link-btn" onClick={() => { onChange(null); setQ(""); setRows(null); }}>Change</button></div>
      </Fld>
    );
  return (
    <Fld label="BD" req>
      <div className="bd-search">
        <input value={q} placeholder="Search name, employee code or email" aria-label="Search BD" onChange={(e) => setQ(e.target.value)} />
        <button type="button" className="btn btn-outline" onClick={() => setAdding((x) => !x)}>{adding ? "Close" : "+ New"}</button>
      </div>
      {adding ? (
        <div className="hform bd-new">
          <div className="hform-2">
            <Fld label="Name" req><input value={n.name} maxLength={100} aria-label="BD name" onChange={(e) => setN({ ...n, name: e.target.value })} /></Fld>
            <Fld label="Employee Code" req><input value={n.employeeCode} maxLength={30} aria-label="BD employee code" onChange={(e) => setN({ ...n, employeeCode: e.target.value })} /></Fld>
          </div>
          <Fld label="Email" hint="Optional"><input type="email" value={n.email} maxLength={150} aria-label="BD email" onChange={(e) => setN({ ...n, email: e.target.value })} /></Fld>
          <div><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={add}>{busy ? "Adding…" : "Add BD"}</button></div>
        </div>
      ) : dq.trim() && rows && (
        <div className="proj-results">
          {rows.map((b) => <button key={b._id} type="button" className="bd-opt" onClick={() => onChange(b)}><strong>{b.name}</strong><small className="muted">{[b.employeeCode ?? "No employee code", b.email].filter(Boolean).join(" · ")}</small></button>)}
          {!rows.length && <small className="muted">No BD found. Use + New to add one.</small>}
        </div>
      )}
    </Fld>
  );
}
