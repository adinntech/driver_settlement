"use client";

import { useState } from "react";
import { useErrorState, useToast } from "@/context/ToastContext";
import { useApi } from "@/hooks/useApi";
import { request } from "@/services/api";
import { formatDateTime } from "@/utils/format";
import {
  bankChanged, bankFormFrom, sanitizeBankText, sanitizeDigits, sanitizeIfsc, toBankPayload, validateBankForm, type BankForm,
} from "@/utils/driverBank";

export interface BankVersion {
  version: number; values: Record<keyof BankForm, string | null>; previous: Record<keyof BankForm, string | null> | null;
  changes: { field: keyof BankForm; from: string | null; to: string | null }[]; editedBy: string; reason: string | null; createdAt: string;
}
const FIELDS: [keyof BankForm, string][] = [["accountName", "Account Name"], ["accountNumber", "Account Number"], ["bankName", "Bank Name"], ["ifscCode", "IFSC"]];
const show = (v: string | null | undefined) => (v ? v : "—");

/** Monitoring > Driver Details (RBP: `readOnly`): the bank details, a versioned Edit and the Version History (old / new values). */
export default function DriverBankMonitoring({ driverId, bank, onSaved, readOnly = false }: { readOnly?: boolean; driverId: string; bank: Record<keyof BankForm, string | null>; onSaved?: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState(bank);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<BankForm>(() => bankFormFrom(bank));
  const [, setErrors] = useErrorState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(false);
  const versions = useApi<BankVersion[]>(history ? `/monitoring/drivers/${driverId}/bank-versions` : null);
  const set = (k: keyof BankForm, v: string) => setForm({ ...form, [k]: v });

  async function save() {
    const e = validateBankForm(form);
    setErrors(e);
    if (e.length || saving) return;
    if (!bankChanged(form, bankFormFrom(current))) return void setEditing(false);
    setSaving(true);
    try {
      const r = await request<{ bank: typeof bank; versions: BankVersion[] }>(`/monitoring/drivers/${driverId}/bank`, "PUT", toBankPayload(form));
      setCurrent(r.bank);
      setEditing(false);
      if (history) versions.reload();
      toast("Bank details saved as a new version");
      onSaved?.();
    } catch (err) {
      setErrors([(err as Error).message]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card drv-bank mon-bank" data-section="bank-details" aria-label="Bank details">
      <div className="drv-bank-head">
        <h3 className="sub">Bank Details</h3>
        <div className="inline row-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setHistory(!history)} aria-expanded={history}>{history ? "Hide Version History" : "Version History"}</button>
          {!editing && !readOnly && <button type="button" className="btn btn-outline btn-sm" onClick={() => { setForm(bankFormFrom(current)); setErrors([]); setEditing(true); }}>Edit Bank Details</button>}
        </div>
      </div>
      {!editing ? (
        <dl className="kv" data-mode="view">{FIELDS.map(([k, label]) => <div key={k}><dt>{label}</dt><dd className={k === "accountNumber" || k === "ifscCode" ? "num" : undefined}>{show(current[k])}</dd></div>)}</dl>
      ) : (
        <div data-mode="edit">
          <div className="b-row"><label>Account Name</label><div className="b-ctl"><input value={form.accountName} maxLength={80} aria-label="Account Name" onChange={(e) => set("accountName", sanitizeBankText(e.target.value))} /></div></div>
          <div className="b-row"><label>Account Number</label><div className="b-ctl"><input className="num-input" inputMode="numeric" value={form.accountNumber} aria-label="Account Number" onChange={(e) => set("accountNumber", sanitizeDigits(e.target.value).slice(0, 20))} /></div></div>
          <div className="b-row"><label>Bank Name</label><div className="b-ctl"><input value={form.bankName} maxLength={80} aria-label="Bank Name" onChange={(e) => set("bankName", sanitizeBankText(e.target.value))} /></div></div>
          <div className="b-row"><label>IFSC</label><div className="b-ctl"><input value={form.ifscCode} placeholder="SBIN0001234" aria-label="IFSC" onChange={(e) => set("ifscCode", sanitizeIfsc(e.target.value))} /></div></div>
          <p className="muted">Every save adds a new version; earlier values stay in the Version History.</p>
          <div className="inline row-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save Bank Details"}</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => { setForm(bankFormFrom(current)); setErrors([]); setEditing(false); }} disabled={saving}>Cancel</button>
          </div>
        </div>
      )}
      {history && (
        <div className="bank-versions" data-section="bank-versions">
          <h4 className="sub">Version History</h4>
          {versions.loading ? <p className="muted">Loading…</p> : versions.error ? <p className="muted" role="alert">{versions.error}</p> : !versions.data?.length ? (
            <p className="muted">No edits yet: the details above are the ones saved when the driver was onboarded.</p>
          ) : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Version</th><th>Old value</th><th>New value</th><th>Edited by</th><th>Date &amp; time</th></tr></thead>
              <tbody>{versions.data.map((v) => (
                <tr key={v.version}>
                  <td className="num">v{v.version}</td>
                  <td>{v.previous ? v.changes.map((c) => <div key={c.field}><small>{FIELDS.find((f) => f[0] === c.field)?.[1]}:</small> {show(c.from)}</div>) : "—"}</td>
                  <td>{v.previous ? v.changes.map((c) => <div key={c.field}><small>{FIELDS.find((f) => f[0] === c.field)?.[1]}:</small> {show(c.to)}</div>) : FIELDS.map(([k, l]) => <div key={k}><small>{l}:</small> {show(v.values[k])}</div>)}</td>
                  <td>{v.editedBy}</td>
                  <td>{formatDateTime(v.createdAt)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      )}
    </section>
  );
}
