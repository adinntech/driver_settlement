"use client";

import { useErrorState } from "@/context/ToastContext";
import WorkspaceBadge from "@/components/ui/WorkspaceBadge";
import { useRef, useState } from "react";
import ProofUpload, { MAX_PROOF_MB } from "@/components/ProofUpload";
import DateInput, { todayIst } from "@/components/ui/DateInput";
import Select from "@/components/ui/Select";
import TableWrap from "@/components/ui/TableWrap";
import { Modal } from "@/components/ui/Ui";
import { useToast } from "@/context/ToastContext";
import { request } from "@/services/api";
import { BULK_REASONS, bulkError, bulkTotal, submitBulk, type BulkLine, type BulkResult, type BulkVehicle } from "@/utils/bulkPayment";
import { formatInr } from "@/utils/format";
import { useActionDate } from "@/components/ui/ActionDate";
import { autoDate, dataEntry } from "@/utils/dataEntry";

type Line = BulkLine & { id: number };
const EMPTY: BulkLine = { reason: "", amount: "", description: "", attachments: [] };

/** `onClose` receives the vehicles whose payments were all submitted, so they can be unselected (failed ones stay selected). */
export default function BulkPaymentModal({ vehicles, onClose }: { vehicles: BulkVehicle[]; onClose: (submitted: string[]) => void }) {
  const toast = useToast();
  const [date, setDate] = useState(() => autoDate(todayIst()));
  const when = useActionDate("Submission");
  // several payments of the same day: every vehicle starts with one line, + adds another
  const [lines, setLines] = useState<Record<string, Line[]>>(() => Object.fromEntries(vehicles.map((v) => [v.trackingVehicle, [{ ...EMPTY, id: 1 }]])));
  const [uploads, setUploads] = useState(0);
  const [, setError] = useErrorState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<BulkResult[] | null>(null);
  const sending = useRef(false); // blocks a double click before the disabled state renders
  const [batch] = useState(() => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
  const entries = vehicles.flatMap((v) => lines[v.trackingVehicle].map((l) => ({ ...v, ...l })));
  const change = (tv: string, next: (rows: Line[]) => Line[]) => {
    setLines((all) => ({ ...all, [tv]: next(all[tv]) }));
    setError(null);
  };
  const set = (tv: string, id: number, patch: Partial<BulkLine>) => change(tv, (rows) => rows.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const add = (tv: string) => change(tv, (rows) => [...rows, { ...EMPTY, id: rows[rows.length - 1].id + 1 }]);
  const remove = (tv: string, id: number) => change(tv, (rows) => rows.filter((l) => l.id !== id));
  const close = () => {
    if (sending.current) return;
    const done = results ?? [];
    onClose([...new Set(done.map((r) => r.trackingVehicle))].filter((tv) => done.every((r) => r.trackingVehicle !== tv || r.ok)));
  };

  async function submit() {
    if (sending.current || results || uploads) return;
    const problem = bulkError(entries, date);
    if (problem) return setError(problem);
    if (when.error) return setError(when.error);
    sending.current = true;
    setBusy(true);
    const out = await submitBulk(entries, date, batch, (path, body) => request(path, "POST", body), when.body as Record<string, string>);
    sending.current = false;
    setBusy(false);
    setResults(out);
    const done = out.filter((r) => r.ok).length;
    if (done === out.length) toast(`${done} payment${done > 1 ? "s" : ""} submitted to RSOM`);
    else toast(`${done} of ${out.length} payments submitted, ${out.length - done} failed`, "error");
  }

  return (
    <Modal title="Bulk Payment" onClose={close} wide className="modal-bulk">
      {results ? (
        <>
          <p role="status">{results.filter((r) => r.ok).length} submitted to RSOM · {results.filter((r) => !r.ok).length} failed</p>
          <ul>
            {results.map((r, i) => (
              <li key={i}><strong className="num">PIF {r.pifNumber}</strong> · {r.reason}: {r.ok ? "Submitted" : "Failed"} · {r.message}</li>
            ))}
          </ul>
          <div className="actions-row"><button type="button" className="btn btn-primary" onClick={close}>Close</button></div>
        </>
      ) : (
        <>
          <p className="muted">{vehicles.length} selected vehicle{vehicles.length > 1 ? "s" : ""}. Use + to add another payment of the same day; each one goes to RSOM as its own Daily Vehicle Payment. Except for Food, a reason is required{dataEntry.enabled ? "; an attachment (image or PDF, max " + MAX_PROOF_MB + " MB each) is optional" : " and so is an attachment (image or PDF, max " + MAX_PROOF_MB + " MB each)"}.</p>
          <div className="field"><span>Payment Date (all vehicles)</span>
            <DateInput value={date} disabled={busy} onChange={(e) => { setDate(e.target.value); setError(null); }} aria-label="Payment date" />
          </div>
          {when.field}
          <TableWrap>
            <table className="table sticky-act" data-section="bulk-payment">
              <thead>
                <tr><th>Project Code</th><th>Trackup No</th><th>Vertical</th><th>PIF No</th><th>Vehicle / Driver</th><th>Payment For</th><th>Reason</th><th>Attachment</th><th>Amount (₹)</th><th><span className="sr-only">Add or remove</span></th></tr>
              </thead>
              <tbody>
                {vehicles.map((v) => lines[v.trackingVehicle].map((l, i, rows) => {
                  const tag = `PIF ${v.pifNumber}${rows.length > 1 ? `, payment ${i + 1}` : ""}`;
                  const food = l.reason === "Food";
                  return (
                    <tr key={`${v.trackingVehicle}:${l.id}`}>
                      {i === 0 && (
                        <>
                          <td className="num" rowSpan={rows.length}>{v.projectCode || "—"}</td>
                          <td className="num" rowSpan={rows.length}>{v.trackupNumber}</td>
                          <td rowSpan={rows.length}><WorkspaceBadge type={v.projectType} /></td>
                          <td className="num" rowSpan={rows.length}>{v.pifNumber}</td>
                          <td rowSpan={rows.length}><span className="num">{v.vehicleNo ?? "—"}</span><br /><small className="muted">{v.driverName ?? "—"}</small></td>
                        </>
                      )}
                      <td>
                        <Select value={l.reason} onChange={(x) => set(v.trackingVehicle, l.id, { reason: x.target.value })} disabled={busy} aria-label={`Payment for, ${tag}`}>
                          <option value="">Select</option>
                          {BULK_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                        </Select>
                      </td>
                      <td>
                        <input placeholder={food ? "Optional" : "Reason *"} maxLength={200} value={l.description} disabled={busy} aria-label={`Reason, ${tag}`}
                          onChange={(x) => set(v.trackingVehicle, l.id, { description: x.target.value })} />
                      </td>
                      <td>
                        <ProofUpload value={l.attachments ?? []} disabled={busy} label={`Attachment, ${tag}`} onError={setError}
                          onChange={(attachments) => set(v.trackingVehicle, l.id, { attachments })} onBusy={(on) => setUploads((n) => n + (on ? 1 : -1))} />
                      </td>
                      <td>
                        <input className="num-input" inputMode="decimal" placeholder="0.00" value={l.amount} disabled={busy} aria-label={`Amount, ${tag}`}
                          onChange={(x) => set(v.trackingVehicle, l.id, { amount: x.target.value })} />
                      </td>
                      <td>
                        <div className="inline row-actions">
                          {rows.length > 1 && <button type="button" className="icon-btn rm" disabled={busy || uploads > 0} onClick={() => remove(v.trackingVehicle, l.id)} aria-label={`Remove ${tag}`}>×</button>}
                          {i === rows.length - 1 && <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => add(v.trackingVehicle)} aria-label={`Add another payment for PIF ${v.pifNumber}`} title="Add another payment for this vehicle">+</button>}
                        </div>
                      </td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </TableWrap>
          <p><strong>Total: {formatInr(bulkTotal(entries))}</strong></p>
          <div className="actions-row">
            <button type="button" className="btn btn-primary" disabled={busy || uploads > 0} onClick={submit}>{busy ? "Submitting…" : uploads > 0 ? "Uploading…" : "Submit Bulk Payment"}</button>
          </div>
        </>
      )}
    </Modal>
  );
}
