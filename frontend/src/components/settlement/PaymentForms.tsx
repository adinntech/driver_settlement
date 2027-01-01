"use client";

import { salaryLabel } from "@/utils/driverForm";
import ReadMore from "@/components/ui/ReadMore";
import WorkspaceBadge from "@/components/ui/WorkspaceBadge";
import TableWrap from "@/components/ui/TableWrap";
import Select from "@/components/ui/Select";
import DateInput from "@/components/ui/DateInput";
import Link from "next/link";
import { applyMockFinalDraft, isMockDraftTarget, MOCK_DRAFT_VEHICLE } from "@/utils/mockFinalDraft";
import { useRouter, useSearchParams } from "next/navigation";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EmptyState, ErrorState, Modal, Skeleton } from "@/components/ui/Ui";
import { useErrorState, useToast } from "@/context/ToastContext";
import { useApi } from "@/hooks/useApi";
import { useDebounce } from "@/hooks/useDebounce";
import { downloadFile, request } from "@/services/api";
import SuspenseTable from "@/components/settlement/SuspenseTable";
import { PreviousDataPanel } from "@/components/settlement/PreviousData";
import { useAuth } from "@/context/AuthContext";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { formatDate, formatDateTime, formatInr } from "@/utils/format";
import { earlierOf, keepInRange, laterOf } from "@/utils/dates";
import { amountPaise, money, newSubmissionKey, rowId, sanitizeAmount, type RsaProjectRow } from "@/utils/rsa";
import { allowanceText, extraKmText, kmText, kmUsage } from "@/utils/kmAllowance";
import {
  DEDUCTION_KEYS, STATUS_LABEL, campaignDays, missingReferences, type DailyReference, isHighlightedExpense, travelTotalPaise, travelRowPaise, travelKmError, onRoadBase, paymentsBase, finalFormFrom, finalPayload, finalTotals, validateFinalForm, type FinalForm, type FinalNumberKey, type SettlementContext, type SettlementDetail, type SettlementOptions, type SuspenseRecords,
} from "@/utils/settlement";
import { autoDate, campaignBound, dataEntry } from "@/utils/dataEntry";
import { useActionDate } from "@/components/ui/ActionDate";
import ProofUpload from "@/components/ProofUpload";
import type { Attachment } from "@/types/domain";

const d = (v: unknown) => (v === null || v === undefined || v === "" ? "-" : String(v));

// ------------------------------------------------------------------------------------------------ project picker

