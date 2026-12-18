"use client";

import { useApi } from "@/hooks/useApi";
import { bankFormFrom, sanitizeBankText, sanitizeDigits, sanitizeIfsc, type BankForm, type BankView } from "@/utils/driverBank";

const KV = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div>
    <dt>{k}</dt>
    <dd>{v === null || v === undefined || v === "" ? "—" : v}</dd>
  </div>
);

/**
 * Presentational bank panel: read-only (full account number) with Edit Bank Details, or the four editable fields with Save / Cancel.
 * Everything is driven by props so it renders the same in tests and in the dialogs.
 */
export function DriverBankPanel({
  bank, editing, form, saving, onEdit, onChange, onSave, onCancel,
}: {
  bank: BankView; editing: boolean; form: BankForm; saving?: boolean;
  onEdit?: () => void; onChange: (next: BankForm) => void; onSave: () => void; onCancel: () => void;
}) {
  const set = <K extends keyof BankForm>(k: K, v: BankForm[K]) => onChange({ ...form, [k]: v });
  return (
    <div className="drv-bank" data-section="bank-details" data-driver={bank.driverId}>
      <div className="drv-bank-head">
        <h4 className="sub">Bank Details · {bank.driverNumber}{bank.oldDriverCode ? ` (Old: ${bank.oldDriverCode})` : ""}</h4>
        {!editing && onEdit && <button type="button" className="btn btn-outline btn-sm" onClick={onEdit}>{bank.hasBankDetails ? "Edit Bank Details" : "Add Bank Details"}</button>}
      </div>
      {!editing ? (
        bank.hasBankDetails ? (
          <dl className="kv" data-mode="view">
            <KV k="Account Holder Name" v={bank.accountName} />
            <KV k="Bank Name" v={bank.bankName} />
            <KV k="Account Number" v={bank.accountNumber || null} />
            <KV k="IFSC Code" v={bank.ifscCode} />
          </dl>
        ) : (
          <p className="muted" data-mode="empty">No bank details are saved for this driver. They can be added by RSA (Monitoring → Driver Details); you can assign without them.</p>
        )
      ) : (
        <div data-mode="edit">
          <div className="b-row"><label>Account Holder Name</label><div className="b-ctl"><input value={form.accountName} maxLength={80} aria-label="Account Holder Name" onChange={(e) => set("accountName", sanitizeBankText(e.target.value))} /></div></div>
          <div className="b-row"><label>Bank Name</label><div className="b-ctl"><input value={form.bankName} maxLength={80} aria-label="Bank Name" onChange={(e) => set("bankName", sanitizeBankText(e.target.value))} /></div></div>
          <div className="b-row"><label>Account Number</label><div className="b-ctl"><input className="num-input" inputMode="numeric" value={form.accountNumber} aria-label="Account Number" onChange={(e) => set("accountNumber", sanitizeDigits(e.target.value))} /></div></div>
          <div className="b-row"><label>IFSC Code</label><div className="b-ctl"><input value={form.ifscCode} placeholder="SBIN0001234" aria-label="IFSC Code" onChange={(e) => set("ifscCode", sanitizeIfsc(e.target.value))} /></div></div>
          <div className="inline row-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={onSave} disabled={saving}>{saving ? "Saving…" : "Save Bank Details"}</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={onCancel} disabled={saving}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Loads the selected driver's saved bank details (by that driver's id), read-only: once onboarded, a driver's details are edited
 * by RSA only (Monitoring > Driver Details). Mount it with key={driverId} so switching driver never carries values over.
 */
export default function DriverBankSection({ driverId }: { driverId: string; allotmentId?: string; onEditingChange?: (editing: boolean) => void }) {
  const res = useApi<BankView>(`/vehicle-allotments/drivers/${driverId}/bank`);
  if (res.loading) return <p className="muted">Loading bank details…</p>;
  if (res.error || !res.data) return <p className="muted" role="alert">Bank details could not be loaded{res.error ? `: ${res.error}` : ""}</p>;
  const noop = () => undefined;
  return <DriverBankPanel bank={res.data} editing={false} form={bankFormFrom(res.data)} onChange={noop} onSave={noop} onCancel={noop} />;
}
