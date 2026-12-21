/* eslint-disable @typescript-eslint/no-explicit-any */
import { addProjectCodes } from "../middleware/projectCodes.js";
import { Driver } from "../models/Driver.js";
import { DriverAdvance } from "../models/DriverAdvance.js";
import { HistoricalSuspense } from "../models/HistoricalSuspense.js";
import { RsaPayment } from "../models/RsaPayment.js";
import { PAYMENT_MODE_LABEL, SettlementPayment } from "../models/SettlementPayment.js";
import { SuspenseCarryForward } from "../models/SuspenseCarryForward.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { VehicleAllotment } from "../models/VehicleAllotment.js";
import { AppError } from "../utils/AppError.js";
import { savedDeductionLines } from "../utils/settlement.js";
import { openClosingSources } from "./closingBalance.js";
import { referenceOf } from "./settlement.service.js";
import { openSources } from "./suspenseLedger.js";

/**
 * Every payment and settlement entry of a driver, from the first to the latest, in both workspaces. Read-only: each row is one saved
 * record and every figure is the saved one, nothing is recalculated.
 *  - Daily payments and Final Settlements in every status (rejected ones too), RSA payment entries, driver advances, carry forwards.
 *  - Submitted Previous Data is listed once: as the daily payment created from it, or as itself on older entries without one.
 *  - The date is the payment date where one is recorded, otherwise the day the entry was made.
 */
export type HistoryType = "DAILY" | "FINAL" | "RSA_ENTRY" | "ADVANCE" | "PREVIOUS_DATA" | "CARRY_FORWARD";
const TYPE_LABEL: Record<HistoryType, string> = {
  DAILY: "Daily Vehicle Payment", FINAL: "Final Driver Settlement", RSA_ENTRY: "RSA Payment Entry", ADVANCE: "Driver Advance", PREVIOUS_DATA: "Previous Data", CARRY_FORWARD: "Suspense Carry Forward",
};
export interface HistoryRow {
  _id: string; type: HistoryType; typeLabel: string; date: string; paymentNumber: string | null; status: string; workspace: string | null;
  driver: string | null; driverNumber: string | null; driverName: string | null;
  projectName: string | null; clientName: string | null; trackupNumber: string | null; pifNumber: string | null; projectCode?: string | null; vehicleNo: string | null;
  fromDate: string | null; toDate: string | null; gross: number | null; deductions: { label: string; amount: number }[]; deductionTotal: number | null; amount: number;
  /** Final Settlements only: the saved net; below zero is what the driver still owed after it. */
  closingBalance: number | null;
  paymentDate: string | null; paymentMode: string | null; reference: string | null; enteredBy: string | null; remarks: string | null;
}

