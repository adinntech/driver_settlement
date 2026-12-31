import { amountPaise } from "./rsa";
import { countDays } from "./format";
import { isYmd } from "./dates";
import type { KmAllowance } from "./kmAllowance";
import { dataEntry } from "./dataEntry";

// ---------------------------------------------------------------- API types
export type PaymentCategory = "DAILY" | "FINAL";
export type SettlementStatus = "PENDING" | "APPROVED" | "REJECTED" | "COMPLETED";

/** One saved item of a Daily payment (Diesel, Food, Salary Advance or the chosen expense option), as the server reads it. */
export interface ReasonLine { type: "Payment" | "Deduction"; reason: string; description: string | null; date: string | null; amount: number }

export interface SettlementRow {
  submittedOn?: string | null;
  reviewedOn?: string | null;
  _id: string; paymentNumber: string; category: PaymentCategory; categoryLabel: string; status: SettlementStatus; version: number; submittedRole?: "RBP" | "RSA";
  trackingVehicle: string; projectCode?: string | null; trackupNumber: string; pifNumber: string | null; jsNumber: string | null; clientName: string | null; projectType: "ROADSHOW" | "SIGNAGE";
  vehicleNo: string | null; driverNumber: string | null; oldDriverCode?: string | null; driverName: string | null; fromDate: string; toDate: string; amount: number;
  bank: { accountName: string | null; bankName: string | null; ifscCode: string | null; accountNumber: string | null } | null;
  previousData?: boolean; submittedBy: string; submittedAt: string; reviewedBy: string | null; reviewedRole: string | null; reviewedAt: string | null; rejectionReason: string | null;
  approver: "RSOM" | "RSO"; exportedAt: string | null; exportCount: number;
  reasons?: ReasonLine[] | null; // Daily only: every saved item with its own reason
  completion: null | { referenceNumber: string; referenceDate?: string | null; paymentDate: string; paymentMode: string; bankName: string | null; transactionMasked: string | null; remarks: string | null; completedBy: string; completedAt: string };
}
/** Payment modes of the RSA payment Entry popup. Older completed records may carry NEFT / RTGS / IMPS / UPI. */
export const ENTRY_MODES = [{ v: "CASH", l: "Cash" }, { v: "CHEQUE", l: "Cheque" }, { v: "DD", l: "DD" }, { v: "EPAYMENT", l: "ePayment" }] as const;
export const modeLabel = (m: string | null | undefined) => (m ? ENTRY_MODES.find((x) => x.v === m)?.l ?? m : "-");
/** Reference number as typed: letters, digits, / - _ only (spaces and other characters are dropped while typing). */
export const cleanReference = (v: string) => v.replace(/[^A-Za-z0-9/_-]/g, "").slice(0, 60);

export interface PaymentEntryForm { paymentMode: string; paymentDate: string; bankName: string; referenceNumber: string; referenceDate: string }
/** Same rules as the server's validateCompletion: mode and payment date are required, reference too in production mode; bank except for Cash. */
export function validatePaymentEntry(f: PaymentEntryForm, today: string, approvedOn = ""): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.paymentMode) e.paymentMode = "Choose the payment mode";
  if (!f.paymentDate) e.paymentDate = "Enter the payment date";
  else if (!isYmd(f.paymentDate)) e.paymentDate = "Payment date must be a valid date";
  else if (!dataEntry.enabled && f.paymentDate > today) e.paymentDate = "Payment date cannot be in the future";
  else if (!dataEntry.enabled && approvedOn && f.paymentDate < approvedOn) e.paymentDate = "Payment date cannot be before the approval date";
  if (f.paymentMode && f.paymentMode !== "CASH" && !f.bankName.trim()) e.bankName = "Enter the bank name";
  else if (/[<>]/.test(f.bankName)) e.bankName = "Bank Name contains invalid characters";
  if (!dataEntry.enabled && !f.referenceNumber.trim()) e.referenceNumber = "Enter the reference number of this payment";
  if (f.referenceDate && !isYmd(f.referenceDate)) e.referenceDate = "Reference date must be a valid date";
  else if (!dataEntry.enabled && f.referenceDate && f.referenceDate > today) e.referenceDate = "Reference date cannot be in the future";
  return e;
}

