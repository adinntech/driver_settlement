"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import DriverBankMonitoring from "@/components/DriverBankMonitoring";
import { DriverAvBadge } from "@/components/DriverAvailability";
import { PaymentDetailModal, SettlementBadge } from "@/components/settlement/PaymentQueue";
import PaymentTimeline from "@/components/PaymentTimeline";
import DateInput from "@/components/ui/DateInput";
import Select from "@/components/ui/Select";
import TableWrap from "@/components/ui/TableWrap";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/Ui";
import WorkspaceBadge from "@/components/ui/WorkspaceBadge";
import { useApi } from "@/hooks/useApi";
import { useToast } from "@/context/ToastContext";
import { useDebounce } from "@/hooks/useDebounce";
import { useSessionState } from "@/hooks/useSessionState";
import { downloadFile } from "@/services/api";
import { DRIVER_TYPE_LABEL } from "@/utils/driverForm";
import { formatDate, formatInr } from "@/utils/format";
import {
  CAMPAIGN_STATUS_CLASS, CAMPAIGN_STATUS_LABEL, emptyMonitoringFilters, filterError, hasMonitoringFilters, historyDownload, monitoringQuery, outstandingDownload, paymentDescription,
  type MonitoringDriver, type MonitoringDriverPage, type MonitoringFilters, type MonitoringHistory, type Outstanding, type OutstandingRecord, type PaymentHistory, type TimelineEntry,
} from "@/utils/monitoring";
import { CATEGORY_SHORT, STATUS_LABEL } from "@/utils/settlement";

type Vehicle = { _id: string; vehicleNo: string; make: string | null; model: string | null };

/** The applied filters are shared by the driver list and the history view, and survive Back within the tab. */
const useFilters = () => useSessionState<MonitoringFilters>("monitoring:filters", emptyMonitoringFilters());