const istDay = (v: unknown): string => new Date(new Date(v as string).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const paise = (v: number) => Math.round(v * 100);
const line = (label: string, amount: unknown) => ({ label, amount: Number(amount) || 0 });
const expenseDeductions = (d: any) => (d?.expenses ?? []).filter((e: any) => e.deduct).map((e: any) => line([e.optionLabel ?? "Deduction", e.description].filter(Boolean).join(": "), e.amount));
const finalDeductions = (d: any) => [
  ...savedDeductionLines(d.deductions ?? {}).map(([label, amount]) => line(label, amount)),
  line("Suspense Amount", d.suspenseAmount),
  ...(d.carriedSuspense ?? []).map((c: any) => line(`Carried suspense recovered (${c.reference})`, c.amount)),
  ...(d.previousClosing?.sources ?? []).map((c: any) => line(`Previous closing balance (${c.reference})`, c.amount)),
].filter((x) => x.amount);

/** `driverId` left out: the entries of every driver (and vehicle-only RSA entries), for the complete export. */
export async function paymentHistoryRows(driverId?: string): Promise<HistoryRow[]> {
  const by = driverId ? { driver: driverId } : {};
  const [payments, entries, advances, previous, marks]: any[][] = await Promise.all([
    SettlementPayment.find(by).lean(), RsaPayment.find(by).lean(), DriverAdvance.find(by).lean(),
    HistoricalSuspense.find({ ...by, status: "SUBMITTED" }).sort({ revision: 1 }).lean(), SuspenseCarryForward.find(by).lean(),
  ]);
  const recorded = new Set(payments.map((p) => String(p.previousDataEntry ?? "")));
  const older = [...new Map(previous.map((h) => [String(h.entryId), h])).values()].filter((h) => !recorded.has(String(h.entryId))); // the latest revision counts
  const linked = [...payments, ...entries, ...older, ...marks];
  const ids = (key: string) => [...new Set(linked.map((x) => String(x[key])))];
  const [projects, allotments]: any[][] = await Promise.all([
    TrackingProject.find({ _id: { $in: ids("project") } }).select("projectType clientName details.projectName").lean(),
    VehicleAllotment.find({ _id: { $in: ids("allotment") } }).select("projectName").lean(),
  ]);
  const projectOf = new Map(projects.map((p) => [String(p._id), p]));
  const allotmentOf = new Map(allotments.map((a) => [String(a._id), a]));

  const row = (type: HistoryType, x: any, date: string, rest: Partial<HistoryRow> & { status: string; amount: number }) => {
    const p = projectOf.get(String(x.project));
    const base: HistoryRow = {
      _id: String(x._id), type, typeLabel: TYPE_LABEL[type], date, paymentNumber: x.paymentNumber ?? null, workspace: x.projectType ?? p?.projectType ?? x.workspace ?? null,
      driver: x.driver ? String(x.driver) : null, driverNumber: x.driverNumber ?? null, driverName: x.driverName ?? null,
      projectName: allotmentOf.get(String(x.allotment))?.projectName || p?.details?.projectName || null, clientName: x.clientName ?? p?.clientName ?? null,
      trackupNumber: x.trackupNumber ?? null, pifNumber: x.pifNumber ?? null, vehicleNo: x.vehicleNo ?? null, fromDate: x.fromDate ?? null, toDate: x.toDate ?? null,
      gross: null, deductions: [], deductionTotal: null, closingBalance: null, paymentDate: null, paymentMode: null, reference: null,
      enteredBy: x.submittedBy ?? x.createdBy ?? x.markedBy ?? null, remarks: null, ...rest,
    };
    return { at: new Date(x.submittedAt ?? x.markedAt ?? x.entryDateTime ?? x.createdAt).getTime(), row: base };
  };
  const mode = (m: unknown) => (m ? PAYMENT_MODE_LABEL[String(m)] ?? String(m) : null);

  const rows = [
    ...payments.map((p) => {
      const d = p.data ?? {}, daily = p.category === "DAILY";
      return row(p.category, p, p.completion?.paymentDate || istDay(p.submittedOn ?? p.submittedAt), {
        status: p.status, amount: p.amount, gross: num(daily ? d.total : d.gross), deductions: daily ? expenseDeductions(d) : finalDeductions(d), deductionTotal: num(daily ? d.deductTotal : d.totalDeduction),
        closingBalance: daily ? null : num(d.closingBalance) ?? p.amount, paymentDate: p.completion?.paymentDate || null, paymentMode: mode(p.completion?.paymentMode), reference: referenceOf(p),
        remarks: p.status === "REJECTED" ? p.rejectionReason ?? null : p.previousDataEntry ? "Previous Data" : null,
      });
    }),
    ...entries.map((p) => row("RSA_ENTRY", p, istDay(p.entryOn ?? p.entryDateTime), {
      status: p.paymentStatus, amount: p.totalPayable, fromDate: p.campaignFromDate ?? null, toDate: p.campaignToDate ?? null, gross: (paise(p.totalPayable) + paise(p.deductTotal ?? 0)) / 100,
      deductions: expenseDeductions(p), deductionTotal: p.deductTotal ?? 0, paymentMode: p.cashInHand ? "Cash" : null,
    })),
    ...advances.map((a) => row("ADVANCE", a, istDay(a.advanceOn ?? a.submittedAt), { status: "RECORDED", amount: a.finalAdvanceAmount, remarks: `${a.workingDays} working day(s)` })),
    ...older.map((h) => row("PREVIOUS_DATA", h, h.paymentDate, {
      status: "SUBMITTED", amount: h.amount, gross: num(h.data?.total), deductions: expenseDeductions(h.data), deductionTotal: num(h.data?.deductTotal),
      paymentDate: h.paymentDate, paymentMode: mode(h.paymentMode), reference: h.referenceNumber || null, remarks: h.remarks || null,
    })),
    ...marks.map((m) => row("CARRY_FORWARD", m, istDay(m.markedAt), { status: m.status, amount: m.amount, remarks: m.cancelReason ? `Cancelled: ${m.cancelReason}` : null })),
  ].sort((a, b) => a.row.date.localeCompare(b.row.date) || a.at - b.at || a.row._id.localeCompare(b.row._id)).map((x) => x.row);
  return addProjectCodes(rows); // display only
}

/** Money recorded as paid out: completed Daily Payments and Final Settlements, and Previous Data. The other types carry no paid state. */
export const paidTotal = (rows: HistoryRow[]) =>
  rows.filter((r) => r.amount > 0 && (r.type === "PREVIOUS_DATA" || ((r.type === "DAILY" || r.type === "FINAL") && r.status === "COMPLETED"))).reduce((s, r) => s + paise(r.amount), 0) / 100;

/** What the driver still owes, from the same ledgers the next Final Settlement uses. */
export async function driverDues(driver: string) {
  const [closing, carried] = await Promise.all([openClosingSources(driver), openSources(driver)]);
  return { closingBalance: closing.total, carriedForward: carried.reduce((s, x) => s + paise(x.amount), 0) / 100 };
}

export async function driverPaymentHistory(id: string) {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new AppError("Invalid driver id", 400);
  const driver: any = await Driver.findById(id).select("driverNumber driverName").lean();
  if (!driver) throw new AppError("Driver not found", 404);
  const [items, dues] = await Promise.all([paymentHistoryRows(id), driverDues(id)]);
  return {
    driver: { _id: id, driverNumber: (driver.driverNumber ?? null) as string | null, driverName: driver.driverName as string },
    items, summary: { entries: items.length, paid: paidTotal(items), ...dues },
  };
}