export function ProjectPicker({ kind, historical = false }: { kind: "daily" | "final"; historical?: boolean }) {
  const base = paymentsBase(useAuth().user?.role);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const dq = useDebounce(q);
  const list = useApi<{ items: RsaProjectRow[]; total: number; page: number; limit: number }>(`/settlements/projects?q=${encodeURIComponent(dq)}&page=${page}&limit=10${kind === "final" ? "&kind=final" : ""}${historical ? "&historical=true" : ""}`);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / 10)) : 1;
  return (
    <div className="card ds-card">
      <div className="ds-toolbar">
        <input className="ds-search" placeholder="Search trackup / PIF no, client, vehicle, driver" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search projects" />
      </div>
      {list.loading ? <Skeleton rows={5} /> : list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : !list.data?.items.length ? (
        <EmptyState title="No eligible projects" hint={`A project appears here once RSOM approves its budget and a vehicle and driver are allotted.${kind === "final" ? " Vehicles whose driver already has a final settlement are not listed." : ""}`} />
      ) : (
        <>
          <TableWrap>
            <table className="table ds-table sticky-act">
              <thead><tr><th>Project Code</th><th>Trackup No</th><th>Client</th><th>Vertical</th><th>Vehicle</th><th>Driver</th><th>Campaign</th><th>Approved Budget</th><th /></tr></thead>
              <tbody>
                {list.data.items.map((p) => (
                  <tr key={`${p.trackingVehicle}:${p.driverId ?? ""}`}>
                    <td className="num">{p.projectCode || "—"}</td>
                    <td><strong className="num">{p.trackupNumber}</strong><br /><small className="muted">{p.pifNumber}</small></td>
                    <td>{p.clientName}</td>
                    <td><WorkspaceBadge type={p.projectType} /></td>
                    <td>{d(p.vehicleNo)}</td>
                    <td>{d(p.driverName)}<br /><small className="muted">{d(p.driverNumber)}{p.oldDriverCode ? ` (Old: ${p.oldDriverCode})` : ""}</small>{p.replaced && <><br /><small className="muted">Changed driver</small></>}</td>
                    <td className="ds-nowrap">{formatDate(p.campaignFromDate)}<br /><small className="muted">to {formatDate(p.campaignToDate)}</small></td>
                    <td className="ds-amt">{formatInr(p.approvedBudgetAmount)}</td>
                    <td><Link className="btn btn-primary btn-sm" href={`${base}/${kind}?tv=${p.trackingVehicle}${p.replaced ? `&driver=${p.driverId}` : ""}`}>Select</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <div className="pager">
            <span className="muted">{list.data.total} project(s) · page {page} of {pages}</span>
            <div className="inline">
              <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn btn-outline btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ UTR / reference check

/** The daily payments of the project vehicle with their UTR / Payment Reference; RSA fills a missing one here. */
function ReferenceTable({ rows, onSaved }: { rows: DailyReference[]; onSaved: (id: string, reference: string) => void }) {
  const isRsa = useAuth().user?.role === "RSA";
  const toast = useToast();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const save = async (id: string) => {
    setBusy(id);
    try {
      const reference = (typed[id] ?? "").trim();
      await request(`/settlements/${id}/reference`, "POST", { reference });
      onSaved(id, reference);
      toast("Reference saved");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy("");
    }
  };
  if (!rows.length) return <p className="muted">No daily payments for this project vehicle.</p>;
  return (
    <TableWrap>
      <table className="table ds-mini" data-section="daily-references">
        <thead><tr><th>Payment Date</th><th>Project Code</th><th>Vehicle Number</th><th>Driver</th><th className="ds-amt">Amount</th><th>Payment Status</th><th>UTR / Payment Reference</th><th>Verification</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r._id} title={r.paymentNumber}>
              <td>{formatDate(r.date)}</td><td>{d(r.projectCode)}</td><td>{d(r.vehicleNo)}</td><td>{d(r.driverName)} <small className="muted">{r.driverNumber}</small></td>
              <td className="ds-amt">{formatInr(r.amount)}</td><td>{STATUS_LABEL[r.status]}</td>
              <td>
                {r.reference ?? (isRsa ? (
                  <span className="inline">
                    <input className="dsf-in" aria-label={`UTR / Payment Reference of ${r.paymentNumber}`} maxLength={60} value={typed[r._id] ?? ""} onChange={(e) => setTyped({ ...typed, [r._id]: e.target.value })} />
                    <button type="button" className="btn btn-outline btn-sm" disabled={!!busy || !typed[r._id]?.trim()} onClick={() => save(r._id)}>Save Reference</button>
                  </span>
                ) : <span className="muted">RSA adds it</span>)}
              </td>
              <td className={r.reference ? undefined : "text-danger"}>{r.reference ? "Reference Available" : "Reference Pending"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

// ------------------------------------------------------------------------------------------------ context header + side panels

const Row = ({ k, v }: { k: string; v: ReactNode }) => <div><dt>{k}</dt><dd>{v === null || v === undefined || v === "" ? "-" : v}</dd></div>;

const driverQuery = (driver?: string | null) => (driver ? `?driver=${encodeURIComponent(driver)}` : "");

function BudgetPanel({ tv, onClose }: { tv: string; onClose: () => void }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b = useApi<any>(`/settlements/projects/${tv}/budget`);
  return (
    <Modal title="Approved Budget" onClose={onClose} wide>
      {b.loading ? <Skeleton /> : b.error ? <ErrorState message={b.error} /> : b.data && (
        <>
          <dl className="ds-kv">
            <Row k="Budget No" v={b.data.budgetNumber} /><Row k="Approved Amount" v={formatInr(b.data.approvedAmount)} /><Row k="Approved Version" v={`V${b.data.approvedVersion}`} />
            <Row k="Approved By" v={`${d(b.data.approvedBy)} · ${formatDateTime(b.data.approvedAt)}`} />
            <Row k="Mileage" v={b.data.data?.mileage} /><Row k="Est. KM / Day" v={b.data.data?.estimatedKmPerDay} /><Row k="Days" v={b.data.data?.numberOfDays} />
            <Row k="Diesel" v={formatInr(b.data.data?.dieselAmount)} /><Row k="Salary" v={`${formatInr(b.data.data?.salaryAmount)} ${b.data.data?.salaryUnit === "PER_CAMPAIGN" ? "per campaign" : "per day"}`} />
            <Row k="Food" v={`${formatInr(b.data.data?.foodAmount)} ${b.data.data?.foodUnit === "PER_CAMPAIGN" ? "per campaign" : "per day"}`} /><Row k="Halt Food" v={formatInr(b.data.data?.haltFood)} /><Row k="Total KM" v={b.data.data?.totalKm} />
          </dl>
          <h4 className="ds-h4">Versions</h4>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <ul className="ds-list">{b.data.versions.map((v: any) => <li key={v.version}>V{v.version} · {formatInr(v.total)} · {v.updatedBy} · {formatDateTime(v.createdAt)}{v.approved && <b> · approved</b>}</li>)}</ul>
        </>
      )}
    </Modal>
  );
}

function DriverPanel({ tv, driver, onClose }: { tv: string; driver?: string; onClose: () => void }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = useApi<any>(`/settlements/projects/${tv}/driver${driverQuery(driver)}`);
  return (
    <Modal title="Driver" onClose={onClose} wide>
      {r.loading ? <Skeleton /> : r.error ? <ErrorState message={r.error} /> : r.data && (
        <>
          <dl className="ds-kv">
            <Row k="Driver" v={`${r.data.driverName} (${r.data.driverNumber})${r.data.oldDriverCode ? ` (Old: ${r.data.oldDriverCode})` : ""}`} /><Row k="Type" v={r.data.driverType} /><Row k="Mobile" v={r.data.mobileNumber} />
            <Row k={salaryLabel(r.data.driverType)} v={formatInr(r.data.perDaySalary)} /><Row k="Bank" v={r.data.bank.bankName} /><Row k="Account" v={r.data.bank.accountNumber} /><Row k="IFSC" v={r.data.bank.ifscCode} />
            <Row k="Allotted" v={formatDateTime(r.data.allotment.driverAssignedAt)} />
          </dl>
          <h4 className="ds-h4">Advances</h4>
          {r.data.advances.length ? (
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            <ul className="ds-list">{r.data.advances.map((a: any) => <li key={a._id}>{formatDateTime(a.advanceOn ?? a.submittedAt)} · {a.workingDays} days · {formatInr(a.finalAdvanceAmount)} · {a.submittedBy}</li>)}</ul>
          ) : <p className="muted">No advances recorded.</p>}
        </>
      )}
    </Modal>
  );
}

function AdvancePanel({ tv, driver, onClose }: { tv: string; driver?: string; onClose: () => void }) {
  const [days, setDays] = useState("");
  const [res, setRes] = useState<null | { workingDays: number; perDaySalary: number; eligibleAdvanceAmount: number; finalAdvanceAmount: number }>(null);
  const [, setErr] = useErrorState<string>("");
  const check = async () => {
    setErr("");
    setRes(null);
    try {
      setRes(await request(`/settlements/projects/${tv}/advance-eligibility?workingDays=${encodeURIComponent(days)}${driver ? `&driver=${encodeURIComponent(driver)}` : ""}`));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <Modal title="Check Advance Eligibility" onClose={onClose}>
      <p className="muted">Uses the same rule as Driver Advance. Nothing is saved.</p>
      <div className="inline ds-gap">
        <input inputMode="numeric" placeholder="Overall working days" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 3))} aria-label="Working days" />
        <button type="button" className="btn btn-primary" disabled={!days} onClick={check}>Check</button>
      </div>
      {res && <dl className="ds-kv"><Row k="Working days" v={res.workingDays} /><Row k="Per day salary" v={formatInr(res.perDaySalary)} /><Row k="Eligible" v={formatInr(res.eligibleAdvanceAmount)} /><Row k="Advance allowed" v={<b>{formatInr(res.finalAdvanceAmount)}</b>} /></dl>}
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ shared field helpers

function useEntry(tv: string | null, id: string | null) {
  const driver = useSearchParams().get("driver");
  const ctx = useApi<SettlementContext>(tv ? `/settlements/projects/${tv}${driverQuery(id ? null : driver)}` : null);
  const existing = useApi<SettlementDetail>(id ? `/settlements/${id}` : null);
  return { ctx, existing };
}

// ------------------------------------------------------------------------------------------------ daily vehicle payment

interface DailyRow { id: string; optionKey: string; description: string; amount: string; deduct: boolean }

export function DailyPaymentForm({ tv, id }: { tv: string; id: string | null }) {
  const { ctx, existing } = useEntry(tv, id);
  const opts = useApi<SettlementOptions>("/settlements/options").data;
  const [session, setSession] = useState(0);
  if (ctx.loading || existing.loading) return <Skeleton rows={8} />;
  if (ctx.error) return <ErrorState message={ctx.error} />;
  if (existing.error) return <ErrorState message={existing.error} />;
  if (!ctx.data) return null;
  return <DailyInner key={`${existing.data?._id ?? "new"}-${session}`} restart={setSession} ctx={ctx.data} existing={existing.data} expenseOptions={opts?.dailyExpenseOptions ?? DEFAULT_EXPENSES} />;
}
const DEFAULT_EXPENSES = [
  { key: "OTHERS", label: "Others", descriptionRequired: true }, { key: "FUEL", label: "Fuel" }, { key: "FLEET_BALANCE", label: "Fleet Balance" }, { key: "TOLL", label: "Toll" },
  { key: "FOOD_ALLOWANCE", label: "Food Allowance" }, { key: "TRAVEL", label: "Travel" }, { key: "PERMIT", label: "Permit" }, { key: "SERVICE", label: "Service" },
];

interface DieselLine { id: string; amount: string; bunk: string; date: string }

/** Daily Vehicle Payment, laid out like the legacy "VEHICLE PAYMENT" window: entry form left, job details + previous payments right. */
function DailyInner({ ctx, existing, expenseOptions, restart, editReason }: { editReason?: string; ctx: SettlementContext; existing: SettlementDetail | null; expenseOptions: { key: string; label: string; descriptionRequired?: boolean }[]; restart: (next: (n: number) => number) => void }) {
  const router = useRouter();
  const role = useAuth().user?.role;
  // opened from On Road Vehicles: Back and the redirect after saving return there; otherwise to Driver Payments as before
  const fromOnRoad = useSearchParams().get("from") === "on-road";
  const base = fromOnRoad ? onRoadBase(role) : paymentsBase(role);
  const toast = useToast();
  const s = existing?.data;
  const [today] = useState(() => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
  const paymentFor = ctx.projectType;
  // The payment period lies inside the campaign; today is the default only while the campaign is running.
  const campFrom = ctx.campaign.fromDate || undefined;
  const campTo = ctx.campaign.toDate || undefined;
  const defaultDay = autoDate(keepInRange(today, campaignBound(campFrom), campaignBound(campTo)));
  const when = useActionDate(editReason ? "Edit" : "Submission");
  const [fromDate, setFromDate] = useState<string>(s?.fromDate ?? defaultDay);
  const [toDate, setTo] = useState<string>(s?.toDate ?? defaultDay);
  const [periodNote, setPeriodNote] = useState("");
  const setFrom = (v: string) => {
    setFromDate(v);
    if (toDate && v && toDate < v) {
      setTo("");
      setPeriodNote("To Date was cleared because it is before the new From Date. Pick it again.");
    } else setPeriodNote("");
  };
  const dieselMax = earlierOf(toDate, today);
  const [cashInHand, setCash] = useState<boolean>(!!s?.cashInHand);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [diesel, setDiesel] = useState<DieselLine[]>((s?.dieselEntries ?? []).map((x: any) => ({ id: rowId(), amount: String(x.amount), bunk: x.date ? String(x.reference ?? "").replace(` · ${formatDate(x.date)}`, "") : x.reference ?? "", date: x.date ?? "" })));
  const [dDraft, setDDraft] = useState({ amount: "", bunk: "", date: defaultDay });
  const [food, setFood] = useState<string>(s?.foodAmount ? String(s.foodAmount) : "");
  const [advance, setAdvance] = useState<string>(s?.salaryAdvance ? String(s.salaryAdvance) : "");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [rows, setRows] = useState<(DailyRow & { isDefault: boolean })[]>((s?.expenses ?? []).map((e: any) => ({ id: rowId(), optionKey: e.optionKey, description: e.description ?? "", amount: String(e.amount), deduct: !!e.deduct, isDefault: !!e.isDefault })));
  const [xDraft, setXDraft] = useState({ optionKey: "OTHERS", description: "", amount: "", isDefault: false });
  const [selected, setSelected] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "budget" | "driver" | "advance">(null);
  const [comment, setComment] = useState("");
  // a payment entered through Bulk Payment carries its reason and bills: they can be corrected with it
  const withProof = !!s?.bulk || !!s?.remark || !!s?.attachments?.length;
  const [remark, setRemark] = useState<string>(s?.remark ?? "");
  const [proofs, setProofs] = useState<Attachment[]>(s?.attachments ?? []);
  const [uploading, setUploading] = useState(false);
  const [, setErrors] = useErrorState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const key = useRef(newSubmissionKey());
  // cacheComponents keeps this page alive (hidden) after saving. Discard the saved form then, so the next payment for this
  // vehicle (the same day too) starts empty with a new submission key.
  const done = useRef(false);
  useLayoutEffect(() => () => {
    if (done.current) restart((n) => n + 1);
  }, [restart]);

  const p = (x: string) => amountPaise(x) ?? 0;
  const dieselTotal = diesel.reduce((t, r) => t + p(r.amount), 0);
  const add = rows.filter((r) => !r.deduct).reduce((t, r) => t + p(r.amount), 0);
  const ded = rows.filter((r) => r.deduct).reduce((t, r) => t + p(r.amount), 0);
  const total = dieselTotal + p(food) + p(advance) + add;
  const payable = total - ded; // existing rule: diesel + food + salary advance + expenses - expenses marked Deduct

  const addDiesel = () => {
    const e: string[] = [];
    if (!p(dDraft.amount)) e.push("Enter the fuel cost");
    if (dataEntry.enabled && !dDraft.date) e.push("Enter the diesel date");
    if (!dDraft.bunk.trim()) e.push("Enter the diesel / petrol bunk name");
    if (/[<>]/.test(dDraft.bunk)) e.push("Bunk name contains invalid characters");
    if (dDraft.date) {
      if (!dataEntry.enabled && dDraft.date > today) e.push("Diesel date cannot be in the future");
      else if ((fromDate && dDraft.date < fromDate) || (toDate && dDraft.date > toDate)) e.push("Diesel date must be within the payment From and To dates");
    }
    if (e.length) return setErrors(e);
    setErrors([]);
    setDiesel([...diesel, { id: rowId(), amount: dDraft.amount, bunk: dDraft.bunk.trim(), date: dDraft.date }]);
    setDDraft({ amount: "", bunk: "", date: dDraft.date });
  };
  const addExpense = () => {
    const o = expenseOptions.find((x) => x.key === xDraft.optionKey);
    const e: string[] = [];
    if (!o) e.push("Choose an expense detail");
    if (o?.descriptionRequired && !xDraft.description.trim()) e.push(`Description is required for ${o.label}`);
    if (!p(xDraft.amount)) e.push("Amount must be greater than zero");
    const sig = (r: { optionKey: string; description: string; amount: string }) => `${r.optionKey}|${r.description.trim().toLowerCase()}|${p(r.amount)}`;
    if (rows.some((r) => !r.deduct && sig(r) === sig(xDraft))) e.push("This expense is already added");
    if (e.length) return setErrors(e);
    setErrors([]);
    setRows([...rows, { id: rowId(), optionKey: xDraft.optionKey, description: xDraft.description.trim(), amount: xDraft.amount, deduct: false, isDefault: xDraft.isDefault }]);
    setXDraft({ optionKey: xDraft.optionKey, description: "", amount: "", isDefault: false });
  };
  const deleteSelected = () => {
    if (!selected) return setErrors(["Select a row in the table to delete"]);
    setRows(rows.filter((r) => r.id !== selected));
    setDiesel(diesel.filter((r) => r.id !== selected));
    setSelected(null);
  };

  const submit = async () => {
    const e: string[] = [];
    if (!fromDate || !toDate) e.push("From Date and To Date are required");
    else if (toDate < fromDate) e.push("To Date cannot be before From Date");
    else if (!dataEntry.enabled && !(s && fromDate === s.fromDate && toDate === s.toDate)) {
      // same rule as the server; an unchanged period of a payment being corrected is accepted
      if (campFrom && fromDate < campFrom) e.push("From Date cannot be before the campaign start date");
      if (campTo && toDate > campTo) e.push("To Date cannot be after the campaign end date");
    }
    if (diesel.some((r) => r.date && ((!dataEntry.enabled && r.date > today) || r.date < fromDate || r.date > toDate))) e.push("Every diesel date must be within the payment period and not in the future");
    for (const [label, v] of [["Food", food], ["Salary Advance", advance]] as const) if (amountPaise(v) === null) e.push(`${label} must contain digits only`);
    if (p(dDraft.amount)) e.push("Click + to add the fuel cost entered, or clear it");
    if (!total) e.push("Enter at least one amount");
    if (dataEntry.enabled && diesel.some((r) => !r.date)) e.push("Every diesel entry needs its date: delete it and add it again");
    if (when.error) e.push(when.error);
    if (payable < 0) e.push("The deductions are more than the payable amount");
    if (s?.bulk && (diesel.length || rows.length || p(advance))) {
      if (!remark.trim()) e.push("Reason is required for every payment except Food");
      if (!dataEntry.enabled && !proofs.length) e.push("An attachment (image or PDF) is required for every payment except Food");
    }
    setErrors(e);
    if (e.length) return;
    setBusy(true);
    const body = {
      paymentFor, fromDate, toDate, cashInHand, ...(ctx.replaced ? { driverId: ctx.driverId } : {}), foodAmount: food.trim(), salaryAdvance: advance.trim(), idempotencyKey: key.current, ...when.body,
      dieselEntries: diesel.map((r) => ({ amount: r.amount.trim(), mode: cashInHand ? "Cash" : undefined, reference: r.bunk ? `${r.bunk}${r.date ? ` · ${formatDate(r.date)}` : ""}`.slice(0, 120) : undefined, ...(dataEntry.enabled ? { date: r.date } : {}) })),
      expenses: rows.map((r) => ({ optionKey: r.optionKey, description: r.description.trim() || undefined, amount: r.amount.trim(), deduct: r.deduct, isDefault: r.isDefault })),
      ...(withProof ? { remark: remark.trim(), attachments: proofs } : {}),
    };
    try {
      const saved = editReason
        ? await request<SettlementDetail>(`/settlements/${existing!._id}/edit`, "POST", { ...body, reason: editReason, version: existing!.version })
        : existing
        ? await request<SettlementDetail>(`/settlements/${existing._id}/resubmit`, "POST", { ...body, comment: comment.trim() || undefined })
        : await request<SettlementDetail>(`/settlements/projects/${ctx.trackingVehicle}/daily`, "POST", body);
      done.current = true;
      toast(editReason ? `${saved.paymentNumber} saved as version ${saved.version}` : `${saved.paymentNumber} saved and sent to RSOM for approval`);
      router.push(base);
    } catch (x) {
      setErrors([(x as Error).message]);
      setBusy(false);
    }
  };

  const label = (k: string) => expenseOptions.find((o) => o.key === k)?.label ?? k;
  const history = ctx.previousPayments ?? [];
  const [references, setReferences] = useState(ctx.dailyReferences ?? []);
  // unsaved entries are protected against reload / tab close / Close (not after a successful save)
  const dirty = !busy && (diesel.length > 0 || rows.length > 0 || !!food.trim() || !!advance.trim() || !!dDraft.amount.trim() || !!xDraft.amount.trim() || !!comment.trim());
  const confirmLeave = useUnsavedChanges(dirty);

  return (
    <div className="dsf fsf vpd">
      <div className="dsf-title fsf-head"><span>VEHICLE PAYMENT <WorkspaceBadge type={paymentFor} /></span><Link className="dsf-back" href={base} onClick={(e) => { if (!confirmLeave()) e.preventDefault(); }}>{fromOnRoad ? "← Back to on road vehicles" : "← Back to driver payments"}</Link></div>
      {existing && <div className="alert"><ReadMore>{editReason ? `Editing ${existing.paymentNumber} (reason: ${editReason})` : `Correcting ${existing.paymentNumber} (rejected: ${existing.rejectionReason})`}. Saving creates version {existing.version + 1}.</ReadMore></div>}
      <section className="fsf-card" aria-label="Job details">
        <h2>Job Details</h2>
        <div className="fsf-grid vpd-job">
          <div className="fsf-field"><span className="fsf-label">JobSheet No</span><span className="fsf-value">{ctx.campaign.jsNumber ?? ctx.trackupNumber}</span></div>
          <div className="fsf-field"><span className="fsf-label">PIF No</span><span className="fsf-value">{ctx.pifNumber}</span></div>
          <div className="fsf-field"><span className="fsf-label">Vehicle No</span><span className="fsf-value">{ctx.vehicleNo}</span></div>
          <div className="fsf-field"><span className="fsf-label">Client Name</span><span className="fsf-value">{ctx.clientName}</span></div>
          <div className="fsf-field"><span className="fsf-label">Driver Name</span><span className="fsf-value">{ctx.driverName}</span></div>
          <div className="fsf-field"><span className="fsf-label">Payment No</span><span className="fsf-value">{existing?.paymentNumber ?? "Auto on save"}</span></div>
          {ctx.campaign.km && ctx.campaign.km.totalAllowedKm !== null && <div className="fsf-field fsf-span2"><span className="fsf-label">Total Allowed KM</span><span className="fsf-value">{allowanceText(ctx.campaign.km)}</span></div>}
        </div>
      </section>

      <div className="vpd-body">
        {/* ---------------- left: entry form */}
        <div className="vpd-col">
          <section className="fsf-card">
            <h2>Payment Details</h2>
            <div className="fsf-grid fsf-grid-main vpd-grid">
              <div className="fsf-field"><span className="fsf-label">Payment For</span><Select className="dsf-in" value={paymentFor} disabled aria-label="Payment For"><option value="ROADSHOW">RoadShow</option><option value="SIGNAGE">Signage</option></Select></div>
              <div className="fsf-field"><span className="fsf-label">From Date</span><DateInput className="dsf-in" value={fromDate} min={campFrom} max={campTo} onChange={(e) => setFrom(e.target.value)} aria-label="From Date" /></div>
              <div className="fsf-field"><span className="fsf-label">To Date</span><DateInput className="dsf-in" value={toDate} min={laterOf(fromDate, campFrom)} max={campTo} onChange={(e) => { setTo(e.target.value); setPeriodNote(""); }} aria-label="To Date" /></div>
              {when.field}
              <div className="fsf-field"><span className="fsf-label">Food</span><input className="dsf-in num-input" inputMode="decimal" placeholder="0.00" aria-label="Food" value={food} onChange={(e) => setFood(sanitizeAmount(e.target.value))} /></div>
              <div className="fsf-field"><span className="fsf-label">Salary Advance</span><input className="dsf-in num-input" inputMode="decimal" placeholder="0.00" aria-label="Salary Advance" value={advance} onChange={(e) => setAdvance(sanitizeAmount(e.target.value))} /></div>
            </div>
            <div className="vpd-note">
              <label className="vp-check"><input type="checkbox" checked={cashInHand} onChange={(e) => setCash(e.target.checked)} /> Cash In Hand</label>
              {(periodNote || campFrom) && <small className={periodNote ? "toll-warn" : "muted"} role="status">{periodNote || `${ctx.driverPeriod ? "Driver period" : "Campaign"} ${formatDate(campFrom)} → ${formatDate(campTo)}`}</small>}
            </div>
          </section>

          <section className="fsf-card">
            <h2>Fuel &amp; Expenses</h2>
            <div className="vpd-entry vpd-fuel">
              <b>Fuel</b>
              <DateInput className="dsf-in" aria-label="Diesel date" value={dDraft.date} min={fromDate || campFrom} max={dieselMax} onChange={(e) => setDDraft({ ...dDraft, date: e.target.value })} />
              <input className="dsf-in" placeholder="Diesel / petrol bunk name" aria-label="Bunk name" maxLength={90} value={dDraft.bunk} onChange={(e) => setDDraft({ ...dDraft, bunk: e.target.value })} onKeyDown={(e) => e.key === "Enter" && addDiesel()} />
              <input className="dsf-in num-input" inputMode="decimal" placeholder="Fuel cost" aria-label="Fuel cost" value={dDraft.amount} onChange={(e) => setDDraft({ ...dDraft, amount: sanitizeAmount(e.target.value) })} />
              <button type="button" className="dsf-btn dsf-add" onClick={addDiesel} aria-label="Add diesel entry">Add</button>
            </div>
            <div className="vpd-entry">
              <b>Expense</b>
              <Select className="dsf-in" aria-label="Expense detail" value={xDraft.optionKey} onChange={(e) => setXDraft({ ...xDraft, optionKey: e.target.value })}>
                {["FUEL", "FLEET_BALANCE", "TOLL", "FOOD_ALLOWANCE", "TRAVEL", "PERMIT", "SERVICE", "OTHERS"].filter((k) => expenseOptions.some((o) => o.key === k)).map((k) => <option key={k} value={k}>{label(k)}</option>)}
              </Select>
              <input className="dsf-in" placeholder="Description" aria-label="Expense description" maxLength={200} value={xDraft.description} onChange={(e) => setXDraft({ ...xDraft, description: e.target.value })} />
              <input className="dsf-in num-input" placeholder="Amount" inputMode="decimal" aria-label="Expense amount" value={xDraft.amount} onChange={(e) => setXDraft({ ...xDraft, amount: sanitizeAmount(e.target.value) })} onKeyDown={(e) => e.key === "Enter" && addExpense()} />
              <button type="button" className="dsf-btn dsf-add" onClick={addExpense} aria-label="Add expense">Add</button>
              <label className="vp-check"><input type="checkbox" checked={xDraft.isDefault} onChange={(e) => setXDraft({ ...xDraft, isDefault: e.target.checked })} /> Is Default</label>
            </div>
            <div className="vp-table">
              <table>
                <thead><tr><th>DETAIL</th><th>DESCRIPTION</th><th className="ds-amt">AMOUNT</th><th>DEDUCT</th></tr></thead>
                <tbody>
                  {diesel.map((r) => (
                    <tr key={r.id} className={selected === r.id ? "sel" : ""} onClick={() => setSelected(r.id)}>
                      <td>Diesel</td><td>{r.bunk}{r.date ? ` · ${formatDate(r.date)}` : ""}</td><td className="ds-amt">{money(p(r.amount))}</td><td />
                    </tr>
                  ))}
                  {rows.map((r) => (
                    <tr key={r.id} className={selected === r.id ? "sel" : ""} onClick={() => setSelected(r.id)}>
                      <td>{label(r.optionKey)}{r.isDefault && <small className="muted"> (default)</small>}</td><td>{r.description || "-"}</td>
                      <td className="ds-amt">{r.deduct ? "−" : ""}{money(p(r.amount))}</td>
                      <td><input type="checkbox" aria-label="Deduct" checked={r.deduct} onClick={(e) => e.stopPropagation()} onChange={(e) => setRows(rows.map((x) => (x.id === r.id ? { ...x, deduct: e.target.checked } : x)))} /></td>
                    </tr>
                  ))}
                  {!diesel.length && !rows.length && <tr><td colSpan={4} className="dsf-empty">No fuel or expenses added yet</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="vpd-note">
              <small className="muted">{selected ? "1 row selected" : "Click a row to select it"}</small>
              <button type="button" className="dsf-btn dsf-btn-red" onClick={deleteSelected} disabled={!selected}>Delete</button>
            </div>
          </section>

          {withProof && (
            <>
              <div className="vp-payable"><label>Reason</label><input className="dsf-in dsf-grow" maxLength={200} value={remark} onChange={(e) => setRemark(e.target.value)} aria-label="Payment reason" /></div>
              <div className="vp-payable"><label>Attachments</label><ProofUpload value={proofs} onChange={setProofs} onBusy={setUploading} onError={(m) => setErrors([m])} label="Payment attachments" disabled={busy} /></div>
            </>
          )}
          {existing && !editReason && <div className="vp-payable"><label>Resubmission note</label><input className="dsf-in dsf-grow" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What was corrected" /></div>}
        </div>

        {/* ---------------- right: totals + previous payments */}
        <div className="vpd-col">
          <section className="fsf-card fsf-summary" aria-label="Payment summary">
            <h2>Summary</h2>
            <div className="fsf-total"><span>Fuel</span><b>{money(dieselTotal)}</b></div>
            <div className="fsf-total"><span>Food</span><b>{money(p(food))}</b></div>
            <div className="fsf-total"><span>Salary Advance</span><b>{money(p(advance))}</b></div>
            <div className="fsf-total"><span>Expenses</span><b>{money(add)}</b></div>
            <div className="fsf-total fsf-gross"><span>Total</span><b>{money(total)}</b></div>
            <div className="fsf-total"><span>Deduction</span><b>{ded ? "−" : ""}{money(ded)}</b></div>
            <div className="fsf-total fsf-net"><span>Total Payable</span><input className={`dsf-in dsf-ro num-input${payable < 0 ? " dsf-neg" : ""}`} aria-label="Total Payable" readOnly tabIndex={-1} value={money(payable)} /></div>
          </section>
          <section className="fsf-card vpd-hist">
            <h2>Previous Payments</h2>
          <div className="vp-hist">
            <table>
              <thead><tr><th>Date</th><th className="ds-amt">Amount</th><th>Mode</th><th>Bank Name</th></tr></thead>
              <tbody>
                {history.length === 0 && <tr><td colSpan={4} className="dsf-empty">No previous payments for this vehicle</td></tr>}
                {history.map((h) => (
                  <tr key={`${h.source}-${h.paymentNumber}`} title={`${h.paymentNumber} · ${h.status}`}>
                    <td>{formatDate(h.date)}</td><td className="ds-amt">{(Number(h.amount) || 0).toFixed(2)}</td><td>{h.mode}{h.source === "FINAL" ? " · Final settlement" : ""}{h.driverName ? ` · ${h.driverName}` : ""}</td><td>{d(h.bankName)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </section>
        </div>
      </div>

      <section className="fsf-card" aria-label="Daily payment history">
        <h2>Daily Payment History</h2>
        {missingReferences(references).length > 0 && <p className="text-danger">{missingReferences(references).length} without a UTR / Payment Reference: the final settlement stays blocked until they are added.</p>}
        <ReferenceTable rows={references} onSaved={(id, reference) => setReferences((all) => all.map((r) => (r._id === id ? { ...r, reference } : r)))} />
      </section>

      <div className="dsf-actions">
        <button type="button" className="dsf-btn dsf-btn-amber" onClick={() => setPanel("budget")}>View Budget</button>
        <button type="button" className="dsf-btn dsf-btn-amber" onClick={() => setPanel("driver")}>View Driver</button>
        <button type="button" className="dsf-btn dsf-btn-amber" onClick={() => setPanel("advance")}>Check Advance Eligibility</button>
        <span className="topbar-spacer" />
        <button type="button" className="dsf-btn dsf-btn-pink" disabled={busy || uploading} onClick={submit}>{busy ? "Saving…" : "Save"}</button>
        <Link className="dsf-btn dsf-btn-plain" href={base} onClick={(e) => { if (!confirmLeave()) e.preventDefault(); }}>Close</Link>
      </div>
      {panel === "budget" && <BudgetPanel tv={ctx.trackingVehicle} onClose={() => setPanel(null)} />}
      {panel === "driver" && <DriverPanel tv={ctx.trackingVehicle} driver={ctx.replaced ? ctx.driverId : undefined} onClose={() => setPanel(null)} />}
      {panel === "advance" && <AdvancePanel tv={ctx.trackingVehicle} driver={ctx.replaced ? ctx.driverId : undefined} onClose={() => setPanel(null)} />}
    </div>
  );
}
// ------------------------------------------------------------------------------------------------ final driver salary & expenses

export function FinalSettlementForm({ tv, id }: { tv: string; id: string | null }) {
  const { ctx, existing } = useEntry(tv, id);
  const opts = useApi<SettlementOptions>("/settlements/options");
  if (ctx.loading || existing.loading || opts.loading) return <Skeleton rows={10} />;
  if (ctx.error) return <ErrorState message={ctx.error} />;
  if (existing.error) return <ErrorState message={existing.error} />;
  if (!ctx.data || !opts.data) return null;
  return <FinalInner key={existing.data?._id ?? "new"} ctx={ctx.data} existing={existing.data} opts={opts.data} />;
}

const noRestart = () => {}; // an edit is never followed by another entry on the same form

/** RBP or RSA edits a payment pending approval: the reason comes first (as with Reject), then the same form, saved as a new version. */
export function PaymentEdit({ id }: { id: string }) {
  const base = paymentsBase(useAuth().user?.role);
  const r = useApi<{ context: SettlementContext; payment: SettlementDetail }>(`/settlements/${id}/edit-context`);
  const opts = useApi<SettlementOptions>("/settlements/options");
  const router = useRouter();
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [, setErr] = useErrorState<string>("");
  // this page may be kept alive (hidden) after leaving: the next edit asks for its own reason and reloads
  const reload = useRef(r.reload);
  useLayoutEffect(() => { reload.current = r.reload; });
  useLayoutEffect(() => () => { setText(""); setReason(""); reload.current(); }, []);
  if (r.loading || opts.loading) return <Skeleton rows={10} />;
  if (r.error) return <><ErrorState message={r.error} /><Link className="btn btn-outline" href={base}>Back to driver payments</Link></>;
  if (!r.data || !opts.data) return null;
  const p = r.data.payment;
  if (!reason)
    return (
      <div className="card ds-card ds-inline-form">
        <h2>Edit {p.paymentNumber}</h2>
        <p className="muted">Saving creates version {p.version + 1}. Version {p.version} stays in the version history.</p>
        <label className="field">Reason for edit *<textarea rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} autoFocus /></label>
        <div className="actions-row">
          <button type="button" className="btn btn-outline" onClick={() => router.push(base)}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => (text.trim().length < 3 ? setErr("Enter the reason for editing") : setReason(text.trim()))}>Continue to Edit</button>
        </div>
      </div>
    );
  if (p.category === "DAILY")
    return <DailyInner key={`${p._id}:${p.version}`} restart={noRestart} ctx={r.data.context} existing={p} expenseOptions={opts.data.dailyExpenseOptions ?? DEFAULT_EXPENSES} editReason={reason} />;
  return <FinalInner key={`${p._id}:${p.version}`} ctx={r.data.context} existing={p} opts={opts.data} editReason={reason} />;
}

/**
 * Final Driver Salary & Expenses, laid out like the legacy "DRIVER SALARY AND EXPENSES" screen:
 * header (RoadShow detail | driver detail | bank), salary & fuel block (left), expense claims (right), deductions + net (bottom).
 * Every figure is prefilled from saved records and recalculated on each change; the server recalculates again on save.
 */
function FinalInner({ ctx, existing, opts, editReason }: { ctx: SettlementContext; existing: SettlementDetail | null; opts: SettlementOptions; editReason?: string }) {
  const router = useRouter();
  const base = paymentsBase(useAuth().user?.role);
  const toast = useToast();
  // test-only client-side draft (?mockDraft=1): never saved until Save is pressed
  const mockAsked = useSearchParams().get("mockDraft") === "1" && !existing;
  const mockOn = mockAsked && isMockDraftTarget(ctx);
  const [f, setF] = useState<FinalForm>(() => (mockOn ? applyMockFinalDraft(finalFormFrom(ctx, null)) : finalFormFrom(ctx, existing?.data ?? null)));
  const [initialForm, setInitialForm] = useState(() => JSON.stringify(finalFormFrom(ctx, existing?.data ?? null)));
  const [comment, setComment] = useState("");
  const [, setErrors] = useErrorState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<null | "suspense" | "onroad">(null);
  const [draft, setDraft] = useState({ category: "", description: "", quantity: "1", cost: "" });
  const [, setDraftErr] = useErrorState<string>("");
  const when = useActionDate(editReason ? "Edit" : "Settlement");
  const [entryDate] = useState(() => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
  const key = useRef(newSubmissionKey());
  const t = useMemo(() => finalTotals(f), [f]);
  const km = ctx.campaign.km ? kmUsage(ctx.campaign.km, t.resultKm) : null; // the server recalculates and saves the same figures
  // the settlement's own campaign period (the project's dates until changed here)
  const period = (from: string, to: string) => campaignDays({ campaign: { ...ctx.campaign, fromDate: from, toDate: to } });
  const days = period(f.campaignFrom, f.campaignTo);
  // after a driver change: the most days this driver can be paid for within the chosen dates (the server checks the same)
  const worked = ctx.driverPeriod ? ctx.driverPeriod.ranges.reduce((s, r) => {
    const x = period(r.from > f.campaignFrom ? r.from : f.campaignFrom, r.to < f.campaignTo ? r.to : f.campaignTo);
    return { onRoadDays: s.onRoadDays + (x?.onRoadDays ?? 0), onRoadSundays: s.onRoadSundays + (x?.onRoadSundays ?? 0) };
  }, { onRoadDays: 0, onRoadSundays: 0 }) : null;
  const periodChanged = f.campaignFrom !== (ctx.campaign.fromDate ?? "") || f.campaignTo !== (ctx.campaign.toDate ?? "");
  const setPeriod = (campaignFrom: string, campaignTo: string) => {
    const next = ctx.driverPeriod ? null : period(campaignFrom, campaignTo);
    setF({
      ...f, campaignFrom, campaignTo,
      n: next ? { ...f.n, onRoadDays: String(next.onRoadDays || ""), onRoadSundays: String(next.onRoadSundays || "") } : f.n,
    });
  };
  // each entry's KM drives its price (KM x Rs 1 + Rs 100); a legacy single amount becomes one entry on first edit
  const legacyTravels = () => (f.travels.length || !f.n.travelKm ? f.travels : [{ id: "t0", km: f.n.travelKm, details: f.travelDetails }]);
  const setTravels = (travels: typeof f.travels) => setF({ ...f, travels, n: { ...f.n, travelPay: "", travelRate: "", travelKm: "" }, travelDetails: "" });
  const setTravel = (id: string, patch: Partial<(typeof f.travels)[number]>) => setTravels(legacyTravels().map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const addTravel = () => setTravels([...legacyTravels(), { id: `t${Date.now()}`, km: "", details: "" }]);
  const removeTravel = (id: string) => setTravels(legacyTravels().filter((t) => t.id !== id));
  const pv = (s: string) => amountPaise(s) ?? 0;
  const setN = (k: FinalNumberKey, v: string) => setF({ ...f, n: { ...f.n, [k]: v } });
  const setD = (k: (typeof DEDUCTION_KEYS)[number], v: string) => setF({ ...f, deductions: { ...f.deductions, [k]: v } });
  const blocked = !existing && ctx.existingFinal;
  const [references, setReferences] = useState(ctx.dailyReferences ?? []);
  // an RSA edit of a pending settlement is not a new submission
  const missing = editReason ? 0 : missingReferences(references).length;
  const marked = existing ? null : ctx.carryForward;
  const isRsa = useAuth().user?.role === "RSA";
  const [cancelReason, setCancelReason] = useState("");
  const carryAction = async (url: string, body: unknown, done: string) => {
    setBusy(true);
    try {
      await request(url, "POST", body);
      toast(done);
      router.push(base);
    } catch (x) {
      toast((x as Error).message, "error");
      setBusy(false);
    }
  };
  const isRoadshow = ctx.projectType === "ROADSHOW";

  // plain render helpers (not components), so inputs keep focus while typing
  const num = (k: FinalNumberKey, o: { placeholder?: string; w?: string } = {}) => (
    <input key={k} className={`dsf-in num-input${o.w ? ` ${o.w}` : ""}`} inputMode="decimal" aria-label={o.placeholder ?? k} placeholder={o.placeholder} value={f.n[k]} onChange={(e) => setN(k, sanitizeAmount(e.target.value))} />
  );
  const ro = (v: string, w?: string) => <input className={`dsf-in dsf-ro num-input${w ? ` ${w}` : ""}`} value={v} readOnly tabIndex={-1} />;

  const addExpense = () => {
    const cat = opts.finalExpenseCategories.find((c) => c.key === draft.category);
    const e: string[] = [];
    if (!cat) e.push("Choose an expense category");
    if (cat?.descriptionRequired && !draft.description.trim()) e.push(`Enter the details for ${cat.label}`);
    if (!pv(draft.quantity)) e.push("Quantity / hours / days must be greater than zero");
    if (!pv(draft.cost)) e.push("Cost must be greater than zero");
    const sig = `${draft.category}|${draft.description.trim().toLowerCase()}`;
    if (f.expenses.some((x) => `${x.category}|${x.description.trim().toLowerCase()}` === sig)) e.push("This expense is already added");
    if (e.length) return setDraftErr(e.join("; "));
    setDraftErr("");
    setF({ ...f, expenses: [...f.expenses, { id: rowId(), category: draft.category, description: draft.description.trim(), quantity: draft.quantity, cost: draft.cost, approved: "" }] });
    setDraft({ category: "", description: "", quantity: "1", cost: "" });
  };

  const submit = async () => {
    const e = validateFinalForm(f, worked ? worked.onRoadDays + worked.onRoadSundays : days?.calendar ?? null);
    if (when.error) e.push(when.error);
    setErrors(e);
    if (e.length) return;
    setBusy(true);
    try {
      const body = { ...finalPayload(f, key.current), ...(ctx.replaced ? { driverId: ctx.driverId } : {}), ...when.body };
      const saved = editReason
        ? await request<SettlementDetail>(`/settlements/${existing!._id}/edit`, "POST", { ...body, reason: editReason, version: existing!.version })
        : existing
          ? await request<SettlementDetail>(`/settlements/${existing._id}/resubmit`, "POST", { ...body, comment: comment.trim() || undefined })
          : await request<SettlementDetail>(`/settlements/projects/${ctx.trackingVehicle}/final`, "POST", body);
      toast(editReason ? `${saved.paymentNumber} saved as version ${saved.version}` : `${saved.paymentNumber} saved and sent to RSO for approval`);
      router.push(base);
    } catch (x) {
      setErrors([(x as Error).message]);
      setBusy(false);
    }
  };

  const earn = (label: string) => t.earnings.find((e) => e.label === label)?.amount ?? 0;
  const dirty = !busy && (JSON.stringify(f) !== initialForm || !!comment.trim() || !!draft.cost.trim());
  const confirmLeave = useUnsavedChanges(dirty);
  // after Previous Data is saved the server's new records replace the ones loaded with the form
  const [updatedSuspense, setUpdatedSuspense] = useState<SuspenseRecords | null>(null);
  const suspense = updatedSuspense ?? ctx.suspense ?? { rows: [], total: 0 };
  const onSuspense = (next: SuspenseRecords) => {
    setUpdatedSuspense(next);
    setF((cur) => ({ ...cur, n: { ...cur.n, suspenseAmount: String(next.total) } }));
    setInitialForm((saved) => { // already saved on the server: it must not count as an unsaved change of this form
      const was = JSON.parse(saved) as FinalForm;
      return JSON.stringify({ ...was, n: { ...was.n, suspenseAmount: String(next.total) } });
    });
  };
  const perDayTotal = pv(f.n.perDaySalary) + pv(f.n.perDayFood);

  return (
    <div className="dsf fsf">
      <header className="dsf-title fsf-head">
        <div>
          <span>DRIVER SALARY AND EXPENSES</span>
          <small>{[f.jsNumber || ctx.trackupNumber, ctx.pifNumber, ctx.clientName, ctx.vehicleNo, existing?.paymentNumber].filter(Boolean).join("  ·  ")}</small>
        </div>
        <Link className="dsf-back" href={base} onClick={(e) => { if (!confirmLeave()) e.preventDefault(); }}>← Back to driver payments</Link>
      </header>
      {mockOn && <div className="alert" role="status"><b>MOCK DRAFT (test data, not saved).</b> These values are filled in this browser only. Nothing is stored until you press Save, and the server then recalculates and checks the suspense and closing balance against the real records.</div>}
      {mockAsked && !mockOn && <div className="alert" role="status">Mock draft not applied: it is for {MOCK_DRAFT_VEHICLE} only.</div>}
      {blocked && <div className="alert">A final settlement ({ctx.existingFinal!.paymentNumber}, {ctx.existingFinal!.status.toLowerCase()}) already exists for this driver on this vehicle. Only one final settlement is allowed.</div>}
      {existing && <div className="alert"><ReadMore>{editReason ? `Editing ${existing.paymentNumber} (reason: ${editReason})` : `Correcting ${existing.paymentNumber} (rejected: ${existing.rejectionReason})`}. Saving creates version {existing.version + 1}.</ReadMore></div>}

      {marked && (
        <div className="alert">
          Suspense of {formatInr(marked.amount)} was marked for carry forward by {marked.markedBy} on {formatDate(marked.markedAt.slice(0, 10))}. No final settlement can be saved here.
          {isRsa && (
            <span className="dsf-period">
              <input className="dsf-in" aria-label="Reason for cancelling the carry forward" placeholder="Reason for cancelling" maxLength={500} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              <button type="button" className="dsf-btn dsf-btn-plain" disabled={busy || cancelReason.trim().length < 3} onClick={() => carryAction(`/settlements/carry-forward/${marked._id}/cancel`, { reason: cancelReason }, "Carry forward cancelled")}>Cancel carry forward</button>
            </span>
          )}
        </div>
      )}

      {!editReason && references.length > 0 && (
        <section className="fsf-card" aria-label="Payment reference check">
          <h2>Daily Payment References</h2>
          {missing > 0 && <div className="alert" role="alert">{missing} daily payment{missing > 1 ? "s have" : " has"} no UTR / Payment Reference. The final settlement can be saved only after every one has a reference.</div>}
          <ReferenceTable rows={references} onSaved={(id, reference) => setReferences((all) => all.map((r) => (r._id === id ? { ...r, reference } : r)))} />
        </section>
      )}

      <div className="fsf-top">
        <section className="fsf-card">
          <h2>{isRoadshow ? "RoadShow Detail" : "Signage Detail"}</h2>
          <div className="fsf-grid fsf-grid-main">
            <div className="fsf-field"><span className="fsf-label">JS.No</span><span className="fsf-value">{f.jsNumber || ctx.trackupNumber}</span></div>
            <div className="fsf-field"><span className="fsf-label">PIF No</span><span className="fsf-value">{ctx.pifNumber}</span></div>
            <div className="fsf-field"><span className="fsf-label">Client</span><span className="fsf-value">{ctx.clientName}</span></div>
            <div className="fsf-field fsf-span-3"><span className="fsf-label">Campaign Period</span><span className="dsf-period">
              <b>From:</b><DateInput className="dsf-in dsf-w-date" aria-label="Campaign Start Date" value={f.campaignFrom} max={f.campaignTo || undefined} onChange={(e) => setPeriod(e.target.value, f.campaignTo)} />
              <b>To:</b><DateInput className="dsf-in dsf-w-date" aria-label="Campaign End Date" value={f.campaignTo} min={f.campaignFrom || undefined} onChange={(e) => setPeriod(f.campaignFrom, e.target.value)} />
            </span></div>
            {when.field ?? <div className="fsf-field"><span className="fsf-label">Date</span>{ro(formatDate(entryDate), "dsf-w-date")}</div>}
            <div className="fsf-field"><span className="fsf-label">Reporting Date</span><input className="dsf-in dsf-ro dsf-w-date" aria-label="Reporting Date" value={formatDate(f.reportingDate)} readOnly tabIndex={-1} /></div>
            <div className="fsf-field"><span className="fsf-label">Location</span><input className="dsf-in" aria-label="Location" value={f.location} maxLength={120} onChange={(e) => setF({ ...f, location: e.target.value })} /></div>
            <div className="fsf-field"><span className="fsf-label">Estimated KM Per Day</span>{num("estimatedKmPerDay")}</div>
            <div className="fsf-field"><span className="fsf-label">Fixed Mileage</span>{num("fixedMileage")}</div>
            <div className="fsf-field"><span className="fsf-label">Fuel Rate</span>{num("dieselCost")}</div>
          </div>
        </section>
        <section className="fsf-card">
          <h2>Driver Detail</h2>
          <div className="fsf-grid fsf-grid-2">
            <div className="fsf-field"><span className="fsf-label">Vehicle No</span><span className="fsf-value">{ctx.vehicleNo}</span></div>
            <div className="fsf-field"><span className="fsf-label">Total Days</span><span className="fsf-value">{d(periodChanged ? days?.calendar : ctx.campaign.totalDays)}</span></div>
            <div className="fsf-field fsf-span2"><span className="fsf-label">Driver Name</span><span className="fsf-value">{ctx.driverNumber}/{ctx.driverName}{ctx.oldDriverCode ? ` (Old: ${ctx.oldDriverCode})` : ""}</span></div>
            <div className="fsf-field"><span className="fsf-label">Suspense Amt</span><span className="fsf-with-btn"><input className="dsf-in dsf-ro num-input" aria-label="Suspense Amount" readOnly tabIndex={-1} value={money(pv(f.n.suspenseAmount))} title="Calculated from daily payments with a Reference No. / UTR" /><button type="button" className="dsf-btn dsf-btn-amber" title="View advances" aria-label="View suspense records" onClick={() => setPanel("suspense")}><svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg></button></span></div>
          </div>
        </section>
        <section className="fsf-card fsf-bank">
          <h2>Bank Details</h2>
          <dl>
            <div><dt>Account Name</dt><dd>{d(ctx.bank.accountName ?? ctx.driverName)}</dd></div>
            <div><dt>Account No</dt><dd>{d(ctx.bank.accountNumber)}</dd></div>
            <div><dt>Bank</dt><dd>{d(ctx.bank.bankName)}</dd></div>
            <div><dt>IFSC Code</dt><dd>{d(ctx.bank.ifscCode)}</dd></div>
          </dl>
          <div className="fsf-field fsf-calc"><span className="fsf-label">Closing Balance</span>{ro(money(pv(f.closingAvailable) + pv(f.carriedAvailable)))}</div>
        </section>
      </div>

      <div className="fsf-pay">
        <section className="fsf-card">
          <h2>Total Per Day Salary</h2>
          <div className="fsf-grid">
            <div className="fsf-field"><span className="fsf-label">Per Day Salary</span>{num("perDaySalary", { placeholder: "Per Day Salary" })}</div>
            <div className="fsf-field"><span className="fsf-label">Per Day Food</span>{num("perDayFood", { placeholder: "Per Day Food" })}</div>
            <div className="fsf-field fsf-calc"><span className="fsf-label">Total Per Day Salary</span>{ro(money(perDayTotal))}</div>
          </div>
        </section>
        <section className="fsf-card">
          <h2>Travel</h2>
          {legacyTravels().map((t, i) => (
            <div className="fsf-grid fsf-grid-travel" key={t.id}>
              <div className="fsf-field"><span className="fsf-label">Travel KM</span><input className="dsf-in num-input" inputMode="decimal" aria-label={`Travel ${i + 1} KM`} min={200} aria-invalid={!!travelKmError(t.km)} value={t.km} onChange={(e) => setTravel(t.id, { km: sanitizeAmount(e.target.value) })} placeholder="Min 200 KM" />{travelKmError(t.km) && <small className="field-error" role="alert">{travelKmError(t.km)}</small>}</div>
              <div className="fsf-field fsf-calc"><span className="fsf-label">Price (₹)</span><input className="dsf-in num-input" readOnly tabIndex={-1} aria-label={`Travel ${i + 1} price`} value={(travelRowPaise(t.km) / 100).toFixed(2)} /><small>KM × ₹1 + ₹100 food</small></div>
              <div className="fsf-field"><span className="fsf-label">Travel Details</span><input className="dsf-in dsf-grow" aria-label={`Travel ${i + 1} details`} maxLength={300} value={t.details} onChange={(e) => setTravel(t.id, { details: e.target.value })} placeholder="Route / tickets" /></div>
              <button type="button" className="btn btn-secondary fsf-travel-remove" aria-label={`Remove travel ${i + 1}`} onClick={() => removeTravel(t.id)}>Remove</button>
            </div>
          ))}
          <div className="fsf-travel-foot">
            <button type="button" className="btn btn-secondary" onClick={addTravel} disabled={f.travels.length >= 20}>+ Add Travel</button>
            <strong>Total Travel: {formatInr(travelTotalPaise({ ...f, travels: legacyTravels() }) / 100)}</strong>
          </div>
        </section>
      </div>

      <div className="fsf-body">
        <section className="fsf-card dsf-left">
          <h2>Mileage &amp; Days</h2>
          <div className="fsf-grid fsf-grid-3">
            <div className="fsf-field"><span className="fsf-label">Opening KM</span>{num("openingKm")}</div>
            <div className="fsf-field"><span className="fsf-label">Closing KM</span>{num("closingKm")}</div>
            <div className="fsf-field"><span className="fsf-label">Result (KM)</span>{ro(String(t.resultKm))}</div>
            <div className="fsf-field"><span className="fsf-label">Estimated KM</span>{num("estimatedKm")}</div>
            <div className="fsf-field"><span className="fsf-label">Estimated Fuel</span>{num("estimatedFuel")}</div>
            <div className="fsf-field"><span className="fsf-label">Est.Budget Amt</span>{num("estimatedBudget")}</div>
            <div className="fsf-field"><span className="fsf-label">IOCL card usage in Ltrs</span>{num("ioclLitres")}</div>
            <div className="fsf-field"><span className="fsf-label">IOCL card usage in KMs</span>{num("ioclKms")}</div>
            <div className="fsf-field"><span className="fsf-label">Variation in Ltrs</span>{ro(String(t.variationLitres))}<small>Expected {t.expectedLitres} l for {t.resultKm} km</small></div>
            {km && km.totalAllowedKm !== null && (
              <>
                <div className="fsf-field"><span className="fsf-label">Regular KM / Day</span>{ro(String(km.kmPerDay))}</div>
                <div className="fsf-field"><span className="fsf-label">Extra KM</span>{ro(extraKmText(km))}</div>
                <div className="fsf-field"><span className="fsf-label">Total Allowed KM</span>{ro(String(km.totalAllowedKm))}</div>
                <div className="fsf-field"><span className="fsf-label">Actual KM</span>{ro(String(km.actualKm))}</div>
              </>
            )}
            <div className="fsf-field"><span className="fsf-label">Excess KM</span>
              <input className="dsf-in num-input" inputMode="decimal" aria-label="Excess KM" value={f.excessKm} placeholder={km?.excessKm != null ? String(km.excessKm) : "0"} onChange={(e) => setF({ ...f, excessKm: sanitizeAmount(e.target.value) })} />
              <small>{km?.excessKm != null ? `Calculated ${km.excessKm} km; type to change. ` : ""}KM record only, no amount.</small>
            </div>
          </div>
          {km && km.totalAllowedKm !== null && (
            <p className={`dsf-hint${km.excessKm ? " text-danger" : ""}`}>
              Allowed {allowanceText(ctx.campaign.km)}; actual {kmText(km.actualKm)} (closing - opening).{" "}
              {km.excessKm ? `${kmText(km.excessKm)} over the allowance.` : "Within the allowance."} KM only: no amount is added or deducted for extra KM.
            </p>
          )}
          <div className="dsf-days">
            <label>On Road Days</label>{num("onRoadDays", { w: "dsf-w-xs" })}{ro(money(earn("On Road Days Salary")))}
            <label>On Road Halt</label>{num("onRoadSundays", { w: "dsf-w-xs" })}{ro(money(earn("On Road Halt Salary")))}
          </div>
          {worked && <p className="dsf-hint" data-note="driver-period">Driver changed on this vehicle. This driver worked {ctx.driverPeriod!.ranges.map((r) => `${formatDate(r.from)} – ${formatDate(r.to)}`).join(", ")}: up to {worked.onRoadDays + worked.onRoadSundays} paid days. Reduce the days for any leave.</p>}
          {!worked && days && <p className="dsf-hint">Campaign: {days.calendar} calendar days · {days.onRoadDays} weekdays · {days.calendar - days.onRoadDays} Sundays ({ctx.campaign.sundayHalt ? "not paid: Sunday halt" : "on road"}). Day amounts include Per Day Food.</p>}
        </section>
        <section className="fsf-card fsf-claims-card">
          <h2>Expense Claims</h2>
          <div className="dsf-entry">
            <Select className="dsf-in" aria-label="Expense category" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
              <option value="" />{opts.finalExpenseCategories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </Select>
            <input className="dsf-in" aria-label="Others / details" placeholder="Details" maxLength={200} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            <input className="dsf-in num-input dsf-w-xs" aria-label="Quantity" placeholder="Qty" inputMode="decimal" value={draft.quantity} onChange={(e) => setDraft({ ...draft, quantity: sanitizeAmount(e.target.value) })} />
            <input className="dsf-in num-input" aria-label="Cost" placeholder="Cost" inputMode="decimal" value={draft.cost} onChange={(e) => setDraft({ ...draft, cost: sanitizeAmount(e.target.value) })} onKeyDown={(e) => e.key === "Enter" && addExpense()} />
            <button type="button" className="dsf-btn dsf-btn-amber dsf-add" onClick={addExpense}>Add</button>
          </div>
          <div className="dsf-table">
            <table>
              <thead><tr><th>CATEGORY</th><th>OTHERS</th><th className="ds-amt">QTY/HRS/DAYS</th><th className="ds-amt">COST</th><th className="ds-amt">CLAIMS</th><th className="ds-amt">APPROVED</th><th /></tr></thead>
              <tbody>
                {f.expenses.length === 0 && <tr><td colSpan={7} className="dsf-empty">No expense claims added</td></tr>}
                {f.expenses.map((x, i) => {
                  const r = t.rows[i];
                  return (
                    <tr key={x.id} className={isHighlightedExpense({ category: x.category, label: opts.finalExpenseCategories.find((c) => c.key === x.category)?.label, description: x.description }) ? "ds-hl" : undefined}>
                      <td>{opts.finalExpenseCategories.find((c) => c.key === x.category)?.label ?? x.category}</td>
                      <td>{x.description || "-"}{x.auto && <><br /><small className="muted">Auto from IOCL Data; the same amount is in the suspense</small></>}</td>
                      <td className="ds-amt">{x.quantity}</td>
                      <td className="ds-amt">{x.cost}</td>
                      <td className="ds-amt">{money(r?.claimed ?? 0)}</td>
                      <td><input className={`dsf-in num-input dsf-w-s${x.auto ? " dsf-ro" : ""}`} readOnly={x.auto} inputMode="decimal" aria-label="Approved amount" placeholder={money(r?.claimed ?? 0)} value={x.approved}
                        onChange={(e) => setF({ ...f, expenses: f.expenses.map((y) => (y.id === x.id ? { ...y, approved: sanitizeAmount(e.target.value) } : y)) })} /></td>
                      <td>{!x.auto && <button type="button" className="dsf-x" aria-label="Remove" onClick={() => setF({ ...f, expenses: f.expenses.filter((y) => y.id !== x.id) })}>×</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="dsf-claims">
            <label>Total Claim Amount</label>{ro(money(t.claimed))}
            <label>Total Reject Amount</label>{ro(money(t.rejected))}
          </div>
        </section>
      </div>

      <div className="fsf-foot">
        <section className="fsf-card">
          <h2>Deductions</h2>
          <div className="fsf-grid fsf-grid-3">
            <div className="fsf-field"><span className="fsf-label">Previous Salary Deduction</span><input className="dsf-in num-input" inputMode="decimal" aria-label="Previous salary deduction" readOnly tabIndex={-1} value={f.deductions.previousSalary} />{!!f.driverChangeAmount && <small>Fetched automatically ({money(pv(f.driverChangeAmount))} driver change); cannot be edited</small>}</div>
            <div className="fsf-field"><span className="fsf-label">Vehicle Damage Deduction</span><input className="dsf-in num-input" inputMode="decimal" aria-label="Vehicle damage deduction" value={f.deductions.vehicleDamage} onChange={(e) => setD("vehicleDamage", sanitizeAmount(e.target.value))} /></div>
            <div className="fsf-field"><span className="fsf-label">Mileage Short Deduction</span><span className="dsf-stack">
            <input className="dsf-in num-input" inputMode="decimal" aria-label="Mileage short deduction" value={f.deductions.mileageShort} onChange={(e) => setD("mileageShort", sanitizeAmount(e.target.value))} />
            {t.mileageShortSuggested > 0 && <button type="button" className="dsf-link" onClick={() => setD("mileageShort", (t.mileageShortSuggested / 100).toFixed(2))}>Use {money(t.mileageShortSuggested)} ({t.variationLitres} l excess)</button>}
          </span></div>
            <div className="fsf-field fsf-span2"><span className="fsf-label">Reason for deduction</span><input className="dsf-in dsf-grow" aria-label="Reason for deduction" maxLength={200} value={f.otherRemark} onChange={(e) => setF({ ...f, otherRemark: e.target.value })} /></div>
            <div className="fsf-field"><span className="fsf-label">Other deduction</span><input className="dsf-in num-input" inputMode="decimal" aria-label="Other deduction" placeholder="Other deduction" value={f.deductions.other} onChange={(e) => setD("other", sanitizeAmount(e.target.value))} /></div>
            {existing && !editReason && <div className="fsf-field fsf-span-all"><span className="fsf-label">Resubmission note</span><input className="dsf-in" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What was corrected" /></div>}
          </div>
        </section>
        <section className="fsf-card fsf-summary" aria-label="Settlement summary">
          <h2>Summary</h2>
          <div className="fsf-total"><span>Salary &amp; Travel</span><b>{money(t.earningsTotal)}</b></div>
          <div className="fsf-total"><span>Approved Expenses</span><b>{money(t.approved)}</b></div>
          <div className="fsf-total fsf-gross"><span>Gross Amount</span><b>{money(t.gross)}</b></div>
          <div className="fsf-total"><span>Suspense Amount</span>{ro(money(pv(f.n.suspenseAmount)))}</div>
          {!!ctx.carried?.sources.length && (
            <>
              <div className="fsf-total"><span>Carried Suspense recovered here</span>{ro(money(t.carried))}</div>
              <ul className="dsf-hint">{ctx.carried.sources.map((s) => <li key={s.sourceId}><WorkspaceBadge type={s.workspace} /> {s.reference} · {[s.pifNumber, s.vehicleNo].filter(Boolean).join(" · ")}: {formatInr(s.amount)} waiting</li>)}</ul>
            </>
          )}
          {pv(f.closingAvailable) > 0 && (
            <>
              <div className="fsf-total"><span>Previous Closing Balance (carried forward)</span>{ro(money(t.closingDeduction))}</div>
              {t.closingDeduction < pv(f.closingAvailable) && <small className="dsf-hint">{money(pv(f.closingAvailable) - t.closingDeduction)} stays pending for the next settlement</small>}
              <ul className="dsf-hint">{(ctx.closing?.sources ?? []).map((s) => <li key={s.sourceId}><WorkspaceBadge type={s.workspace} /> {s.reference} · {[s.pifNumber, s.vehicleNo].filter(Boolean).join(" · ")}: {formatInr(s.amount)} owed</li>)}</ul>
            </>
          )}
          <div className="fsf-total"><span>Total Deduction Amount</span>{ro(money(t.totalDeduction))}</div>
          <div className="fsf-total fsf-net"><span>Net Amount</span>{ro(money(t.net), t.net < 0 ? "dsf-neg" : undefined)}</div>
        </section>
      </div>

      <div className="dsf-actions">
        <button type="button" className="dsf-btn dsf-btn-blue" onClick={() => setPanel("onroad")}>OnRoad Report</button>
        {isRsa && !existing && !blocked && !marked && ctx.historicalSource && suspense.total > 0 && (
          <button type="button" className="dsf-btn dsf-btn-amber" disabled={busy} title="Use when this project will not get a final settlement"
            onClick={() => window.confirm(`Carry ${formatInr(suspense.total)} forward to this driver's next final settlement? No final settlement can then be saved for this project vehicle.`) && carryAction(`/settlements/projects/${ctx.trackingVehicle}/carry-forward`, {}, "Marked for carry forward")}>Carry Forward</button>
        )}
        <span className="topbar-spacer" />
        <button type="button" className="dsf-btn dsf-btn-pink" disabled={busy || !!blocked || !!marked || missing > 0} onClick={submit}>{busy ? "Saving…" : "Save"}</button>
        <Link className="dsf-btn dsf-btn-plain" href={base} onClick={(e) => { if (!confirmLeave()) e.preventDefault(); }}>Close</Link>
      </div>

      {panel === "suspense" && (
        <Modal title="Suspense Amount (daily payments with Reference No. / UTR)" onClose={() => setPanel(null)} wide>
          <div className="ds-sus-summary" aria-label="Suspense summary">
            <span><small>Records</small><b>{suspense.rows.length}</b></span>
            <span><small>Suspense total</small><b>{formatInr(suspense.total)}</b></span>
            <span><small>Entered in the form</small><b>{money(pv(f.n.suspenseAmount))}</b></span>
          </div>
          <h4 className="ds-h4">Daily payments and advances</h4>
          <SuspenseTable records={suspense} />
          {!editReason && !ctx.replaced && <PreviousDataPanel who={{ trackingVehicle: ctx.trackingVehicle, driverNumber: ctx.driverNumber, oldDriverCode: ctx.oldDriverCode, driverName: ctx.driverName, trackupNumber: ctx.trackupNumber, pifNumber: ctx.pifNumber, vehicleNo: ctx.vehicleNo }}
            total={suspense.total} onSuspense={onSuspense} />}
          <div className="actions-row">
            <button type="button" className="btn btn-outline btn-sm" title="Payment Details of these records"
              onClick={() => downloadFile(editReason ? `/settlements/${existing!._id}/suspense-pdf` : `/settlements/projects/${ctx.trackingVehicle}/payments-pdf${driverQuery(ctx.replaced ? ctx.driverId : null)}`, "payment-details.pdf").catch((e: Error) => toast(e.message, "error"))}>Download PDF</button>
            <button type="button" className="btn btn-outline btn-sm" title="These records as an Excel sheet, laid out like the PDF"
              onClick={() => downloadFile(editReason ? `/settlements/${existing!._id}/suspense-records-excel` : `/settlements/projects/${ctx.trackingVehicle}/suspense-records-excel${driverQuery(ctx.replaced ? ctx.driverId : null)}`, "Suspense-Amount.xlsx").catch((e: Error) => toast(e.message, "error"))}>
              Download Suspense Excel
            </button>
          </div>
        </Modal>
      )}
      {panel === "onroad" && (
        <Modal title="OnRoad Report: daily payments" onClose={() => setPanel(null)} wide>
          {(ctx.previousPayments ?? []).filter((p) => p.source === "FINAL" || p.driverName).map((p) => (
            <p key={p.paymentNumber} className="muted"><WorkspaceBadge type={ctx.projectType} /> {p.source === "FINAL" ? "Final settlement" : "Daily payment"} {p.paymentNumber} · {p.status} · {formatInr(p.amount)}{p.driverName ? ` · ${p.driverName}` : ""}</p>
          ))}
          {(ctx.dailyPayments ?? []).length === 0 ? <p className="muted">No daily payments recorded for this driver on this vehicle.</p> : (
            <table className="table ds-mini"><thead><tr><th>Payment No</th><th>Period</th><th>Status</th><th className="ds-amt">Diesel</th><th className="ds-amt">Food</th><th className="ds-amt">Salary Adv.</th><th className="ds-amt">Total Payable</th></tr></thead>
              <tbody>{ctx.dailyPayments!.map((p) => <tr key={p.paymentNumber}><td>{p.paymentNumber}</td><td>{formatDate(p.fromDate)} – {formatDate(p.toDate)}</td><td>{p.status}</td><td className="ds-amt">{formatInr(p.diesel)}</td><td className="ds-amt">{formatInr(p.food)}</td><td className="ds-amt">{formatInr(p.salaryAdvance)}</td><td className="ds-amt">{formatInr(p.amount)}</td></tr>)}</tbody>
            </table>
          )}
        </Modal>
      )}
    </div>
  );
}