/** Vehicle number dropdown over the whole vehicle master, searched on the server. */
function VehicleSearch({ value, onChange }: { value: MonitoringFilters; onChange: (vehicle: string, vehicleNo: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const dq = useDebounce(text);
  const res = useApi<Vehicle[]>(open ? `/monitoring/vehicles?q=${encodeURIComponent(dq.trim())}` : null);
  return (
    <div className="proj-pick mon-veh">
      <input
        value={open ? text : value.vehicleNo}
        placeholder={value.vehicleNo || "All vehicles"}
        title={value.vehicleNo || undefined}
        aria-label="Vehicle Number"
        autoComplete="off"
        onFocus={() => { setText(""); setOpen(true); }}
        onBlur={() => setOpen(false)}
        onChange={(e) => setText(e.target.value)}
      />
      {open && (
        <div className="proj-results" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className="proj-item" role="option" aria-selected={!value.vehicle} onClick={() => { onChange("", ""); (document.activeElement as HTMLElement | null)?.blur(); }}>All vehicles</button>
          {res.loading ? <p className="muted">Searching vehicles…</p> : res.error ? <p className="muted">{res.error}</p> : !res.data?.length ? <p className="muted">No vehicle matches.</p> : (
            res.data.map((v) => (
              <button type="button" key={v._id} className="proj-item" role="option" aria-selected={v._id === value.vehicle} onClick={() => { onChange(v._id, v.vehicleNo); (document.activeElement as HTMLElement | null)?.blur(); }}>
                <strong className="num">{v.vehicleNo}</strong>
                <small className="muted">{[v.make, v.model].filter(Boolean).join(" ")}</small>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/**
 * From / To / Vehicle, shared by both Monitoring screens. Every change applies at once (the fields only emit complete values; the
 * vehicle search itself is debounced, and useApi lets only the newest reply through). A selected field is highlighted. When
 * `sticky`, the bar stays under the top bar and publishes its height (--mon-bar) so the side panel can stick just below it.
 */
export function FilterBar({ applied, onApply, sticky = false }: { applied: MonitoringFilters; onApply: (f: MonitoringFilters) => void; sticky?: boolean }) {
  const toast = useToast();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!sticky || !el) return;
    const root = document.documentElement.style;
    const ro = new ResizeObserver(() => root.setProperty("--mon-bar", `${el.offsetHeight}px`));
    ro.observe(el);
    return () => { ro.disconnect(); root.removeProperty("--mon-bar"); };
  }, [sticky]);
  const change = (part: Partial<MonitoringFilters>) => {
    const next = { ...applied, ...part };
    const error = filterError(next);
    if (error) toast(error, "error");
    else onApply(next);
  };
  const active = [applied.from, applied.to, applied.vehicle].filter(Boolean).length;
  const reset = active ? `Clear ${active} filter${active === 1 ? "" : "s"}` : "No filters applied";
  const on = (v: string) => `mon-field${v ? " is-on" : ""}`;
  return (
    <div ref={ref} className={`mon-filter-wrap${sticky ? " is-sticky" : ""}`}>
      <div className="mon-filters" role="search" aria-label="History filters">
        <label className={on(applied.from)}><span>From Date</span><DateInput aria-label="From date" value={applied.from} max={applied.to || undefined} onChange={(e) => change({ from: e.target.value })} /></label>
        <label className={on(applied.to)}><span>To Date</span><DateInput aria-label="To date" value={applied.to} min={applied.from || undefined} onChange={(e) => change({ to: e.target.value })} /></label>
        <div className={`${on(applied.vehicle)} mon-field-veh`}><span>Vehicle Number</span><VehicleSearch value={applied} onChange={(vehicle, vehicleNo) => change({ vehicle, vehicleNo })} /></div>
        <button type="button" className="mon-reset" title={reset} aria-label={reset} disabled={!active} onClick={() => onApply(emptyMonitoringFilters())}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" /></svg>
          {!!active && <b aria-hidden="true">{active}</b>}
        </button>
      </div>
    </div>
  );
}

/** Downloads a workbook; "nothing matches" and other server messages are shown instead of a file. */
function ExportButton({ file, label, className }: { file: ReturnType<typeof outstandingDownload>; label: string; className: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await downloadFile(file.path, file.filename);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" className={className} disabled={busy} aria-busy={busy} onClick={run}>{busy ? "Preparing…" : label}</button>;
}

const typeLabel = (d: MonitoringDriver) => (d.driverType ? DRIVER_TYPE_LABEL[d.driverType] : "—");
const VehicleCell = ({ d }: { d: MonitoringDriver }) =>
  d.vehicle ? (
    <span className="mon-vehcell"><span className="num">{d.vehicle.vehicleNo}</span><small className={d.vehicle.current ? "is-current" : ""}>{d.vehicle.current ? "Current" : "Recent"}</small></span>
  ) : <span className="muted">—</span>;

const DRIVER_COLUMNS = [["Driver ID", "10%"], ["Driver Name", "16%"], ["Old Driver Code", "11%"], ["Mobile Number", "13%"], ["Driver Type", "12%"], ["Current Availability", "19%"], ["Current / Recent Vehicle", "15%"]] as const;

/** Monitoring is shared by RSA and RBP; `base` is the signed-in role's own route. */
const RSA_BASE = "/rsa/monitoring";

export function MonitoringDriverTable({ items, base = RSA_BASE }: { items: MonitoringDriver[]; base?: string }) {
  return (
    <TableWrap className="mon-scroll">
      <table className="table mon-table sticky-act">
        <colgroup>{DRIVER_COLUMNS.map(([c, width]) => <col key={c} style={{ width }} />)}<col style={{ width: 88 }} /></colgroup>
        <thead>
          <tr>{DRIVER_COLUMNS.map(([c]) => <th key={c}>{c}</th>)}<th className="mon-act">View</th></tr>
        </thead>
        <tbody>
          {items.map((d) => (
            <tr key={d._id}>
              <td><strong className="mon-id num">{d.driverNumber || "—"}</strong></td>
              <td><strong className="mon-name">{d.driverName}</strong></td>
              <td className="num">{d.oldDriverCode || "—"}</td>
              <td className="num">{d.mobileNumber || "—"}</td>
              <td>{typeLabel(d)}</td>
              <td><DriverAvBadge status={d.availabilityStatus ?? undefined} /></td>
              <td><VehicleCell d={d} /></td>
              <td className="mon-act"><Link className="btn btn-outline btn-sm" href={`${base}/driver?id=${d._id}`} aria-label={`View ${d.driverName}`}>View</Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

export function MonitoringList({ base = RSA_BASE }: { base?: string }) {
  const [f, setF] = useFilters();
  const [s, setS] = useSessionState("monitoring:list", { q: "", page: 1, limit: 25 });
  const dq = useDebounce(s.q);
  const list = useApi<MonitoringDriverPage>(`/monitoring/drivers?${monitoringQuery(f, { q: dq.trim(), page: s.page, limit: s.limit })}`);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / s.limit)) : 1;
  return (
    <>
      <FilterBar applied={f} onApply={(next) => { setF(next); setS((x) => ({ ...x, page: 1 })); }} />
      <div className="card mon-list">
        <div className="mon-list-head">
          <div className="mon-search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input type="search" aria-label="Search drivers" placeholder="Search driver ID, name, mobile, licence, project, trackup / PIF no" value={s.q} onChange={(e) => setS((x) => ({ ...x, q: e.target.value, page: 1 }))} />
          </div>
          <div className="mon-list-actions">
            {list.data && <span className="muted" aria-live="polite">{list.data.total} driver(s)</span>}
            <ExportButton className="btn btn-outline btn-sm" label="Export Payment History" file={historyDownload()} />
            <ExportButton className="btn btn-primary btn-sm" label="Export Outstanding Excel" file={outstandingDownload(f, { q: s.q })} />
          </div>
        </div>
        {list.loading ? <Skeleton rows={6} /> : list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : !list.data?.items.length ? (
          <EmptyState title="No drivers found" hint={s.q || hasMonitoringFilters(f) ? "Try a different search or clear the filters." : undefined} />
        ) : (
          <div className={list.refreshing ? "mon-results is-refreshing" : "mon-results"} aria-busy={list.refreshing}>
            <MonitoringDriverTable base={base} items={list.data.items} />
            <div className="pager">
              <span className="muted">Page {s.page} of {pages}</span>
              <div className="inline">
                <label className="muted size-pick">Rows
                  <Select aria-label="Page size" value={s.limit} onChange={(e) => setS((x) => ({ ...x, limit: Number(e.target.value), page: 1 }))}>{[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
                </label>
                <button type="button" className="btn btn-outline btn-sm" disabled={s.page <= 1} onClick={() => setS((x) => ({ ...x, page: x.page - 1 }))}>Previous</button>
                <button type="button" className="btn btn-outline btn-sm" disabled={s.page >= pages} onClick={() => setS((x) => ({ ...x, page: x.page + 1 }))}>Next</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

const Facts = ({ items, className }: { items: [string, ReactNode][]; className: string }) => (
  <dl className={className}>{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || "—"}</dd></div>)}</dl>
);

const tone = (status: string) => `is-${status.toLowerCase()}`;

export function CampaignTimeline({ entries, onOpen }: { entries: TimelineEntry[]; onOpen: (paymentId: string) => void }) {
  return (
    <ol className="mon-timeline">
      {entries.map((e) => (
        <li key={e.trackingVehicle} className={`mon-entry mon-c-${e.campaignStatus.toLowerCase()}`}>
          <article className="card mon-campaign">
            <header className="mon-entry-head">
              <h3 className="mon-title">{e.projectName || "Unnamed campaign"}</h3>
              <span className="mon-tx-head"><WorkspaceBadge type={e.projectType} /><span className={`ds-badge ${CAMPAIGN_STATUS_CLASS[e.campaignStatus]}`}>{CAMPAIGN_STATUS_LABEL[e.campaignStatus]}</span></span>
            </header>
            <Facts className="mon-facts" items={[
              ["Client", e.clientName], ["Trackup No", e.trackupNumber], ["PIF No", e.pifNumber], ["JS No", e.jsNumber],
              ["Campaign period", `${formatDate(e.startDate)} to ${formatDate(e.endDate)}`],
            ]} />
            <section className="mon-block mon-vehicles">
              <h5>Vehicle assignments</h5>
              <ul>
                {e.vehicles.map((v) => (
                  <li key={v.allotment}>
                    <strong className="num">{v.vehicleNo || "—"}</strong>
                    <span>Driver assigned {formatDate(v.assignedFrom)} to {v.current ? "present" : formatDate(v.assignedTo)}</span>
                    {v.current && <b className="mon-chip">Current</b>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="mon-block">
              <h5>Payments</h5>
              {!e.payments.length ? <p className="muted">No payment records</p> : (
                <div className="mon-pays">
                  {e.payments.map((p) => (
                    <button type="button" key={p._id} className={`mon-pay ${tone(p.status)}`} title="Open payment details" onClick={() => onOpen(p._id)}>
                      <span className="mon-pay-ref num">{p.paymentNumber}</span>
                      <strong>{formatInr(p.amount)}</strong>
                      <small>{CATEGORY_SHORT[p.category]}</small>
                      <SettlementBadge status={p.status} />
                    </button>
                  ))}
                </div>
              )}
            </section>
          </article>
        </li>
      ))}
    </ol>
  );
}

function Records({ title, rows, onOpen }: { title: string; rows: OutstandingRecord[]; onOpen: (id: string) => void }) {
  return (
    <section>
      <h4>{title} <span>{rows.length}</span></h4>
      {!rows.length ? <p className="muted">None.</p> : rows.map((r) => (
        <article className={`mon-record ${tone(r.status)}`} key={r._id}>
          <div className="mon-entry-head">
            <button type="button" className="mon-ref num" title="Open payment details" onClick={() => onOpen(r._id)}>{r.paymentNumber}</button>
            <span className="mon-tx-head"><WorkspaceBadge type={r.projectType} /><SettlementBadge status={r.status} /></span>
          </div>
          <p className="mon-record-name">{r.projectName || "—"}</p>
          <p className="muted"><span className="num">{r.vehicleNo || "—"}</span> · {paymentDescription(r)}</p>
          <Facts className="mon-dates" items={[
            ["Period", `${formatDate(r.fromDate)} to ${formatDate(r.toDate)}`], ["Submitted", formatDate(r.submittedDate)], ["Approved", formatDate(r.approvedDate)],
          ]} />
          <Facts className="mon-money" items={[["Outstanding", formatInr(r.outstandingAmount)], ["Paid", formatInr(r.paidAmount)], ["Remaining", formatInr(r.remainingAmount)]]} />
        </article>
      ))}
    </section>
  );
}

export function OutstandingPanel({ data, filtered, onOpen, initiallyOpen = false, exportFile }: { data: Outstanding; filtered: boolean; onOpen: (id: string) => void; initiallyOpen?: boolean; exportFile?: ReturnType<typeof outstandingDownload> }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <aside className="card mon-out" aria-label="Outstanding Payments">
      <div className="mon-hero">
        <h3>Outstanding Payments</h3>
        <p className="mon-total">{formatInr(data.amount)}</p>
        <p className="muted">{data.count} outstanding record(s), all dates</p>
        {exportFile && <ExportButton className="btn btn-outline btn-sm mon-export" label="Export Excel" file={exportFile} />}
      </div>
      {!!data.byStatus.length && (
        <ul className="mon-tiles">
          {data.byStatus.map((s) => <li key={s.status} className={tone(s.status)}><span>{STATUS_LABEL[s.status]} ({s.count})</span><strong>{formatInr(s.amount)}</strong></li>)}
        </ul>
      )}
      {filtered && (
        <ul className="mon-split">
          <li><span>Within selected filters ({data.inFilters.count})</span><strong>{formatInr(data.inFilters.amount)}</strong></li>
          <li><span>Outside selected filters ({data.outsideFilters.count})</span><strong>{formatInr(data.outsideFilters.amount)}</strong></li>
        </ul>
      )}
      {!data.count ? <p className="mon-hint">Nothing is awaiting approval or payment.</p> : (
        <button type="button" className="mon-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Hide details" : "Show details"}<span aria-hidden="true" /></button>
      )}
      {open && !!data.count && (
        <div className="mon-records">
          {filtered ? (
            <>
              <Records title="Within selected filters" rows={data.records.filter((r) => r.inFilters)} onOpen={onOpen} />
              <Records title="Outside selected filters (other periods / vehicles)" rows={data.records.filter((r) => !r.inFilters)} onOpen={onOpen} />
            </>
          ) : <Records title="All outstanding records" rows={data.records} onOpen={onOpen} />}
        </div>
      )}
    </aside>
  );
}

function DriverHeader({ d }: { d: MonitoringDriver | undefined }) {
  return (
    <header className="card mon-profile">
      <div className="mon-who">
        <span className="mon-avatar" aria-hidden="true">{d?.driverName.trim()[0]?.toUpperCase() ?? "…"}</span>
        <div>
          <h1>{d?.driverName ?? "Driver history"}</h1>
          <p className="muted num">{d?.driverNumber ?? "—"}</p>
        </div>
      </div>
      {d && (
        <Facts className="mon-profile-facts" items={[
          ["Old driver code", d.oldDriverCode], ["Mobile number", d.mobileNumber], ["Driver type", typeLabel(d)], ["Current availability", <DriverAvBadge key="a" status={d.availabilityStatus ?? undefined} />],
          [d.vehicle && !d.vehicle.current ? "Recent vehicle" : "Current vehicle", d.vehicle && <span className="num">{d.vehicle.vehicleNo}</span>],
        ]} />
      )}
    </header>
  );
}

export function MonitoringDriverHistory({ id, base = RSA_BASE }: { id: string; base?: string }) {
  const [f, setF] = useFilters();
  const res = useApi<MonitoringHistory>(`/monitoring/drivers/${id}?${monitoringQuery(f)}`);
  const history = useApi<PaymentHistory>(`/monitoring/drivers/${id}/payments`); // always complete: the filters select campaigns only
  const [{ tab }, setTab] = useSessionState<{ tab: "campaigns" | "payments" }>("monitoring:tab", { tab: "campaigns" });
  const [payment, setPayment] = useState<string | null>(null);
  const count = res.data?.timeline.length ?? 0;
  return (
    <>
      <Link href={base} className="btn btn-outline btn-sm mon-back">← Back to Monitoring</Link>
      <DriverHeader d={res.data?.driver} />
      {res.data?.driver.bank && <DriverBankMonitoring readOnly={base !== RSA_BASE} key={id} driverId={id} bank={res.data.driver.bank} />}
      <div className="ds-tabs mon-tabs" role="tablist" aria-label="Driver history">
        {([["campaigns", "Campaign & vehicle history"], ["payments", "Payment & settlement timeline"]] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "on" : ""} onClick={() => setTab({ tab: key })}>{label}</button>
        ))}
      </div>
      {tab === "campaigns" && <FilterBar applied={f} onApply={setF} sticky />}
      {tab === "campaigns" && (res.loading ? <Skeleton rows={8} /> : res.error || !res.data ? <ErrorState message={res.error ?? "Not found"} onRetry={res.reload} /> : (
        <div className={`mon-grid${res.refreshing ? " is-refreshing" : ""}`} aria-busy={res.refreshing}>
          <section className="mon-history">
            <h2>Campaign &amp; vehicle history <span>{count} campaign{count === 1 ? "" : "s"}</span></h2>
            {count ? <CampaignTimeline entries={res.data.timeline} onOpen={setPayment} /> : (
              <div className="card"><EmptyState title="No campaigns found" hint={hasMonitoringFilters(f) ? "Nothing matches the selected filters." : "This driver has not been assigned to a campaign yet."} /></div>
            )}
          </section>
          <OutstandingPanel key={id} data={res.data.outstanding} filtered={hasMonitoringFilters(f)} onOpen={setPayment} exportFile={outstandingDownload(f, { driver: { id, number: res.data.driver.driverNumber } })} />
        </div>
      ))}
      {tab === "payments" && <section className="mon-history mon-tx">
        <div className="mon-list-head">
          <h2>Payment &amp; settlement timeline <span>{history.data?.items.length ?? 0} entries, all dates, oldest first</span></h2>
          {!!history.data?.items.length && <ExportButton className="btn btn-primary btn-sm" label="Export Payment History" file={historyDownload({ id, number: res.data?.driver.driverNumber ?? null })} />}
        </div>
        {history.loading ? <Skeleton rows={6} /> : history.error || !history.data ? <ErrorState message={history.error ?? "Not found"} onRetry={history.reload} /> : <PaymentTimeline data={history.data} onOpen={setPayment} />}
      </section>}
      {payment && <PaymentDetailModal id={payment} onClose={() => setPayment(null)} onChanged={() => { res.reload(); history.reload(); }} />}
    </>
  );
}