export interface HistoryEntry { action: string; version: number; fromStatus: string | null; toStatus: string | null; username: string; role: string; comment: string | null; amount: number | null; createdAt: string }
export interface SettlementVersion { version: number; action: string; username: string; role: string; reason: string | null; amount: number | null; businessOn: string | null; createdAt: string; data: Record<string, unknown> }
export interface BudgetComparison {
  proposedBudget: number | null; allottedBudget: number | null; previousDailyPayments: number; gross: number | null;
  totalCampaignCost: number | null; difference: number | null; status: "WITHIN" | "EXCEEDED" | "UNAVAILABLE";
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface SettlementDetail extends SettlementRow { data: Record<string, any>; history: HistoryEntry[]; versions?: SettlementVersion[]; budgetComparison?: BudgetComparison | null }
export interface SettlementPage { items: SettlementRow[]; total: number; page: number; limit: number; summary: Record<string, { count: number; amount: number }> }

/** Every line behind the Suspense Amount, as the server lists it. */
export interface SuspenseRecords { rows: { source: string; date: string; description: string; amount: number; workspace?: string }[]; total: number }

export interface DailyReference {
  _id: string; paymentNumber: string; date: string; projectCode?: string | null; trackupNumber: string; vehicleNo: string | null;
  driverNumber: string | null; driverName: string | null; amount: number; status: SettlementStatus; reference: string | null;
}
export const missingReferences = (rows: DailyReference[] | undefined): DailyReference[] => (rows ?? []).filter((r) => !r.reference);

export interface SettlementContext {
  trackingVehicle: string; projectCode?: string | null; trackupNumber: string; pifNumber: string; clientName: string; projectType: "ROADSHOW" | "SIGNAGE"; vehicleNo: string; driverNumber: string; oldDriverCode?: string | null; driverName: string;
  approvedBudgetAmount: number | null; budgetVersion: number | null;
  campaign: { fromDate: string | null; toDate: string | null; totalDays: number | null; location: string | null; jsNumber: string | null; reportingDate: string | null; sundayHalt?: boolean; km?: KmAllowance | null };
  advances?: { source: string; date: string; amount: number; note: string }[];
  previousPayments?: { source: string; paymentNumber: string; status: string; date: string; amount: number; mode: string; bankName: string | null; referenceNumber?: string | null; driverName?: string | null }[];
  dailyPayments?: { paymentNumber: string; status: string; fromDate: string; toDate: string; amount: number; salaryAdvance: number; diesel: number; food: number }[];
  bank: { accountName: string | null; bankName: string | null; ifscCode: string | null; accountNumber: string | null };
  existingFinal: { paymentNumber: string; status: string } | null;
  suspense?: SuspenseRecords;
  iocl?: { amount: number; litres: number; count: number }; // fuel of the uploaded IOCL statements: in the suspense, and an expense of the same amount
  historicalSource?: boolean;
  driverId?: string;
  replaced?: boolean; // the driver was replaced (Change Driver); entries are saved for them by id
  /** Set when a driver change splits the campaign: the days this driver worked on the vehicle. */
  driverPeriod?: { ranges: { from: string; to: string }[]; days: number; weekdays: number; sundays: number } | null;
  dailyReferences?: DailyReference[]; // every daily payment of this project vehicle that counts, with its UTR / reference
  closing?: { total: number; sources: { sourceId: string; reference: string; pifNumber: string; vehicleNo: string | null; amount: number; workspace?: string }[] }; // this driver's earlier closing balance (owed), deducted here
  carried?: { total: number; sources: { sourceId: string; reference: string; pifNumber: string; vehicleNo: string | null; amount: number; workspace?: string }[] };
  carryForward?: { _id: string; amount: number; markedBy: string; markedAt: string } | null;
  prefill: Record<string, number | string | null>;
}
export interface SettlementOptions {
  dailyExpenseOptions: { key: string; label: string; descriptionRequired?: boolean }[];
  finalExpenseCategories: { key: string; label: string; descriptionRequired: boolean }[];
  deductions: { key: string; label: string }[];
  paymentModes: { value: string; label: string }[];
}

// ---------------------------------------------------------------- labels
export const STATUS_LABEL: Record<SettlementStatus, string> = { PENDING: "Pending Approval", APPROVED: "Approved", REJECTED: "Rejected", COMPLETED: "Paid" };
export const CATEGORY_SHORT: Record<PaymentCategory, string> = { DAILY: "Daily", FINAL: "Final" };
export const ACTION_LABEL: Record<string, string> = { CORRECTED: "Corrected", REFERENCE_ADDED: "Reference added", SUBMITTED: "Submitted", RESUBMITTED: "Resubmitted", APPROVED: "Approved", REJECTED: "Rejected", MILEAGE_EDITED: "Mileage edited", EXPORTED: "Exported to accounts", COMPLETED: "Payment completed", EDITED: "Edited" };

export interface QueueFilters { projectType?: string; category: "" | PaymentCategory; status: string; q: string; from: string; to: string; sort: string; dir: "asc" | "desc" }
export const emptyQueueFilters = (category: "" | PaymentCategory = "", status = ""): QueueFilters => ({ category, status, q: "", from: "", to: "", sort: "submittedAt", dir: "desc" });

/** The table's filters (not its sort or page) for Export Approved, so the file and the list are narrowed the same way. */
export function exportQuery(f: QueueFilters): string {
  const p = new URLSearchParams(queueQuery(f, 1, 1));
  for (const k of ["sort", "dir", "page", "limit"]) p.delete(k);
  return p.toString();
}

export function queueQuery(f: QueueFilters, page: number, limit: number): string {
  const p = new URLSearchParams();
  if (f.category) p.set("category", f.category);
  if (f.status) p.set("status", f.status);
  if (f.projectType) p.set("projectType", f.projectType);
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  p.set("sort", f.sort);
  p.set("dir", f.dir);
  p.set("page", String(page));
  p.set("limit", String(limit));
  return p.toString();
}

/** Driver Payments is one shared module: RBP and RSA enter and correct the same records. */
export const ENTRY_ROLES = ["RBP", "RSA"] as const;
export const paymentsBase = (role: string | undefined): string => (role === "RSA" ? "/rsa/driver-payments" : "/rbp/payments");
/** On Road Vehicles tab of each entry role (delivered vehicles; daily payments start here). */
export const onRoadBase = (role: string | undefined): string => (role === "RSA" ? "/rsa/on-road-vehicles" : "/rbp/on-road-vehicles");
/** The existing Daily Vehicle Payment form for a project vehicle, opened from On Road Vehicles (returns there afterwards). */
export const dailyPaymentHref = (role: string | undefined, tv: string): string => `${paymentsBase(role)}/daily?tv=${tv}&from=on-road`;

/** Which actions a role has on an entry (the server enforces the same rules). */
export function actionsFor(role: string, p: Pick<SettlementRow, "status" | "approver" | "category">) {
  return {
    canDecide: p.status === "PENDING" && role === p.approver,
    canResubmit: p.status === "REJECTED" && (ENTRY_ROLES as readonly string[]).includes(role),
    canEdit: p.status === "PENDING" && (ENTRY_ROLES as readonly string[]).includes(role), // never once approved
    canComplete: p.status === "APPROVED" && role === "RSA",
    canPdf: p.category === "FINAL" && (p.status === "APPROVED" || p.status === "COMPLETED") && (role === "RSO" || role === "RSA"),
  };
}

// ---------------------------------------------------------------- final settlement form (mirrors backend/src/utils/settlement.ts)
export const FINAL_NUMBER_FIELDS = [
  "estimatedKmPerDay", "fixedMileage", "openingKm", "closingKm", "dieselCost", "ioclLitres", "ioclKms", "estimatedBudget", "estimatedKm", "estimatedFuel",
  "perDaySalary", "perDayFood", "travelPay", "travelKm", "travelRate", "onRoadDays", "onRoadSundays", "suspenseAmount",
] as const;
export type FinalNumberKey = (typeof FINAL_NUMBER_FIELDS)[number];
export const DEDUCTION_KEYS = ["mileageShort", "vehicleDamage", "previousSalary", "other"] as const;
export type DeductionKey = (typeof DEDUCTION_KEYS)[number];

export interface FinalExpenseRow { id: string; category: string; description: string; quantity: string; cost: string; approved: string; auto?: boolean } // auto: the IOCL fuel, added by the server and never sent
export interface TravelRow { id: string; km: string; details: string }
export interface FinalForm {
  jsNumber: string; location: string; reportingDate: string; travelDetails: string;
  travels: TravelRow[]; // several Travel entries; a legacy single travelKm / travelDetails loads as one row
  campaignFrom: string; campaignTo: string;
  driverChangeAmount: string; // owed from Change Driver: the minimum of Previous Salary Deduction ("" when nothing)
  carriedAvailable: string; // suspense carried forward from historical projects, waiting for this driver ("" when none)
  closingAvailable: string; // this driver's previous closing balance owed, taken as a separate deduction ("" when none)
  historicalSource: boolean; // its own suspense may exceed the gross; the rest is carried on
  n: Record<FinalNumberKey, string>;
  expenses: FinalExpenseRow[];
  deductions: Record<DeductionKey, string>;
  otherRemark: string;
  excessKm: string; // typed ("" = calculated from the allowance); a KM record, never an amount
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function travelRowsFrom(s: any): TravelRow[] {
  if (Array.isArray(s.travels) && s.travels.length) return s.travels.map((t: { km: unknown; details?: string | null }, i: number) => ({ id: `t${i}`, km: str(t.km), details: t.details ?? "" }));
  return s.rates?.travelKm ? [{ id: "t0", km: str(s.rates.travelKm), details: s.travelDetails ?? "" }] : []; // saved before multiple entries
}
const IOCL_ROW = { category: "FUEL", description: "IOCL CARD" };
const isIoclRow = (e: { category: string; description?: string | null }) => e.category === IOCL_ROW.category && (e.description ?? "").trim().toUpperCase() === IOCL_ROW.description;
const ioclExpense = (ctx: SettlementContext | null): FinalExpenseRow[] => (ctx?.iocl?.count ? [{ id: "iocl", ...IOCL_ROW, quantity: "1", cost: ctx.iocl.amount.toFixed(2), approved: "", auto: true }] : []);
const str = (v: unknown) => (v === null || v === undefined || v === 0 ? "" : String(v));
export function finalFormFrom(ctx: SettlementContext | null, saved?: Record<string, unknown> | null): FinalForm {
  const due = Number(ctx?.prefill.driverChangeAmount) || 0;
  const carry = { carriedAvailable: str(ctx?.carried?.total), closingAvailable: str(ctx?.closing?.total), historicalSource: !!ctx?.historicalSource || !!ctx?.driverPeriod };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = saved as any;
  const n = Object.fromEntries(FINAL_NUMBER_FIELDS.map((k) => [k, ""])) as Record<FinalNumberKey, string>;
  if (s) {
    if (ctx) n.suspenseAmount = str(ctx.prefill.suspenseAmount); // a correction takes the suspense as calculated now
    // what was added by hand stays; the driver-change part is replaced by what is owed now
    const manual = Math.round(((Number(s.deductions?.previousSalary) || 0) - (Number(s.driverChangeAmount) || 0)) * 100) / 100;
    Object.assign(n, {
      estimatedKmPerDay: str(s.estimatedKmPerDay), fixedMileage: str(s.fuel?.fixedMileage), openingKm: str(s.fuel?.openingKm), closingKm: str(s.fuel?.closingKm), dieselCost: str(s.fuel?.dieselCost),
      ioclLitres: str(s.fuel?.ioclLitres), ioclKms: str(s.fuel?.ioclKms), estimatedBudget: str(s.estimate?.estimatedBudget), estimatedKm: str(s.estimate?.estimatedKm), estimatedFuel: str(s.estimate?.estimatedFuel),
      perDaySalary: str(s.rates?.perDaySalary), perDayFood: str(s.rates?.perDayFood), travelPay: str(s.rates?.travelPay), travelKm: str(s.rates?.travelKm), travelRate: str(s.rates?.travelRate),
      onRoadDays: str(s.days?.onRoadDays), onRoadSundays: str(s.days?.onRoadSundays), suspenseAmount: str(s.suspenseTotal ?? s.suspenseAmount),
    });
    // the litres of the IOCL statements stay current until they were typed over
    if (ctx?.iocl && s.iocl && Number(s.fuel?.ioclLitres) === s.iocl.litres) n.ioclLitres = str(ctx.iocl.litres);
    return {
      jsNumber: s.jsNumber ?? "", location: s.location ?? "", reportingDate: s.reportingDate ?? "", travelDetails: s.travelDetails ?? "", travels: travelRowsFrom(s), n,
      campaignFrom: s.campaignFrom ?? ctx?.campaign.fromDate ?? "", campaignTo: s.campaignTo ?? ctx?.campaign.toDate ?? "",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expenses: [...ioclExpense(ctx), ...(s.expenses ?? []).filter((e: any) => !(ctx && s.iocl && isIoclRow(e))).map((e: any, i: number) => ({ id: `e${i}`, category: e.category, description: e.description ?? "", quantity: str(e.quantity), cost: str(e.cost), approved: String(e.approved ?? "") }))],
      deductions: { ...(Object.fromEntries(DEDUCTION_KEYS.map((k) => [k, str(s.deductions?.[k])])) as Record<DeductionKey, string>), previousSalary: str(Math.max(manual, 0) + due) }, otherRemark: s.otherDeductionRemark ?? "", excessKm: s.km?.excessKmTyped ? String(s.km.excessKm) : "",
      driverChangeAmount: str(due), ...carry,
    };
  }
  const p: Record<string, unknown> = ctx?.prefill ?? {};
  for (const k of FINAL_NUMBER_FIELDS) n[k] = str(p[k]);
  const days = ctx ? ctx.driverPeriod ? { onRoadDays: ctx.driverPeriod.weekdays, onRoadSundays: ctx.driverPeriod.sundays } : campaignDays(ctx) : null;
  if (days) Object.assign(n, { onRoadDays: str(days.onRoadDays), onRoadSundays: str(days.onRoadSundays) });
  return {
    jsNumber: String(p.jsNumber ?? ""), location: String(p.location ?? ""), reportingDate: String(p.reportingDate ?? ctx?.campaign.fromDate ?? ""), travelDetails: "", travels: [], n, expenses: ioclExpense(ctx),
    campaignFrom: ctx?.campaign.fromDate ?? "", campaignTo: ctx?.campaign.toDate ?? "",
    deductions: { mileageShort: "", vehicleDamage: "", previousSalary: str(due), other: "" }, otherRemark: "", excessKm: "", driverChangeAmount: str(due), ...carry,
  };
}

/**
 * Days of the campaign period, split with the project's own Sunday rule (RSOP "Sunday halt"):
 *   Sunday halt = YES -> Sundays are not paid;   NO -> Sundays are on-road Sundays.   Every other day is an on-road day.
 */
export function campaignDays(ctx: Pick<SettlementContext, "campaign">) {
  const { fromDate, toDate, sundayHalt } = ctx.campaign;
  if (!fromDate || !toDate) return null;
  const calendar = countDays(fromDate, toDate, false);
  if (!calendar) return null;
  const sundays = calendar - countDays(fromDate, toDate, true);
  return { calendar, onRoadDays: calendar - sundays, onRoadSundays: sundayHalt ? 0 : sundays };
}

/** Travel Pay in paise: KM x Rs 1 + Rs 100 food allowance once a KM is entered, otherwise the saved amount (mirrors validateFinalInput). */
export const TRAVEL_RATE_PAISE = 100;
export const MIN_TRAVEL_KM_PAISE = 20000; // 200 KM
export const TRAVEL_FOOD_PAISE = 10000;
/** Travel KM error: empty is fine; once entered it must be at least 200. */
export function travelKmError(km: string): string | null {
  if (!km.trim()) return null;
  const p = amountPaise(km);
  return p !== null && p < MIN_TRAVEL_KM_PAISE ? "Minimum travel distance is 200 KM." : null;
}
/** Price of one entry in paise: KM x Rs 1 + Rs 100 food (0 while no KM is entered). */
export function travelRowPaise(km: string): number {
  const k = amountPaise(km) ?? 0;
  return k ? Math.round((k * TRAVEL_RATE_PAISE) / 100) + TRAVEL_FOOD_PAISE : 0;
}
/** Legacy single-entry Travel Pay in paise: KM x Rs 1 + Rs 100 once a KM is entered, otherwise the saved amount. */
export function travelPayPaise(n: Pick<Record<FinalNumberKey, string>, "travelPay" | "travelKm">): number {
  const v = (x: string) => amountPaise(x) ?? 0;
  const km = v(n.travelKm);
  return km ? Math.round((km * TRAVEL_RATE_PAISE) / 100) + TRAVEL_FOOD_PAISE : v(n.travelPay);
}
/** Total Travel Pay in paise: the sum of the entries; with none (a legacy form) the saved single amount stands. */
export function travelTotalPaise(f: Pick<FinalForm, "travels" | "n">): number {
  return f.travels.length ? f.travels.reduce((s, t) => s + travelRowPaise(t.km), 0) : travelPayPaise(f.n);
}

/** Same rules as the server; the server's figures are the ones saved. Values are in paise / hundredths. */
export function finalTotals(f: FinalForm) {
  const v = (s: string) => amountPaise(s) ?? 0;
  const n = Object.fromEntries(FINAL_NUMBER_FIELDS.map((k) => [k, v(f.n[k])])) as Record<FinalNumberKey, number>;
  const mul = (a: number, b: number) => Math.round((a * b) / 100);
  const resultKm = (n.closingKm - n.openingKm) / 100;
  const expectedLitres = n.fixedMileage ? Math.round((resultKm / (n.fixedMileage / 100)) * 100) / 100 : 0;
  const variationLitres = Math.round((n.ioclLitres / 100 - expectedLitres) * 100) / 100;
  const mileageShortSuggested = Math.max(0, Math.round(variationLitres * n.dieselCost));
  const earnings = [
    { label: "On Road Days Salary", amount: mul(n.onRoadDays, n.perDaySalary + n.perDayFood) }, // Total Per Day Salary, food included
    { label: "On Road Halt Salary", amount: mul(n.onRoadSundays, n.perDaySalary + n.perDayFood) },
    { label: "Travel Pay", amount: travelTotalPaise(f) },
  ];
  const earningsTotal = earnings.reduce((s, e) => s + e.amount, 0);
  const rows = f.expenses.map((e) => {
    const claimed = mul(v(e.quantity), v(e.cost));
    const approved = e.approved.trim() === "" ? claimed : v(e.approved);
    return { id: e.id, claimed, approved, rejected: claimed - approved };
  });
  const claimed = rows.reduce((s, r) => s + r.claimed, 0);
  const approved = rows.reduce((s, r) => s + r.approved, 0);
  const gross = earningsTotal + approved;
  // recovery order: normal deductions, own suspense (counted here, once), then carried amounts
  const manual = DEDUCTION_KEYS.reduce((s, k) => s + v(f.deductions[k]), 0);
  const room = gross - manual;
  const suspenseTaken = n.suspenseAmount; // paid in full: Net = Gross - deductions - Suspense (negative = owed, carried as the closing balance)
  const carried = Math.max(0, Math.min(v(f.carriedAvailable), room - suspenseTaken));
  // the driver's pending closing balance is adjusted last, up to what is left (a separate deduction); the rest stays pending
  const closingDeduction = Math.max(0, Math.min(v(f.closingAvailable), room - suspenseTaken - carried));
  const totalDeduction = manual + suspenseTaken + carried + closingDeduction;
  const net = gross - totalDeduction;
  return { resultKm, expectedLitres, variationLitres, mileageShortSuggested, earnings, earningsTotal, rows, claimed, approved, rejected: claimed - approved, gross, totalDeduction, net, carried, closingDeduction };
}

export function validateFinalForm(f: FinalForm, totalDays: number | null): string[] {
  const e: string[] = [];
  const v = (s: string) => amountPaise(s);
  if (!isYmd(f.campaignFrom) || !isYmd(f.campaignTo)) e.push("Campaign Start Date and End Date are required");
  else if (f.campaignTo < f.campaignFrom) e.push("Campaign End Date cannot be before the Start Date");
  const kmErr = f.travels.length ? null : travelKmError(f.n.travelKm); // legacy single entry
  if (kmErr) e.push(kmErr);
  if (f.travels.length > 20) e.push("Too many travel entries (max 20)");
  f.travels.forEach((t, i) => {
    if (!t.km.trim()) e.push(`Travel ${i + 1}: enter the KM (minimum 200)`);
    else if (amountPaise(t.km) === null) e.push(`Travel ${i + 1} KM must contain digits only`);
    else { const m = travelKmError(t.km); if (m) e.push(`Travel ${i + 1}: ${m}`); }
  });
  for (const k of FINAL_NUMBER_FIELDS) if (v(f.n[k]) === null) e.push(`${k} must contain digits only`);
  if (v(f.excessKm) === null) e.push("Excess KM must contain digits only");
  if (!(v(f.n.fixedMileage) ?? 0)) e.push("Fixed Mileage must be greater than zero");
  if ((v(f.n.closingKm) ?? 0) < (v(f.n.openingKm) ?? 0)) e.push("Closing KM cannot be less than Opening KM");
  const days = ["onRoadDays", "onRoadSundays"] as const;
  if (days.some((k) => (v(f.n[k]) ?? 0) % 100 !== 0)) e.push("Days must be whole numbers");
  const total = days.reduce((s, k) => s + (v(f.n[k]) ?? 0), 0) / 100;
  if (!total) e.push("Enter the On Road Days or On Road Halt");
  if (totalDays && total > totalDays) e.push(`On road days and Sundays (${total}) cannot exceed the campaign's ${totalDays} days`);
  if ((v(f.deductions.previousSalary) ?? 0) < (v(f.driverChangeAmount) ?? 0)) e.push(`Previous Salary Deduction must be at least ${f.driverChangeAmount} (driver change deduction)`);
  const seen = new Set<string>();
  f.expenses.forEach((x, i) => {
    const sig = `${x.category}|${x.description.trim().toLowerCase()}`;
    if (seen.has(sig)) e.push(`Expense ${i + 1} duplicates an earlier entry`);
    seen.add(sig);
    if (!x.auto && x.category === IOCL_ROW.category && /iocl/i.test(x.description) && f.expenses.some((y) => y.auto)) e.push(`Expense ${i + 1}: IOCL card fuel is added automatically; remove this row`);
    if (!x.category) e.push(`Expense ${i + 1}: choose a category`);
    if (x.category === "OTHERS" && !x.description.trim()) e.push(`Expense ${i + 1}: description is required for Others`);
    if (!(v(x.quantity) ?? 0) || !(v(x.cost) ?? 0)) e.push(`Expense ${i + 1}: quantity and cost must be greater than zero`);
  });
  const t = finalTotals(f);
  t.rows.forEach((r, i) => r.approved > r.claimed && e.push(`Expense ${i + 1}: approved amount cannot be more than the claimed amount`));
  if ((v(f.deductions.other) ?? 0) > 0 && !f.otherRemark.trim()) e.push("Enter a remark for the other deduction");
  return e;
}

export function finalPayload(f: FinalForm, idempotencyKey: string) {
  return {
    excessKm: f.excessKm.trim() || undefined, driverChangeAmount: f.driverChangeAmount || undefined, carriedAvailable: f.carriedAvailable || undefined, closingAvailable: f.closingAvailable || undefined, campaignFrom: f.campaignFrom || undefined, campaignTo: f.campaignTo || undefined, jsNumber: f.jsNumber.trim() || undefined, location: f.location.trim() || undefined, ...(f.travels.length ? { travels: f.travels.map((t) => ({ km: t.km.trim(), details: t.details.trim() || undefined })) } : { travelDetails: f.travelDetails.trim() || undefined }), ...Object.fromEntries(FINAL_NUMBER_FIELDS.filter((k) => !f.travels.length || (k !== "travelKm" && k !== "travelPay" && k !== "travelRate")).map((k) => [k, f.n[k].trim()])),
    expenses: f.expenses.filter((x) => !x.auto).map((x) => ({ category: x.category, description: x.description.trim() || undefined, quantity: x.quantity.trim(), cost: x.cost.trim(), approved: x.approved.trim() || undefined })),
    deductions: { ...Object.fromEntries(DEDUCTION_KEYS.map((k) => [k, f.deductions[k].trim()])), otherRemark: f.otherRemark.trim() || undefined }, idempotencyKey,
  };
}

const FIELD_LABELS: Record<string, string> = {
  // daily payments
  fromDate: "From Date", toDate: "To Date", foodAmount: "Food", salaryAdvance: "Salary Advance", dieselTotal: "Fuel Cost", remark: "Reason", deductTotal: "Deductions", totalPayable: "Total Payable",
  // final settlements
  campaignFrom: "Campaign From", campaignTo: "Campaign To", totalDays: "Total Days", location: "Location", reportingDate: "Reporting Date", jsNumber: "JS No", travelDetails: "Travel Details", estimatedKmPerDay: "Estimated KM Per Day",
  "fuel.fixedMileage": "Fixed Mileage", "fuel.openingKm": "Opening KM", "fuel.closingKm": "Closing KM", "fuel.resultKm": "Result KM", "fuel.dieselCost": "Fuel Rate", "fuel.ioclLitres": "IOCL Litres", "fuel.ioclKms": "IOCL KMs", "fuel.variationLitres": "Variation in Litres",
  "estimate.estimatedBudget": "Estimated Budget", "estimate.estimatedKm": "Estimated KM", "estimate.estimatedFuel": "Estimated Fuel",
  "rates.perDaySalary": "Per Day Salary", "rates.perDayFood": "Per Day Food", "rates.travelPay": "Travel Pay", "rates.travelKm": "Travel KM", "rates.travelRate": "Travel Rate per KM",
  "days.onRoadDays": "On Road Days", "days.onRoadSundays": "On Road Halt",
  "deductions.mileageShort": "Mileage Short Deduction", "deductions.driverChangeTravel": "Driver Change Travel Deduction", "deductions.vehicleDamage": "Vehicle Damage Deduction", "deductions.previousSalary": "Previous Salary Deduction", "deductions.other": "Other Deduction", otherDeductionRemark: "Reason for Deduction",
  earningsTotal: "Earnings", claimedTotal: "Claimed Expenses", approvedTotal: "Approved Expenses", rejectedTotal: "Rejected Expenses", gross: "Gross", suspenseAmount: "Suspense Amount", suspenseExcess: "Excess Suspense Carried On", carriedTotal: "Carried Suspense", totalDeduction: "Total Deduction", netAmount: "Net Amount",
};

/** The readable fields of one saved final settlement version. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function versionFields(data: any): Map<string, string> {
  const out = new Map<string, string>();
  for (const [path, label] of Object.entries(FIELD_LABELS)) {
    const v = path.split(".").reduce((o, k) => o?.[k], data);
    if (v !== undefined && v !== null && v !== "") out.set(label, String(v));
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const e of (data?.expenses ?? []) as any[])
    if (e.optionLabel) { // a daily payment's expense
      const key = `Expense: ${e.optionLabel}${e.description ? ` (${e.description})` : ""}`;
      const text = `${e.amount}${e.deduct ? " (deduct)" : ""}`;
      out.set(key, out.has(key) ? `${out.get(key)}, ${text}` : text);
    } else out.set(`Expense: ${e.label}${e.description ? ` (${e.description})` : ""}`, `${e.quantity} × ${e.cost}, approved ${e.approved}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (data?.dieselEntries) out.set("Fuel Entries", (data.dieselEntries as any[]).map((x) => [x.amount, x.mode, x.reference].filter(Boolean).join(" · ")).join("; "));
  if (typeof data?.cashInHand === "boolean") out.set("Cash in Hand", data.cashInHand ? "Yes" : "No");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (data?.attachments?.length) out.set("Attachments", (data.attachments as any[]).map((x) => x.name).join(", "));
  return out;
}

/** What differs between two versions ("-" = not present in that version). */
export function versionChanges(before: Record<string, unknown>, after: Record<string, unknown>) {
  const a = versionFields(before), b = versionFields(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).map((field) => ({ field, before: a.get(field) ?? "-", after: b.get(field) ?? "-" }));
}

/**
 * Review highlight of Final Settlement rows: EVERY earning and expense row except Food and Fuel (Diesel / Petrol, and the IOCL
 * card lines). Decided by the row's category / key, or its name for categories added later, so new ones are highlighted by default.
 * Mirrors backend/src/utils/settlement.ts. Same rule on screen, in Excel and in the salary statement PDF.
 */
export const isHighlightedExpense = (e: { category?: string; key?: string; label?: string; description?: string | null }) =>
  !/^(FOOD|FOOD_ALLOWANCE|FUEL|DIESEL|PETROL)$/i.test(e.category ?? e.key ?? "") && !/\b(food|fuel|diesel|petrol)\b/i.test(e.label ?? "") && !/iocl/i.test(e.description ?? "");

