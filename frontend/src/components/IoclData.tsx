"use client";

import { verticalLabel } from "@/utils/vertical";
import { useRef, useState } from "react";
import AppShell from "@/components/AppShell";
import DateInput from "@/components/ui/DateInput";
import Select from "@/components/ui/Select";
import TableWrap from "@/components/ui/TableWrap";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/Ui";
import { useErrorState, useToast } from "@/context/ToastContext";
import { useApi } from "@/hooks/useApi";
import { useDebounce } from "@/hooks/useDebounce";
import { downloadFile, postFile } from "@/services/api";
import { formatDate, formatInr } from "@/utils/format";
import { MATCH_LABEL, ioclQuery, settlementNote, type IoclPage, type IoclSummary } from "@/utils/iocl";

const dash = (v: unknown) => (v === null || v === undefined || v === "" ? "-" : String(v));

export default function IoclData() {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ from: "", to: "", vehicleNo: "", product: "" });
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<null | "upload" | "export">(null);
  const [result, setResult] = useState<IoclSummary | null>(null);
  const [, setError] = useErrorState<string | null>(null);
  const [tick, setTick] = useState(0);
  const vehicleNo = useDebounce(f.vehicleNo, 300);
  const list = useApi<IoclPage>(`/iocl?${ioclQuery({ ...f, vehicleNo }, page)}&_=${tick}`);
  const change = (patch: Partial<typeof f>) => { setF((x) => ({ ...x, ...patch })); setPage(1); };
  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  async function upload(picked: File | undefined) {
    if (!picked || busy) return;
    setError(null);
    setResult(null);
    if (!/\.(csv|xlsx)$/i.test(picked.name)) return setError("Upload the IOCL statement as an Excel (.xlsx) or .csv file");
    setBusy("upload");
    try {
      const r = await postFile<IoclSummary>("/iocl/import", picked);
      setResult(r.data);
      setTick((t) => t + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function exportExcel() {
    if (!f.from || !f.to) return toast("Choose the From and To dates to export (same day for one date)", "error");
    setBusy("export");
    try {
      await downloadFile(`/iocl/export?${ioclQuery(f)}`, "IOCL STATEMENT.xlsx");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <AppShell role="RSA">
      <div className="page-head">
        <div>
          <h1>IOCL Data</h1>
          <p className="muted">Fuel card statements, matched to vehicles, projects and drivers. Matched fuel goes into the driver&apos;s Final Settlement as suspense and as a fuel expense of the same amount.</p>
        </div>
        <div className="inline ds-gap">
          <input ref={file} type="file" accept=".xlsx,.csv,text/csv" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => file.current?.click()}>{busy === "upload" ? "Uploading…" : "Upload"}</button>
          <button type="button" className="btn btn-outline" disabled={!!busy} onClick={exportExcel}>{busy === "export" ? "Exporting…" : "Export Excel"}</button>
        </div>
      </div>

      {result && (
        <div className="card" role="status">
          <strong>Import finished:</strong> {result.imported} imported · {result.duplicate} duplicate · {result.failed} failed
          {result.corrected > 0 && <p className="field-error">{result.corrected} sales had an Amount that did not match RSP × Quantity. They were corrected and are marked below; please check them against the original statement.</p>}
          {result.errors.length > 0 && <ul>{result.errors.map((e, i) => <li key={i}>Row {e.row}: {e.reason}</li>)}</ul>}
        </div>
      )}

      <div className="card filters">
        <label className="ds-range">From<DateInput value={f.from} max={f.to || undefined} onChange={(e) => change({ from: e.target.value })} aria-label="From date" /></label>
        <label className="ds-range">To<DateInput value={f.to} min={f.from || undefined} onChange={(e) => change({ to: e.target.value })} aria-label="To date" /></label>
        <input placeholder="Vehicle number" value={f.vehicleNo} onChange={(e) => change({ vehicleNo: e.target.value })} aria-label="Vehicle number" />
        <Select value={f.product} onChange={(e) => change({ product: e.target.value })} aria-label="Fuel type">
          <option value="">All fuel types</option>
          {data?.products.map((p) => <option key={p} value={p}>{p}</option>)}
        </Select>
        {Object.values(f).some(Boolean) && <button type="button" className="btn btn-ghost" onClick={() => change({ from: "", to: "", vehicleNo: "", product: "" })}>Clear</button>}
      </div>

      {list.loading && !data ? (
        <Skeleton rows={6} />
      ) : list.error || !data ? (
        <ErrorState message={list.error ?? "Could not load IOCL data"} onRetry={list.reload} />
      ) : !data.total ? (
        <EmptyState title="No transactions" hint="Upload an IOCL Financial Transaction Statement (Excel or CSV), or change the filters." />
      ) : (
        <>
          <div className="stat-row" data-section="summary-cards">
            <div className="stat"><span>Fuel Sales</span><strong>{data.summary.sales}</strong></div>
            <div className="stat"><span>Quantity (L)</span><strong>{data.vehicleTotals.reduce((s, t) => s + t.quantity, 0).toFixed(2)}</strong></div>
            <div className="stat"><span>Fuel Amount</span><strong>{formatInr(data.summary.amount)}</strong></div>
            <div className={`stat ${data.summary.unmatched ? "stat-bad" : "stat-ok"}`} title="Their missing details export as blank"><span>Vehicles To Correct</span><strong>{data.summary.unmatched}</strong></div>
          </div>
          {data.vehicleTotals.length > 0 && (
            <div className="card iocl-card iocl-totals">
              <h3>Vehicle-wise totals <small className="muted">({data.vehicleTotals.length})</small></h3>
              <TableWrap>
                <table className="table">
                  <thead><tr><th>Vehicle No</th><th>Vertical</th><th className="ds-amt">Sales</th><th className="ds-amt">Quantity (L)</th><th className="ds-amt">Amount</th><th>Match</th></tr></thead>
                  <tbody>
                    {data.vehicleTotals.map((t) => (
                      <tr key={t.vehicleNo}>
                        <td className="num">{dash(t.vehicleNo)}</td><td>{verticalLabel(t.vertical)}</td><td className="ds-amt">{t.count}</td><td className="ds-amt">{t.quantity.toFixed(2)}</td><td className="ds-amt">{formatInr(t.amount)}</td>
                        <td><span className={`ds-badge ds-${t.status === "MATCHED" ? "approved" : "rejected"}`}>{MATCH_LABEL[t.status]}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </div>
          )}
          <div className="card iocl-card">
            <h3>Transactions <small className="muted">({data.total})</small></h3>
            <TableWrap>
              <table className="table" data-section="iocl">
                <thead>
                  <tr><th>Txn Date</th><th>Txn ID</th><th>Vehicle No</th><th>Fuel Station</th><th className="ds-amt">Qty (L)</th><th className="ds-amt">Amount</th><th>Project / Client</th><th>Driver</th><th>Match</th></tr>
                </thead>
                <tbody>
                  {data.items.map((r) => (
                    <tr key={r._id}>
                      <td className="ds-nowrap">{formatDate(r.txnDate)}<br /><small className="muted">{r.txnTime}</small></td>
                      <td className="ds-nowrap">{r.txnId}<br /><small className="muted">{r.txnType}</small></td>
                      <td className="ds-nowrap">{dash(r.vehicleNo)}{r.odometer && <><br /><small className="muted">Odo {r.odometer}</small></>}</td>
                      <td>{dash(r.location)}{r.product && <><br /><small className="muted">{r.product}</small></>}</td>
                      <td className="ds-amt">{r.quantity !== null ? r.quantity.toFixed(2) : r.txnType.toLowerCase() === "sale" ? "-" : "0.00"}</td>
                      <td className="ds-amt">
                        {r.amount === null ? "-" : formatInr(r.amount)}
                        {r.amountCorrected && <><br /><small className="field-error">Corrected · file: {dash(r.fileAmount)}</small></>}
                      </td>
                      <td>{dash(r.match.clientName)}{r.match.projectNo && <><br /><small className="muted">{r.match.projectNo}</small></>}</td>
                      <td>{dash(r.match.driverName)}{r.match.driverCode && <><br /><small className="muted">{r.match.driverCode}</small></>}</td>
                      <td>{r.txnType.toLowerCase() === "sale" ? <span className={`ds-badge ds-${r.match.status === "MATCHED" ? "approved" : "rejected"}`}>{MATCH_LABEL[r.match.status]}</span> : "-"}
                        {r.settlement && <><br /><small className={r.settlement.state === "INCLUDED" ? "muted" : "field-error"}>{settlementNote(r.settlement)}</small></>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            {pages > 1 && (
              <div className="pager">
                <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
                <span className="muted">Page {page} of {pages} · {data.total} transactions</span>
                <button type="button" className="btn btn-outline btn-sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            )}
          </div>
        </>
      )}
    </AppShell>
  );
}
