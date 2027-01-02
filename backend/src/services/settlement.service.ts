/* eslint-disable @typescript-eslint/no-explicit-any */
import { withExtension } from "../utils/campaignEnd.js";
import { adjustedFrom, allocateClosing, openClosingSources } from "./closingBalance.js";
import { asVertical } from "../utils/vertical.js";
import mongoose from "mongoose";
import { isDeepStrictEqual } from "node:util";
import type { RoleKey } from "../config/roles.js";
import { rsaOptions } from "../config/rsaOptions.js";
import { Budget } from "../models/Budget.js";
import { budgetComparisonFor } from "./settlementBudget.service.js";
import { Driver } from "../models/Driver.js";
import { DriverAdvance } from "../models/DriverAdvance.js";
import { Counter, RsaPayment } from "../models/RsaPayment.js";
import { ENTRY_PAYMENT_MODES, PAYMENT_MODE_LABEL, SettlementPayment, SettlementPaymentEvent, type PaymentCategory } from "../models/SettlementPayment.js";
import { TrackingProject } from "../models/TrackingProject.js";
import { AppError } from "../utils/AppError.js";
import { pendingDriverChange } from "./driverChangeDeduction.js";
import { assertHaltRules } from "./campaignHalt.core.js";
import { clipRanges, driverPeriod, summarise, type DriverPeriod } from "./driverPeriods.js";
import { kmAllowance } from "../utils/kmAllowance.js";
import { TrackingVehicle } from "../models/TrackingVehicle.js";
import { ioclFor, type IoclFuel } from "./iocl.service.js";
import { suspenseFor } from "./paymentDetailsPdf.service.js";
import { countedHistorical, describeHistorical } from "../models/HistoricalSuspense.js";
import { SuspenseCarryForward } from "../models/SuspenseCarryForward.js";
import { claimsOf, isHistoricalSource, openSources, settleSuspense } from "./suspenseLedger.js";
import { financialYear } from "../utils/numbers.js";
import { kmAllowanceOf } from "../utils/kmAllowance.js";
import { maskTail, seal, unseal } from "../utils/secureField.js";
import { daysBetween, dailyData, dailyReasonLines, finalData, finalPeriod, FINAL_EXPENSE_CATEGORIES, DEDUCTION_LABELS, validateDailyInput, validateFinalInput } from "../utils/settlement.js";
import { notifyRole, notifyUsername } from "./notification.service.js";
import { checkAdvanceEligibility, listEligibleProjects, projectContext, viewBudget, viewDriver, type EligibleQuery } from "./rsa.service.js";
import { approvedBudget } from "./budgetEvents.js";
import { dataEntry } from "../config/dataEntry.js";
import { parseAttachments } from "../validators/allotment.validator.js";
import { attachmentUrl, MAX_PROOF_BYTES } from "./storage.service.js";
import { businessRange } from "../utils/businessDate.js";

/**
 * Daily vehicle payments and final driver settlements.
 * Who does what (enforced here and in the routes):
 *   RBP and RSA  submit both categories, resubmit rejected ones and edit entries that are still pending approval
 *   RSOM approves / rejects DAILY only;  RSO approves / rejects FINAL only (and never edits it)
 *   RSA  sees pending + approved entries, exports approved ones and records the accounts payment reference (-> COMPLETED)
 */
export const APPROVER: Record<PaymentCategory, RoleKey> = { DAILY: "RSOM", FINAL: "RSO" };
export const CATEGORY_LABEL: Record<PaymentCategory, string> = { DAILY: "Daily Vehicle Payment", FINAL: "Final Driver Settlement" };

const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isDup = (e: unknown) => (e as { code?: number })?.code === 11000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** Printable text: no angle brackets and no control characters. */
const SAFE_TEXT = { test: (t: string) => t.length > 0 && ![...t].some((ch) => ch === "<" || ch === ">" || ch < " " || ch === "\u007f") };

// ------------------------------------------------------------------------------------------------ transactions

let txnSupport: boolean | null = null;
/** Transactions need a replica set / sharded cluster. On a standalone server (local dev) the steps run without one; every
 *  state change is still a single conditional (atomic) update, so a lost race can never approve or complete twice. */
async function supportsTxn(): Promise<boolean> {
  if (txnSupport !== null) return txnSupport;
  try {
    const h: any = await mongoose.connection.db!.admin().command({ hello: 1 });
    txnSupport = !!h.setName || h.msg === "isdbgrid";
  } catch {
    txnSupport = false;
  }
  return txnSupport;
}
export async function inTxn<T>(fn: (session: mongoose.ClientSession | undefined) => Promise<T>): Promise<T> {
  if (!(await supportsTxn())) return fn(undefined);
  const session = await mongoose.startSession();
  try {
    let out: T;
    await session.withTransaction(async () => {
      out = await fn(session);
    });
    return out!;
  } finally {
    await session.endSession();
  }
}

async function nextNumber(category: PaymentCategory, now: Date, session?: mongoose.ClientSession): Promise<string> {
  const fy = financialYear(now);
  const prefix = category === "DAILY" ? "DVP" : "DSE";
  const c: any = await Counter.findOneAndUpdate({ _id: `settlement:${prefix}:${fy}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after", session }).lean();
  return `${prefix}-${String(c.seq).padStart(6, "0")}/${fy}`;
}

async function logEvent(p: any, action: string, username: string, role: string, extra: { fromStatus?: string; comment?: string; snapshot?: unknown; businessOn?: Date } = {}, session?: mongoose.ClientSession) {
  await SettlementPaymentEvent.create([{
    payment: p._id, paymentNumber: p.paymentNumber, category: p.category, version: p.version, action, fromStatus: extra.fromStatus, toStatus: p.status,
    username, role, comment: extra.comment, amount: p.amount, snapshot: extra.snapshot, businessOn: extra.businessOn,
  }], { session });
}

// ------------------------------------------------------------------------------------------------ project context

const campaignOf = (proj: any) => {
  const d = proj?.details ?? {};
  const roadshow = proj?.projectType === "ROADSHOW";
  const fromDate: string | null = (roadshow ? d.startDate : d.fromDate) ?? null;
  const toDate: string | null = (roadshow ? d.endDate : d.toDate) ?? null;
  const locs = Array.isArray(d.reportingLocations) ? d.reportingLocations.map((l: any) => (typeof l === "string" ? l : l?.location ?? l?.name ?? "")).filter(Boolean) : [];
  return {
    fromDate, toDate,
    totalDays: (roadshow ? d.numberOfDays : d.totalDaysOfWork) ?? (fromDate && toDate && YMD.test(fromDate) && YMD.test(toDate) ? daysBetween(fromDate, toDate) : null),
    location: roadshow ? locs.join(", ") || null : d.location ?? null,
    reportingDate: d.reportingDate ?? null,
    sundayHalt: roadshow && d.sundayHalt === "YES", // the RSOP tracking rule: Sundays are halt days for this campaign
    km: kmAllowanceOf(proj?.projectType, d), // KM / day x days + the one-time Extra KM pool (RoadShow only, else null)
  };
};

/** The campaign as one driver sees it: their own dates, days and KM allowance. */
const campaignFor = (camp: ReturnType<typeof campaignOf>, period: DriverPeriod | null) => (!period || !period.from ? camp : {
  ...camp, fromDate: period.from, toDate: period.to, totalDays: period.days,
  km: camp.km ? kmAllowance(camp.km.kmPerDay, period.days, camp.km.extraKmAllowed, camp.km.extraKmAllotted) : camp.km,
});
function assertWorked(period: DriverPeriod | null, name: unknown) {
  if (period && !period.days) throw new AppError(`${name} has no working days in this campaign: they were changed before their first day`, 409);
}

/** Read-only context of an eligible project vehicle (approved current budget + allotted driver), with prefill values. */
export async function settlementContext(tvId: string, driverId?: string) {
  const ctx = await projectContext(tvId, undefined, driverId);
  const [proj, budget, driver]: any[] = await Promise.all([
    projectOfVehicle(tvId),
    Budget.findOne({ vehicle: tvId }).lean().then(approvedBudget),
    Driver.findById(ctx._raw.driver).lean(),
  ]);
  const camp = campaignOf(proj);
  const bd = budget?.data ?? {};
  const perDay = (amt: unknown, unit: unknown, days: number) => (unit === "PER_CAMPAIGN" && days ? Math.round((Number(amt) / days) * 100) / 100 : Number(amt) || 0);
  const period = await driverPeriod(tvId, ctx._raw.driver, camp);
  assertWorked(period, ctx.driver.driverName);
  const days = Number(bd.numberOfDays) || camp.totalDays || 0;
  // a driver's own days for the KM estimate, and the previous driver's Closing KM as this one's Opening KM
  const kmDays = period ? period.days : days;
  const totalKm = period ? (Number(bd.estimatedKmPerDay) || (days ? Number(bd.totalKm) / days : 0) || 0) * kmDays : Number(bd.totalKm) || (Number(bd.estimatedKmPerDay) || 0) * days;
  const handover: any = period ? await SettlementPayment.findOne({ category: "FINAL", trackingVehicle: tvId, driver: { $ne: ctx._raw.driver }, status: { $ne: "REJECTED" }, toDate: { $lt: period.from } }).sort({ toDate: -1, submittedAt: -1 }).select("data.fuel.closingKm").lean() : null;
  const driverChange = await pendingDriverChange(ctx._raw.driver);
  const [advances, dailyAdvances, existingFinal, rsaEntries, suspense, carry, history, references]: any[] = await Promise.all([
    DriverAdvance.find({ driver: ctx._raw.driver, ...businessRange("advanceOn", "submittedAt", { $gte: new Date(`${camp.fromDate ?? "1970-01-01"}T00:00:00+05:30`) }) }).select("finalAdvanceAmount workingDays advanceOn submittedAt submittedBy").sort({ submittedAt: 1 }).lean(),
    SettlementPayment.find({ trackingVehicle: tvId, driver: ctx._raw.driver, category: "DAILY", status: { $ne: "REJECTED" } }).select("paymentNumber status fromDate toDate amount submittedAt completion data.salaryAdvance data.dieselTotal data.foodAmount data.cashInHand data.dieselEntries").sort({ fromDate: 1 }).lean(),
    SettlementPayment.findOne({ category: "FINAL", trackingVehicle: tvId, driver: ctx._raw.driver }).sort({ submittedAt: -1 }).select("paymentNumber status").lean(),
    RsaPayment.find({ trackingVehicle: tvId }).select("paymentNumber entryOn entryDateTime totalPayable cashInHand dieselEntries").sort({ entryDateTime: -1 }).limit(100).lean(),
    suspenseFor(tvId, ctx._raw.driver, camp.fromDate),
    carryContext(tvId, ctx._raw.driver, undefined, period?.from ?? camp.fromDate),
    // shown only (never calculated from): every final settlement of this vehicle, and a historical record's earlier drivers
    SettlementPayment.find({ trackingVehicle: tvId, $or: [{ category: "FINAL" }, { category: "DAILY", driver: { $ne: ctx._raw.driver }, status: { $ne: "REJECTED" } }] })
      .select("paymentNumber category status fromDate amount driver driverName completion data.cashInHand").sort({ fromDate: 1 }).lean(),
    dailyReferences(tvId),
  ]);
  const own = period ? references.filter((r: any) => r.driverNumber === ctx.driver.driverNumber) : references;
  const shown = history.filter((p: any) => p.category === "FINAL" || carry.historicalSource);
  return {
    trackingVehicle: ctx.trackingVehicle, trackupNumber: ctx.trackupNumber, pifNumber: ctx.pifNumber, clientName: ctx.clientName, projectType: ctx.projectType,
    vehicleNo: ctx.vehicle.vehicleNo, driverNumber: ctx.driver.driverNumber, driverName: ctx.driver.driverName, approvedBudgetAmount: ctx.approvedBudgetAmount, budgetVersion: ctx.budgetVersion,
    driverId: ctx._raw.driver, replaced: ctx.replaced, driverPeriod: period,
    campaign: { ...campaignFor(camp, period), jsNumber: ctx.trackupNumber }, // the system-issued Job Sheet No
    bank: { accountName: driver?.accountName ?? null, bankName: driver?.bankName ?? null, ifscCode: driver?.ifscCode ?? null, accountNumber: driver?.accountNumber ?? null },
    existingFinal: existingFinal ? { paymentNumber: existingFinal.paymentNumber, status: existingFinal.status } : null,
    iocl: ioclTotals(suspense.iocl),
    suspense: { rows: suspense.rows, total: suspense.total }, // every line behind prefill.suspenseAmount
    ...carry,
    dailyReferences: own,
    // the driver advances and the on-road report (existing payment records of this driver on this vehicle)
    advances: advances.map((a: any) => ({ source: "Driver Advance", date: a.advanceOn ?? a.submittedAt, amount: a.finalAdvanceAmount ?? 0, note: `${a.workingDays} working days · ${a.submittedBy}` })),
    // previous payments of this project vehicle: daily settlements (any status but rejected) and the RSA payment entries
    previousPayments: [
      ...dailyAdvances.map((p: any) => ({
        source: "DAILY", paymentNumber: p.paymentNumber, status: p.status, date: p.completion?.paymentDate ?? p.fromDate, amount: p.amount,
        mode: (p.completion ? PAYMENT_MODE_LABEL[p.completion.paymentMode] ?? p.completion.paymentMode : null) ?? (p.data?.cashInHand ? "Cash" : ([...new Set((p.data?.dieselEntries ?? []).map((x: any) => x.mode).filter(Boolean))].join(", ") || "ePayment")),
        bankName: p.completion?.bankName ?? ((p.data?.dieselEntries ?? []).map((x: any) => x.reference).filter(Boolean).join(", ") || null),
        referenceNumber: p.completion?.referenceNumber ?? null,
      })),
      ...shown.map((p: any) => ({
        source: p.category, paymentNumber: p.paymentNumber, status: p.status, date: p.completion?.paymentDate ?? p.fromDate, amount: p.amount,
        mode: p.completion ? PAYMENT_MODE_LABEL[p.completion.paymentMode] ?? p.completion.paymentMode : p.data?.cashInHand ? "Cash" : "",
        bankName: p.completion?.bankName ?? null, referenceNumber: p.completion?.referenceNumber ?? null,
        driverName: String(p.driver) === ctx._raw.driver ? null : p.driverName,
      })),
      ...rsaEntries.map((p: any) => ({
        source: "RSA", paymentNumber: p.paymentNumber, status: "ENTERED", date: new Date(new Date(p.entryOn ?? p.entryDateTime).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10), amount: p.totalPayable,
        mode: p.cashInHand ? "Cash" : [...new Set((p.dieselEntries ?? []).map((x: any) => x.mode).filter(Boolean))].join(", ") || "ePayment",
        bankName: (p.dieselEntries ?? []).map((x: any) => x.reference).filter(Boolean).join(", ") || null,
      })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date))),
    dailyPayments: dailyAdvances.map((p: any) => ({ paymentNumber: p.paymentNumber, status: p.status, fromDate: p.fromDate, toDate: p.toDate, amount: p.amount, salaryAdvance: p.data?.salaryAdvance ?? 0, diesel: p.data?.dieselTotal ?? 0, food: p.data?.foodAmount ?? 0 })),
    prefill: {
      jsNumber: ctx.trackupNumber, location: camp.location, reportingDate: camp.reportingDate,
      estimatedKmPerDay: Number(bd.estimatedKmPerDay) || 0, fixedMileage: Number(bd.mileage) || 0,
      estimatedBudget: budget?.total ?? 0, estimatedKm: Math.round(totalKm * 100) / 100,
      estimatedFuel: Number(bd.mileage) ? Math.round((totalKm / Number(bd.mileage)) * 100) / 100 : 0,
      ...(handover?.data?.fuel?.closingKm ? { openingKm: handover.data.fuel.closingKm } : {}),
      perDaySalary: perDay(bd.salaryAmount, bd.salaryUnit, days) || Number(driver?.salary) || 0, perDayFood: perDay(bd.foodAmount, bd.foodUnit, days),
      driverChangeAmount: driverChange.amount, suspenseAmount: suspense.total, ioclLitres: suspense.iocl.litres,
    },
  };
}

const ioclTotals = (f: IoclFuel) => ({ amount: f.amount, litres: f.litres, count: f.txnIds.length });

/** What the Final Settlement form needs about carry forward: the amounts waiting for this driver, and this vehicle's own state. */
async function carryContext(tvId: string, driver: string, exceptId?: string, before?: string | null) {
  const [carriedSources, historicalSource, mark, closing]: any[] = await Promise.all([
    openSources(driver, exceptId, before),
    isHistoricalSource(tvId, driver),
    SuspenseCarryForward.findOne({ trackingVehicle: tvId, driver, status: "ACTIVE" }).lean(),
    openClosingSources(driver, exceptId, before),
  ]);
  return {
    historicalSource,
    closing,
    carried: { sources: carriedSources, total: carriedSources.reduce((s: number, x: { amount: number }) => s + Math.round(x.amount * 100), 0) / 100 },
    carryForward: mark ? { _id: String(mark._id), amount: mark.amount, markedBy: mark.markedBy, markedAt: mark.markedAt } : null,
  };
}

/** RSA marked this suspense for carry forward: no further money may be entered for it until that is cancelled. */
export async function assertNotCarried(tvId: string, driver: string) {
  if (await SuspenseCarryForward.exists({ trackingVehicle: tvId, driver, status: "ACTIVE" }))
    throw new AppError("The suspense of this driver on this vehicle is marked for carry forward; cancel that first", 409);
}

// ------------------------------------------------------------------------------------------------ payment references

/** The UTR / Payment Reference of a daily payment: the one recorded at completion, else the one added to it. */
export const referenceOf = (p: any): string | null => String(p.completion?.referenceNumber ?? "").trim() || String(p.paymentReference?.number ?? "").trim() || null;

/** Every daily payment of this project vehicle that counts (any driver; a rejected one does not), with its reference state. */
export async function dailyReferences(tvId: string) {
  const rows: any[] = await SettlementPayment.find({ trackingVehicle: tvId, category: "DAILY", status: { $ne: "REJECTED" } }).sort({ fromDate: 1, createdAt: 1 }).lean();
  return rows.map((p) => ({
    _id: String(p._id), paymentNumber: p.paymentNumber, date: p.completion?.paymentDate ?? p.fromDate, trackupNumber: p.trackupNumber as string, vehicleNo: p.vehicleNo ?? null,
    driverNumber: p.driverNumber ?? null, driverName: p.driverName ?? null, amount: p.amount, status: p.status, reference: referenceOf(p),
  }));
}

/** No Final Settlement while a daily payment of the project vehicle has neither a UTR nor a Payment Reference. */
async function assertReferencesComplete(tvId: string, driver: string) {
  // after a driver change each driver settles on their own daily payments
  const scoped = await driverPeriod(tvId, driver, campaignOf(await projectOfVehicle(tvId)));
  const mine = scoped ? new Set((await SettlementPayment.find({ trackingVehicle: tvId, driver, category: "DAILY" }).distinct("_id")).map(String)) : null;
  const missing = (await dailyReferences(tvId)).filter((p) => !p.reference && (!mine || mine.has(p._id)));
  if (!missing.length) return;
  const shown = missing.slice(0, 5).map((p) => `${p.paymentNumber} (${p.date}, ₹${p.amount})`).join(", ");
  throw new AppError(`${missing.length} daily payment(s) of this project vehicle have no UTR / Payment Reference: ${shown}${missing.length > 5 ? ", …" : ""}. Add the references before the final settlement`, 409);
}

const projectOfVehicle = async (tvId: string) => {
  const tv: any = await TrackingVehicle.findById(tvId).select("project extendedTo").lean();
  return withExtension(await TrackingProject.findById(tv?.project).lean(), tv); // its own end date and days
};

/** One writer at a time per project vehicle, taken innermost: a daily payment cannot slip in while a final settlement is checked. */
export const referenceGate = <T>(tvId: string, fn: () => Promise<T>) => withLock(`REFGATE:${tvId}`, fn);

/** RSA (who records payment references) adds the missing one. Only a blank is filled; the amount and status stay as they are. */
export async function addPaymentReference(id: string, input: unknown, user: { username: string; role: RoleKey }, now = new Date()) {
  if (user.role !== "RSA") throw new AppError("Only RSA can add a payment reference", 403);
  if (!validId(id)) throw new AppError("Invalid payment id", 400);
  const raw = (input as { reference?: unknown } | null)?.reference;
  const reference = typeof raw === "string" ? raw.trim() : "";
  if (!/^[A-Za-z0-9/_-]{1,60}$/.test(reference)) throw new AppError("Enter the UTR / Payment Reference (letters, digits, / - _, max 60)", 400);
  const p: any = await SettlementPayment.findById(id).lean();
  if (!p) throw new AppError("Payment not found", 404);
  if (p.category !== "DAILY") throw new AppError("A reference is added to daily payments only", 409);
  if (p.status === "REJECTED") throw new AppError("A rejected payment is not part of the settlement; correct and resubmit it", 409);
  if (referenceOf(p)) throw new AppError("This payment already has a reference", 409);
  await withLock(refLock("DAILY", reference), async () => {
    await assertReferenceFree("DAILY", reference, id);
    const set = p.completion ? { "completion.referenceNumber": reference } : { paymentReference: { number: reference, addedBy: user.username, addedAt: now } };
    const u: any = await SettlementPayment.findOneAndUpdate({ _id: id, status: p.status, version: p.version }, { $set: set }, { returnDocument: "after" }).lean();
    if (!u) throw new AppError("This payment was just changed by someone else; refresh and retry", 409);
    await logEvent(u, "REFERENCE_ADDED", user.username, user.role, { fromStatus: p.status, comment: `Reference ${reference}` });
  });
  return getSettlement(id);
}

// ------------------------------------------------------------------------------------------------ views

const shape = (p: any) => ({
  _id: String(p._id), paymentNumber: p.paymentNumber, category: p.category, categoryLabel: CATEGORY_LABEL[p.category as PaymentCategory], status: p.status, version: p.version,
  trackingVehicle: String(p.trackingVehicle), trackupNumber: p.trackupNumber, pifNumber: p.pifNumber ?? null, jsNumber: p.jsNumber ?? null, clientName: p.clientName ?? null, projectType: p.projectType,
  vehicleNo: p.vehicleNo ?? null, driverNumber: p.driverNumber ?? null, driverName: p.driverName ?? null, fromDate: p.fromDate, toDate: p.toDate, amount: p.amount,
  bank: p.bank ? { accountName: p.bank.accountName ?? null, bankName: p.bank.bankName ?? null, ifscCode: p.bank.ifscCode ?? null, accountNumber: unseal(p.bank.account) ?? null } : null,
  reasons: p.category === "DAILY" ? dailyReasonLines(p.data) : null, // the saved item reasons (Daily only)
  submittedBy: p.submittedBy, submittedRole: p.submittedRole ?? "RBP", submittedOn: p.submittedOn ?? null, reviewedOn: p.reviewedOn ?? null, submittedAt: p.submittedAt, reviewedBy: p.reviewedBy ?? null, reviewedRole: p.reviewedRole ?? null, reviewedAt: p.reviewedAt ?? null,
  rejectionReason: p.rejectionReason ?? null, previousData: !!p.previousDataEntry, approver: APPROVER[p.category as PaymentCategory], exportedAt: p.exportedAt ?? null, exportCount: p.exportCount ?? 0,
  completion: p.completion ? { referenceNumber: p.completion.referenceNumber, referenceDate: p.completion.referenceDate ?? null, paymentDate: p.completion.paymentDate, paymentMode: p.completion.paymentMode, bankName: p.completion.bankName ?? null, transactionMasked: p.completion.transactionMasked ?? null, remarks: p.completion.remarks ?? null, completedBy: p.completion.completedBy, completedAt: p.completion.completedAt } : null,
});
export type SettlementView = ReturnType<typeof shape>;

/** Links of the bills attached to a daily payment are rebuilt from storage + key. */
const withProofUrls = (d: any) => (d?.attachments?.length ? { ...d, attachments: d.attachments.map((x: any) => ({ ...x, url: attachmentUrl(x) })) } : d);

export async function getSettlement(id: string) {
  if (!validId(id)) throw new AppError("Invalid payment id", 400);
  const p: any = await SettlementPayment.findById(id).lean();
  if (!p) throw new AppError("Payment not found", 404);
  const events: any[] = await SettlementPaymentEvent.find({ payment: p._id }).sort({ createdAt: 1, _id: 1 }).lean();
  return {
    ...shape(p), data: withProofUrls(p.data),
    suspenseRecoveredBy: p.data?.suspenseExcess > 0 ? (await claimsOf(String(p.driver))).get(String(p._id))?.by ?? [] : [],
    budgetComparison: p.category === "FINAL" ? await budgetComparisonFor(p) : null,
    versions: versionsOf(events),
    history: events.map((e) => ({ action: e.action, version: e.version, fromStatus: e.fromStatus ?? null, toStatus: e.toStatus ?? null, username: e.username, role: e.role, comment: e.comment ?? null, amount: e.amount ?? null, businessOn: e.businessOn ?? null, createdAt: e.createdAt })),
  };
}

/** Actions that create a version of a payment; each of their events carries that version's full data. */
const VERSION_ACTIONS = ["SUBMITTED", "RESUBMITTED", "MILEAGE_EDITED", "EDITED"];
/** The saved versions of a payment, oldest first, read from the append-only history (a version's previous data is the one before it). */
const versionsOf = (events: any[]) =>
  events.filter((e) => VERSION_ACTIONS.includes(e.action) && e.snapshot)
    .map((e) => ({ version: e.version, action: e.action, username: e.username, role: e.role, reason: e.comment ?? null, amount: e.amount ?? null, businessOn: e.businessOn ?? null, createdAt: e.createdAt, data: withProofUrls(e.snapshot) }));

export interface ListQuery { scope?: string; category?: string; status?: string; q?: string; from?: string; to?: string; projectType?: string; page?: number; limit?: number; sort?: string; dir?: string; approvedOn?: string }
const SORTS: Record<string, string> = { submittedAt: "submittedAt", amount: "amount", paymentNumber: "paymentNumber", fromDate: "fromDate", status: "status", driverName: "driverName", vehicleNo: "vehicleNo" };

/** Roles whose queue and summary cards are limited to the one category they approve. */
const APPROVER_ONLY: Partial<Record<RoleKey, PaymentCategory>> = { RSOM: "DAILY" };

/** Common approval queue. Completed payments are listed separately (`status=COMPLETED`). */
export function listFilter(q: ListQuery, role: RoleKey) {
  const and: any[] = [];
  const category = role === "RSOM" ? APPROVER_ONLY.RSOM : q.category; // RSOM works on daily payments only, whatever is asked for
  if (category === "DAILY" || category === "FINAL") and.push({ category });
  // scope=all: the shared Driver Payments module (RBP and RSA see the same full list, paid entries included: they stay there with
  // "Entry Completed" and also appear in Payment Completed). RSA's accounts queue (no scope) stays pending + approved only.
  const shared = q.scope === "all" && (role === "RBP" || role === "RSA");
  const queue = shared ? ["PENDING", "APPROVED", "REJECTED", "COMPLETED"] : role === "RSA" ? ["PENDING", "APPROVED"] : ["PENDING", "APPROVED", "REJECTED"];
  if (q.status === "COMPLETED") and.push({ status: "COMPLETED" });
  // paid, but the UTR / Payment Reference is still blank (RSA adds it to daily payments; the final settlement waits for it)
  else if (q.status === "REFERENCE_PENDING" && shared)
    and.push({ category: "DAILY", status: "COMPLETED", "completion.referenceNumber": { $in: [null, ""] }, "paymentReference.number": { $in: [null, ""] } });
  else if (q.status && queue.includes(q.status)) and.push({ status: q.status });
  else and.push({ status: { $in: queue } });
  if (q.projectType === "ROADSHOW" || q.projectType === "SIGNAGE") and.push({ projectType: q.projectType });
  const t = q.q?.trim();
  if (t) {
    const rx = new RegExp(esc(t), "i");
    and.push({ $or: [{ paymentNumber: rx }, { trackupNumber: rx }, { pifNumber: rx }, { jsNumber: rx }, { clientName: rx }, { vehicleNo: rx }, { driverName: rx }, { driverNumber: rx }, { submittedBy: rx }, { "completion.referenceNumber": rx }] });
  }
  if (q.from && YMD.test(q.from)) and.push({ toDate: { $gte: q.from } }); // period overlaps [from, to]
  if (q.to && YMD.test(q.to)) and.push({ fromDate: { $lte: q.to } });
  if (q.approvedOn && YMD.test(q.approvedOn)) { // the IST day of approval (Bulk Entry)
    const start = new Date(`${q.approvedOn}T00:00:00+05:30`);
    if (!Number.isNaN(start.getTime())) and.push(businessRange("reviewedOn", "reviewedAt", { $gte: start, $lt: new Date(start.getTime() + 86_400_000) }));
  }
  return { $and: and };
}

export async function listSettlements(q: ListQuery, role: RoleKey) {
  const limit = Math.min(Math.max(q.limit ?? 10, 1), 100);
  const page = Math.max(q.page ?? 1, 1);
  const filter = listFilter(q, role);
  const sortKey = SORTS[q.sort ?? ""] ?? "submittedAt";
  const dir = q.dir === "asc" ? 1 : -1;
  const [items, total, counts]: any[] = await Promise.all([
    SettlementPayment.find(filter).sort({ [sortKey]: dir, _id: dir }).skip((page - 1) * limit).limit(limit).lean(),
    SettlementPayment.countDocuments(filter),
    SettlementPayment.aggregate([{ $match: { ...(APPROVER_ONLY[role] ? { category: APPROVER_ONLY[role] } : {}), ...(asVertical(q.projectType) ? { projectType: q.projectType } : {}) } }, { $group: { _id: { c: "$category", s: "$status" }, n: { $sum: 1 }, amount: { $sum: "$amount" } } }]),
  ]);
  const summary: Record<string, { count: number; amount: number }> = {};
  for (const c of counts) {
    const k = `${c._id.c}:${c._id.s}`;
    summary[k] = { count: c.n, amount: Math.round(c.amount * 100) / 100 };
  }
  return { items: items.map(shape), total, page, limit, summary };
}

// ------------------------------------------------------------------------------------------------ submit / resubmit

async function snapshotRefs(tvId: string, driverId?: string) {
  const ctx = await projectContext(tvId, undefined, driverId);
  const [proj, budget, driver]: any[] = await Promise.all([
    projectOfVehicle(tvId), Budget.findOne({ vehicle: tvId }).select("_id").lean(), Driver.findById(ctx._raw.driver).lean(),
  ]);
  const camp = campaignOf(proj);
  return {
    ctx, camp,
    refs: {
      project: ctx._raw.project, trackingVehicle: tvId, allotment: ctx._raw.allotment, budget: budget._id, vehicle: ctx._raw.vehicle, driver: ctx._raw.driver,
      trackupNumber: ctx.trackupNumber, pifNumber: ctx.pifNumber, clientName: ctx.clientName, projectType: ctx.projectType, vehicleNo: ctx.vehicle.vehicleNo,
      driverNumber: ctx.driver.driverNumber, driverName: ctx.driver.driverName,
      bank: { accountName: driver?.accountName, bankName: driver?.bankName, ifscCode: driver?.ifscCode, accountMasked: maskTail(driver?.accountNumber) ?? undefined, account: seal(driver?.accountNumber) },
    },
  };
}

/**
 * The COMPLETED daily payment of a submitted Previous Data entry: no approval workflow, because the money was paid before it was
 * recorded here. One payment per entry: repeating it changes nothing, a newer revision updates it (the old values stay in the
 * payment history and in the entry's revisions). Nothing about an approval or a bank account is made up. The caller holds the locks.
 */
export async function recordPreviousData(h: any, username: string, now = new Date()) {
  const completion = {
    referenceNumber: h.referenceNumber, paymentDate: h.paymentDate, paymentMode: h.paymentMode, bankName: h.bankName || undefined, remarks: h.remarks || undefined,
    completedBy: h.submittedBy ?? username, completedAt: now,
  };
  const note = `Previous Data${h.revision > 1 ? ` revision ${h.revision}: ${h.correctionReason}` : ""} · Ref ${h.referenceNumber || "not recorded"}`;
  const existing: any = await SettlementPayment.findOne({ previousDataEntry: h.entryId }).lean();
  if (existing) {
    if (existing.version >= h.revision) return existing;
    const data = { ...h.data, paymentFor: existing.projectType };
    const u: any = await SettlementPayment.findOneAndUpdate(
      { _id: existing._id, version: existing.version },
      { $set: { version: h.revision, fromDate: h.fromDate, toDate: h.toDate, amount: h.amount, data, completion } }, { returnDocument: "after" },
    ).lean();
    if (!u) throw new AppError("This payment was just changed by someone else; reload", 409);
    await logEvent(u, "CORRECTED", username, "RSA", { fromStatus: "COMPLETED", comment: note, snapshot: data });
    return u;
  }
  const { ctx, refs } = await snapshotRefs(String(h.trackingVehicle));
  const data = { ...h.data, paymentFor: ctx.projectType };
  const [doc]: any[] = await SettlementPayment.create([{
    ...refs, bank: undefined, allotment: h.allotment, vehicle: h.vehicle, driver: h.driver, vehicleNo: h.vehicleNo, driverNumber: h.driverNumber, driverName: h.driverName,
    paymentNumber: await nextNumber("DAILY", now), category: "DAILY", status: "COMPLETED", version: h.revision, jsNumber: h.trackupNumber,
    fromDate: h.fromDate, toDate: h.toDate, amount: h.amount, data, completion, submittedBy: username, submittedRole: "RSA", submittedAt: now, submittedOn: h.submittedOn ?? undefined,
    idempotencyKey: `previous:${h.entryId}`, previousDataEntry: h.entryId,
  }]);
  await logEvent(doc, "COMPLETED", username, "RSA", { comment: note, snapshot: data });
  return doc.toObject();
}

/**
 * The typed reason and the bills of a daily payment. Bulk Payment (`bulk`) needs both for everything except Food. When a saved
 * payment is corrected or edited, whatever the request leaves out is kept as saved.
 */
export function dailyProof(input: unknown, data: ReturnType<typeof dailyData>, saved?: any) {
  const b = (input && typeof input === "object" ? input : {}) as { bulk?: unknown; remark?: unknown; attachments?: unknown };
  const errors: string[] = [];
  const bulk = b.bulk === true || saved?.bulk === true;
  const attachments = b.attachments === undefined ? saved?.attachments ?? [] : parseAttachments(b.attachments, errors);
  if (b.attachments !== undefined && attachments.some((a: any) => a.size > MAX_PROOF_BYTES || !a.key.includes("/payment-proofs/"))) errors.push("Attachments must be payment bills of at most 2 MB each; upload the file again");
  const remark = b.remark === undefined ? saved?.remark ?? "" : typeof b.remark === "string" ? b.remark.trim().replace(/\s+/g, " ") : "";
  if (remark.length > 200 || (remark && !SAFE_TEXT.test(remark))) errors.push("Reason is invalid (max 200 characters)");
  if (bulk && (data.dieselEntries.length || data.salaryAdvance || data.expenses.length)) {
    if (!remark) errors.push("Reason is required for every payment except Food");
    if (!dataEntry.enabled && !attachments.length) errors.push("An attachment (image or PDF) is required for every payment except Food");
  }
  if (errors.length) throw new AppError(errors.join("; "), 400);
  return { ...(bulk ? { bulk } : {}), ...(remark ? { remark } : {}), ...(attachments.length ? { attachments } : {}) };
}

function buildDaily(input: unknown, projectType: string, camp: { fromDate: string | null; toDate: string | null }, previous?: { fromDate?: string; toDate?: string; data?: unknown }) {
  const v = validateDailyInput(input, { campaignFrom: camp.fromDate, campaignTo: camp.toDate, previous });
  if (v.errors.length || !v.data) throw new AppError(v.errors.join("; "), 400);
  if (v.data.paymentFor && v.data.paymentFor !== projectType) throw new AppError(`Payment For must be ${projectType === "ROADSHOW" ? "RoadShow" : "Signage"} for this project`, 400);
  const daily = dailyData({ ...v.data, paymentFor: (v.data.paymentFor ?? projectType) as any });
  const data = { ...daily, ...dailyProof(input, daily, previous?.data) };
  return { data, key: v.data.idempotencyKey, fromDate: v.data.fromDate, toDate: v.data.toDate, amount: data.totalPayable };
}

function buildFinal(input: unknown, project: ReturnType<typeof campaignOf>, jsNumber: string, period: DriverPeriod | null) {
  if (!project.fromDate || !project.toDate) throw new AppError("The campaign period of this project is not set", 409);
  const camp = campaignFor(project, period);
  const p = finalPeriod(input, { fromDate: camp.fromDate!, toDate: camp.toDate!, totalDays: camp.totalDays });
  if (p.errors.length) throw new AppError(p.errors.join("; "), 400);
  const { fromDate, toDate } = p.period;
  let { totalDays, days } = p.period;
  if (period) {
    if (fromDate < period.from! || toDate > period.to!) throw new AppError(`This driver worked on this vehicle from ${period.from} to ${period.to}; the settlement period must be within those dates`, 400);
    days = totalDays = summarise(clipRanges(period.ranges, fromDate, toDate), project.sundayHalt).days;
    if (!days) throw new AppError("This driver has no working days in the chosen period", 400);
  }
  // on-road days and Sundays fit inside the campaign calendar. Reporting Date is read-only: the project's, never the browser's.
  const v = validateFinalInput({ ...(input && typeof input === "object" ? input : {}), reportingDate: undefined }, { totalDays: days, allowSuspenseExcess: true });
  if (v.errors.length || !v.data) throw new AppError(v.errors.join("; "), 400);
  v.data.reportingDate = project.reportingDate ?? project.fromDate;
  v.data.jsNumber = jsNumber; // read-only like the Reporting Date
  const data: any = finalData(v.data, { fromDate, toDate, totalDays, km: camp.km }); // the KM allowance stays the project's
  if (period) data.driverPeriod = period.ranges;
  return { data, key: v.data.idempotencyKey, fromDate, toDate, amount: data.netAmount };
}

/**
 * The driver's fuel on the uploaded IOCL statements is in the suspense (applySuspense) and here an expense of the same amount, so the
 * Net does not change. The server adds the row; a typed IOCL fuel row next to it would pay the same fuel to the driver.
 */
async function buildFinalWithIocl(input: unknown, project: ReturnType<typeof campaignOf>, jsNumber: string, period: DriverPeriod | null, tvId: string, driver: string) {
  const fuel = await ioclFor(tvId, driver);
  if (!fuel.txnIds.length) return buildFinal(input, project, jsNumber, period);
  const b: any = input && typeof input === "object" ? input : {};
  const typed: any[] = Array.isArray(b.expenses) ? b.expenses : [];
  if (typed.some((e) => e?.category === "FUEL" && /iocl/i.test(String(e?.description ?? ""))))
    throw new AppError(`IOCL card fuel (${fuel.amount}) is added automatically from IOCL Data; remove the IOCL fuel expense entered by hand`, 400);
  const row = { category: "FUEL", description: IOCL_EXPENSE, quantity: "1", cost: fuel.amount.toFixed(2) };
  const built = buildFinal({ ...b, expenses: [row, ...typed] }, project, jsNumber, period);
  built.data.iocl = { txnIds: fuel.txnIds, amount: fuel.amount, litres: fuel.litres };
  return built;
}
const IOCL_EXPENSE = "IOCL CARD";

/**
 * A payment reference identifies one payment of a category: it may not be recorded on another record of that category.
 * Compared without case ("utr1" = "UTR1"). Callers hold `refLock(category, ref)` so two simultaneous saves cannot both pass.
 */
export async function assertReferenceFree(category: PaymentCategory, ref: string, exceptId?: unknown) {
  if (dataEntry.enabled) return; // DATA ENTRY MODE: references may be blank or repeated
  const rx = new RegExp(`^${esc(ref)}$`, "i");
  const clash: any = await SettlementPayment.findOne({ category, $or: [{ "completion.referenceNumber": rx }, { "paymentReference.number": rx }], ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).select("paymentNumber").setOptions({ withDeleted: true }).lean();
  if (clash) throw new AppError(`Reference number ${ref} is already recorded on ${clash.paymentNumber}`, 409);
}
export const refLock = (category: PaymentCategory, ref: string) => `ref:${category}:${ref.toUpperCase()}`;

/** Money already entered as Previous Data may not be paid again as a live daily payment of the same driver and vehicle. */
async function assertNotInPreviousData(tvId: string, driver: string, same: (h: any) => boolean) {
  const hit = (await countedHistorical(tvId, driver)).find(same);
  if (hit) throw new AppError(`Possible duplicate of a ${describeHistorical(hit)}`, 409);
}
const samePayment = (b: { amount: number; fromDate: string; toDate: string }) => (h: any) =>
  Math.round(h.amount * 100) === Math.round(b.amount * 100) && h.fromDate === b.fromDate && h.toDate === b.toDate;

export type EntryRole = "RBP" | "RSA";
export const ENTRY_ROLES: EntryRole[] = ["RBP", "RSA"];
/** Where each entry role opens the shared Driver Payments module (used in notification links). */
export const paymentsHome = (role: unknown) => (role === "RSA" ? "/rsa/driver-payments" : "/rbp/payments");

/**
 * Short-lived named lock (one document per key, unique _id). Serialises the "check for an existing / duplicate payment, then
 * create it" sequence across concurrent requests, so two simultaneous submissions (retries, two users, RBP and RSA at once) cannot
 * both pass the duplicate checks. A lock older than 30 s is treated as abandoned (crashed request) and taken over.
 */
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const locks = mongoose.connection.collection<{ _id: string; at: Date }>("settlementlocks");
  const deadline = Date.now() + 8000;
  for (;;) {
    const now = new Date();
    try {
      await locks.insertOne({ _id: key, at: now });
      break;
    } catch (e) {
      if (!isDup(e)) throw e;
      const stale = await locks.findOneAndUpdate({ _id: key, at: { $lt: new Date(now.getTime() - 30_000) } }, { $set: { at: now } });
      if (stale) break;
      if (Date.now() > deadline) throw new AppError("Another submission for this vehicle is being saved; please retry in a moment", 409);
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 60));
    }
  }
  try {
    return await fn();
  } finally {
    await locks.deleteOne({ _id: key });
  }
}

/**
 * Previous Salary Deduction carries the driver-change deductions this driver still owes. The figure the form was built on must still
 * be current, the deduction may not be below it (more can be added by hand), and the events recovered are recorded with the entry.
 */
async function applyDriverChange(data: any, input: unknown, driverId: string, exceptPaymentId?: string, savedPrevious?: number) {
  const due = await pendingDriverChange(driverId, exceptPaymentId);
  const seen = Number((input as any)?.driverChangeAmount ?? 0);
  if (Math.round(seen * 100) !== Math.round(due.amount * 100))
    throw new AppError(`The driver change deduction for this driver is now ${due.amount}; reload the form and check Previous Salary Deduction`, 409);
  // read-only: the figure is the server's (what the driver still owes). Only a settlement that already carries a different saved
  // figure (entered by hand before this was locked) keeps that figure unchanged.
  const given = Math.round(data.deductions.previousSalary * 100);
  if (given !== Math.round(due.amount * 100) && (savedPrevious === undefined || given !== Math.round(savedPrevious * 100)))
    throw new AppError(`Previous Salary Deduction is fetched automatically (${due.amount}) and cannot be changed`, 400);
  data.driverChangeAmount = due.amount;
  data.driverChangeEvents = due.events;
}

/**
 * The Suspense Amount is the server's: the eligible Daily Payments (and advances) of this driver on this project vehicle, now.
 * The figure the form was built on must equal it, so a settlement can neither leave suspense out nor be saved on stale records.
 */
async function applySuspense(built: { data: any; amount: number }, input: unknown, trackingVehicle: string, driver: string, campaignFrom: string | null, exceptId?: string, before: string | null = campaignFrom) {
  const { data } = built;
  const { total, advances, iocl } = await suspenseFor(trackingVehicle, driver, campaignFrom);
  const split = !!data.driverPeriod; // after a driver change, suspense above the salary is carried to the driver's next settlement
  if (Math.round(data.suspenseAmount * 100) !== Math.round(total * 100))
    throw new AppError(`The Suspense Amount for this driver and vehicle is now ${total}; reload the form`, 409);
  if (!isDeepStrictEqual(data.iocl?.txnIds ?? [], iocl.txnIds)) throw new AppError("The IOCL fuel of this driver and vehicle has changed; reload the form", 409);
  const [sources, historical] = await Promise.all([openSources(driver, exceptId, before), isHistoricalSource(trackingVehicle, driver)]);
  const waiting = sources.reduce((s, x) => s + Math.round(x.amount * 100), 0);
  if (Math.round(Number((input as any)?.carriedAvailable ?? 0) * 100) !== waiting)
    throw new AppError(`The carried forward suspense for this driver is now ${waiting / 100}; reload the form`, 409);
  // the driver's pending closing balance (earlier negative nets, less what was already adjusted): offered here and taken once, up to what is left
  const closing = await openClosingSources(driver, exceptId, before);
  if (Math.round(Number((input as any)?.closingAvailable ?? 0) * 100) !== Math.round(closing.total * 100))
    throw new AppError(`The pending closing balance for this driver is now ${closing.total}; reload the form`, 409);
  settleSuspense(data, { split, historical, sources, advanceIds: advances.map((a) => a.advance) });
  const adjustP = Math.min(Math.round(closing.total * 100), Math.max(Math.round(data.netAmount * 100), 0));
  if (adjustP) {
    data.previousClosing = { total: adjustP / 100, pending: closing.total, remaining: (Math.round(closing.total * 100) - adjustP) / 100, sources: allocateClosing(closing.sources, adjustP) };
    data.totalDeduction = (Math.round(data.totalDeduction * 100) + adjustP) / 100;
    data.netAmount = (Math.round(data.netAmount * 100) - adjustP) / 100;
  }
  data.closingBalance = data.netAmount;
  built.amount = data.netAmount;
  // later settlements may already have adjusted part of this one's balance: it cannot be lowered below that
  const adjusted = exceptId ? await adjustedFrom(driver, exceptId) : 0;
  if (Math.max(0, -Math.round(data.netAmount * 100)) < adjusted)
    throw new AppError(`${adjusted / 100} of this settlement's closing balance is already adjusted on a later settlement; it cannot be less than that`, 409);
  // what later settlements already recovered from this one must stay covered
  const recovered = exceptId ? (await claimsOf(driver)).get(exceptId)?.paise ?? 0 : 0;
  if (Math.round((data.suspenseExcess ?? 0) * 100) < recovered)
    throw new AppError(`${recovered / 100} of this settlement's excess suspense is already recovered on a later settlement; the excess cannot be less than that`, 409);
}

/** Finals of one driver are saved one at a time (on any project), so two cannot recover the same driver change. */
const payLock = (category: PaymentCategory, tvId: string, driver: string) => (category === "FINAL" ? `FINAL:${driver}` : `DAILY:${tvId}:${driver}`);

export async function submitSettlement(category: PaymentCategory, tvId: string, input: unknown, username: string, role: EntryRole | Date = "RBP", now = new Date(), on?: Date) {
  if (role instanceof Date) [now, role] = [role, "RBP"]; // older call shape (username, now)
  if (category !== "DAILY" && category !== "FINAL") throw new AppError("Unknown payment category", 400);
  if (!ENTRY_ROLES.includes(role)) throw new AppError("Only RBP or RSA can enter driver payments", 403);
  const entryRole = role;
  const asked = (input as { driverId?: unknown } | null)?.driverId;
  const { ctx, camp, refs } = await snapshotRefs(tvId, typeof asked === "string" && asked ? asked : undefined);
  const period = await driverPeriod(tvId, refs.driver, camp);
  assertWorked(period, refs.driverName);
  const built = category === "DAILY" ? buildDaily(input, ctx.projectType, campaignFor(camp, period)) : await buildFinalWithIocl(input, camp, ctx.trackupNumber, period, tvId, refs.driver);
  await assertHaltRules(tvId, category, built.fromDate, built.toDate);
  const same: any = await SettlementPayment.findOne({ idempotencyKey: built.key }).lean();
  if (same) {
    if (String(same.trackingVehicle) !== tvId || same.category !== category) throw new AppError("This submission key was already used", 409);
    return { payment: await getSettlement(String(same._id)), replay: true };
  }
  // a changed driver goes to their final settlement (past records typed in as historical still take their old daily payments)
  if (category === "DAILY" && ctx.replaced && ctx.allotmentStatus !== "HISTORICAL")
    throw new AppError(`${refs.driverName} was changed on this project vehicle; no more daily payments can be entered for them. Enter their final settlement`, 409);
  const finalLock = category === "FINAL" ? `${refs.allotment}:${refs.driver}` : undefined;
  let saved: any;
  try {
    saved = await withLock(payLock(category, tvId, refs.driver), () => referenceGate(tvId, async () => {
    const again: any = await SettlementPayment.findOne({ idempotencyKey: built.key }).lean(); // a retry that waited for the lock
    if (again) return { replayOf: again };
    await assertNotCarried(tvId, refs.driver);
    if (category === "DAILY") {
      // several daily payments may cover the same day; a repeated submission is stopped by its idempotency key
      await assertNotInPreviousData(tvId, refs.driver, samePayment(built));
    } else {
      // any status counts, whatever allotment it was raised on: a rejected one is corrected and resubmitted, not entered again
      const dup: any = await SettlementPayment.findOne({ category: "FINAL", trackingVehicle: tvId, driver: refs.driver }).select("paymentNumber status").lean();
      if (dup) throw new AppError(`A final settlement (${dup.paymentNumber}, ${dup.status.toLowerCase()}) already exists for this driver on this vehicle${dup.status === "REJECTED" ? "; correct and resubmit it" : ""}`, 409);
      await applyDriverChange(built.data, input, refs.driver);
      await assertReferencesComplete(tvId, refs.driver);
      await applySuspense(built, input, tvId, refs.driver, camp.fromDate, undefined, period?.from ?? camp.fromDate);
    }
    return inTxn(async (session) => {
      const [doc]: any[] = await SettlementPayment.create([{
        ...refs, paymentNumber: await nextNumber(category, now, session), category, status: "PENDING", version: 1,
        jsNumber: ctx.trackupNumber,
        fromDate: built.fromDate, toDate: built.toDate, amount: built.amount, data: built.data, submittedBy: username, submittedRole: entryRole, submittedAt: now, submittedOn: on, idempotencyKey: built.key, finalLock,
      }], { session });
      await logEvent(doc, "SUBMITTED", username, entryRole, { snapshot: built.data, businessOn: on }, session);
      return doc.toObject();
    });
    }));
    if (saved.replayOf) return { payment: await getSettlement(String(saved.replayOf._id)), replay: true };
  } catch (e) {
    if (!isDup(e)) throw e;
    const won: any = await SettlementPayment.findOne({ idempotencyKey: built.key }).lean();
    if (won) return { payment: await getSettlement(String(won._id)), replay: true };
    throw new AppError("A final settlement already exists for this driver on this vehicle", 409);
  }
  await notifyRole(APPROVER[category], {
    type: "PAYMENT_SUBMITTED", title: `${CATEGORY_LABEL[category]} submitted`, message: `${saved.paymentNumber} · ${saved.vehicleNo} · ${saved.driverName} · ₹${saved.amount}`,
    link: APPROVER[category] === "RSO" ? "/rso" : "/rsom/payments", meta: { payment: String(saved._id) }, dedupeKey: `pay:${saved._id}:v1:submitted`,
  });
  return { payment: await getSettlement(String(saved._id)), replay: false };
}

/** RBP corrects a rejected entry: a new version is created (the old one stays in the history) and it goes back for approval. */
export async function resubmitSettlement(id: string, input: unknown, username: string, comment: unknown, role: EntryRole | Date = "RBP", now = new Date(), on?: Date) {
  if (role instanceof Date) [now, role] = [role, "RBP"];
  if (!ENTRY_ROLES.includes(role)) throw new AppError("Only RBP or RSA can correct driver payments", 403);
  const entryRole = role;
  if (!validId(id)) throw new AppError("Invalid payment id", 400);
  const p: any = await SettlementPayment.findById(id).lean();
  if (!p) throw new AppError("Payment not found", 404);
  if (p.status !== "REJECTED") throw new AppError("Only a rejected payment can be corrected and resubmitted", 409);
  const note = typeof comment === "string" ? comment.trim() : "";
  if (note.length > 500 || (note && !SAFE_TEXT.test(note))) throw new AppError("Resubmission comment is invalid (max 500 characters)", 400);
  const { ctx, camp } = await snapshotRefs(String(p.trackingVehicle), String(p.driver));
  const period = await driverPeriod(String(p.trackingVehicle), String(p.driver), camp);
  assertWorked(period, p.driverName);
  if (String(ctx._raw.driver) !== String(p.driver) || String(ctx._raw.allotment) !== String(p.allotment))
    throw new AppError("The driver or allotment of this project vehicle has changed since this entry; create a new entry instead", 409);
  const body = { ...(input && typeof input === "object" ? input : {}), idempotencyKey: `resubmit-${id}-${p.version + 1}` };
  const built = p.category === "DAILY" ? buildDaily(body, p.projectType, campaignFor(camp, period), p) : await buildFinalWithIocl(body, camp, p.trackupNumber, period, String(p.trackingVehicle), String(p.driver));
  await assertHaltRules(String(p.trackingVehicle), p.category, built.fromDate, built.toDate);
  let upd: any;
  try {
    upd = await withLock(payLock(p.category, String(p.trackingVehicle), String(p.driver)), () => referenceGate(String(p.trackingVehicle), async () => {
    await assertNotCarried(String(p.trackingVehicle), String(p.driver));
    if (p.category === "DAILY") await assertNotInPreviousData(String(p.trackingVehicle), String(p.driver), samePayment(built));
    else {
      await assertReferencesComplete(String(p.trackingVehicle), String(p.driver));
      await applyDriverChange(built.data, input, String(p.driver), id, p.data?.deductions?.previousSalary);
      await applySuspense(built, input, String(p.trackingVehicle), String(p.driver), camp.fromDate, id, period?.from ?? camp.fromDate);
    }
    return inTxn(async (session) => {
      const u: any = await SettlementPayment.findOneAndUpdate(
        { _id: id, status: "REJECTED", version: p.version },
        {
          $set: { status: "PENDING", version: p.version + 1, data: built.data, amount: built.amount, fromDate: built.fromDate, toDate: built.toDate, submittedBy: username, submittedRole: entryRole, submittedAt: now, submittedOn: on, ...(p.category === "FINAL" ? { finalLock: `${p.allotment}:${p.driver}` } : {}) },
          $unset: { reviewedOn: 1, reviewedBy: 1, reviewedRole: 1, reviewedAt: 1, rejectionReason: 1 },
        },
        { returnDocument: "after", session },
      ).lean();
      if (!u) throw new AppError("This payment was just changed by someone else; refresh and retry", 409);
      await logEvent(u, "RESUBMITTED", username, entryRole, { fromStatus: "REJECTED", comment: note || undefined, snapshot: built.data, businessOn: on }, session);
      return u;
    });
    }));
  } catch (e) {
    if (isDup(e)) throw new AppError("Another final settlement for this driver on this vehicle was submitted meanwhile", 409);
    throw e;
  }
  await notifyRole(APPROVER[p.category as PaymentCategory], {
    type: "PAYMENT_SUBMITTED", title: `${CATEGORY_LABEL[p.category as PaymentCategory]} resubmitted`, message: `${upd.paymentNumber} (v${upd.version}) · ₹${upd.amount}`,
    link: p.category === "FINAL" ? "/rso" : "/rsom/payments", meta: { payment: id }, dedupeKey: `pay:${id}:v${upd.version}:submitted`,
  });
  return getSettlement(id);
}

// ------------------------------------------------------------------------------------------------ approve / reject

export async function reviewSettlement(id: string, decision: "APPROVE" | "REJECT", user: { username: string; role: RoleKey }, input: { reason?: unknown; comment?: unknown; version?: unknown }, now = new Date(), on?: Date) {
  if (!validId(id)) throw new AppError("Invalid payment id", 400);
  const p: any = await SettlementPayment.findById(id).lean();
  if (!p) throw new AppError("Payment not found", 404);
  if (APPROVER[p.category as PaymentCategory] !== user.role)
    throw new AppError(`${CATEGORY_LABEL[p.category as PaymentCategory]} entries are approved by ${APPROVER[p.category as PaymentCategory]} only`, 403);
  if (p.status !== "PENDING") throw new AppError(`This payment is already ${p.status.toLowerCase()}`, 409);
  if (input.version !== undefined && Number(input.version) !== p.version) throw new AppError("A newer version of this payment was submitted; refresh before deciding", 409);
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const reason = text(input.reason);
  const comment = text(input.comment);
  if (decision === "REJECT" && reason.length < 3) throw new AppError("A rejection reason is required", 400);
  for (const t of [reason, comment]) if (t.length > 500 || (t && !SAFE_TEXT.test(t))) throw new AppError("Comment is invalid (max 500 characters)", 400);
  const status = decision === "APPROVE" ? "APPROVED" : "REJECTED";
  const upd: any = await inTxn(async (session) => {
    const u: any = await SettlementPayment.findOneAndUpdate(
      { _id: id, status: "PENDING", version: p.version },
      {
        $set: { status, reviewedBy: user.username, reviewedRole: user.role, reviewedAt: now, reviewedOn: on, ...(decision === "REJECT" ? { rejectionReason: reason } : {}) },
        ...(decision === "REJECT" ? { $unset: { finalLock: 1 } } : {}), // a rejected final no longer blocks a corrected or new one
      },
      { returnDocument: "after", session },
    ).lean();
    if (!u) throw new AppError("This payment was just decided by someone else; refresh to see its status", 409);
    await logEvent(u, status, user.username, user.role, { fromStatus: "PENDING", comment: (decision === "REJECT" ? reason : comment) || undefined, businessOn: on }, session);
    return u;
  });
  await notifyUsername(p.submittedBy, {
    type: decision === "APPROVE" ? "PAYMENT_APPROVED" : "PAYMENT_REJECTED", title: `${upd.paymentNumber} ${status.toLowerCase()}`,
    message: decision === "APPROVE" ? `Approved by ${user.username} (${user.role})` : `Rejected by ${user.username}: ${reason}`,
    link: paymentsHome(p.submittedRole), meta: { payment: id }, dedupeKey: `pay:${id}:v${upd.version}:${status}`,
  });
  if (decision === "APPROVE" && upd.category === "FINAL") await ensureDseNumber(id); // DSE No. is fixed at the moment RSO accounts it
  if (decision === "APPROVE")
    await notifyRole("RSA", { type: "PAYMENT_APPROVED", title: `${CATEGORY_LABEL[upd.category as PaymentCategory]} approved`, message: `${upd.paymentNumber} · ₹${upd.amount} is ready for payment`, link: "/rsa/driver-payments", meta: { payment: id }, dedupeKey: `pay:${id}:v${upd.version}:rsa` });
  return getSettlement(id);
}

/** DSE No.: a unique sequential number from the database counter, assigned once (at RSO approval, or here for older approvals). */
export async function ensureDseNumber(id: string): Promise<number> {
  const cur: any = await SettlementPayment.findById(id).select("dseNumber").lean();
  if (cur?.dseNumber) return cur.dseNumber;
  const c: any = await Counter.findOneAndUpdate({ _id: "settlement:dseNumber" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" }).lean();
  const set: any = await SettlementPayment.findOneAndUpdate({ _id: id, dseNumber: { $exists: false } }, { $set: { dseNumber: c.seq } }, { returnDocument: "after" }).lean();
  if (set) return set.dseNumber;
  return ((await SettlementPayment.findById(id).select("dseNumber").lean()) as any).dseNumber; // a parallel request assigned it first
}

// ------------------------------------------------------------------------------------------------ RBP / RSA: edit a pending payment

/** The pending payment RBP or RSA may edit. An approved (or later) one can never be edited; a rejected one is corrected and resubmitted. */
async function editablePayment(id: string, role: RoleKey): Promise<any> {
  if (!ENTRY_ROLES.includes(role as EntryRole)) throw new AppError("Only RBP or RSA can edit a payment", 403);
  if (!validId(id)) throw new AppError("Invalid payment id", 400);
  const p: any = await SettlementPayment.findById(id).lean();
  if (!p) throw new AppError("Payment not found", 404);
  if (p.status !== "PENDING") throw new AppError(`This ${p.category === "FINAL" ? "settlement" : "payment"} is already ${p.status.toLowerCase()}; it cannot be edited`, 409);
  return p;
}

/** What the edit form needs, built around the payment's own driver and vehicle (the vehicle may have moved on since). */
export async function editContext(id: string, user: { role: RoleKey }) {
  const p = await editablePayment(id, user.role);
  const tvId = String(p.trackingVehicle);
  const driver = String(p.driver);
  const camp = campaignOf(await projectOfVehicle(tvId));
  const period = await driverPeriod(tvId, driver, camp);
  const [suspense, driverChange, daily, carry]: any[] = await Promise.all([
    suspenseFor(tvId, driver, camp.fromDate),
    pendingDriverChange(driver, id),
    SettlementPayment.find({ trackingVehicle: tvId, driver, category: "DAILY", status: { $ne: "REJECTED" } }).select("paymentNumber status fromDate toDate amount data.salaryAdvance data.dieselTotal data.foodAmount").sort({ fromDate: 1 }).lean(),
    carryContext(tvId, driver, id, period?.from ?? camp.fromDate),
  ]);
  return {
    payment: await getSettlement(id),
    context: {
      trackingVehicle: tvId, trackupNumber: p.trackupNumber, pifNumber: p.pifNumber ?? null, clientName: p.clientName ?? null, projectType: p.projectType,
      vehicleNo: p.vehicleNo ?? null, driverNumber: p.driverNumber ?? null, driverName: p.driverName ?? null,
      driverId: driver, driverPeriod: period,
      campaign: { ...campaignFor(camp, period), jsNumber: p.trackupNumber },
      bank: shape(p).bank ?? { accountName: null, bankName: null, ifscCode: null, accountNumber: null },
      existingFinal: null,
      iocl: ioclTotals(suspense.iocl),
      suspense: { rows: suspense.rows, total: suspense.total },
      ...carry,
      ...(p.category === "DAILY" ? { dailyReferences: await dailyReferences(tvId) } : {}),
      dailyPayments: daily.map((x: any) => ({ paymentNumber: x.paymentNumber, status: x.status, fromDate: x.fromDate, toDate: x.toDate, amount: x.amount, salaryAdvance: x.data?.salaryAdvance ?? 0, diesel: x.data?.dieselTotal ?? 0, food: x.data?.foodAmount ?? 0 })),
      prefill: { suspenseAmount: suspense.total, driverChangeAmount: driverChange.amount },
    },
  };
}

/**
 * RBP or RSA edits a payment that is still pending approval. Everything is validated and recalculated as on submission; the status, submitter and
 * approval workflow stay as they are. Each edit is a new version in the history, with the reason; earlier versions are never touched.
 * The write is conditional on "still pending, still the version that was edited", so neither another edit nor a decision is overwritten.
 */
export async function editSettlement(id: string, input: unknown, user: { username: string; role: RoleKey }, on?: Date) {
  const p = await editablePayment(id, user.role);
  const b = (input && typeof input === "object" ? input : {}) as { reason?: unknown; version?: unknown };
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (reason.length < 3) throw new AppError("An edit reason is required", 400);
  if (reason.length > 500 || !SAFE_TEXT.test(reason)) throw new AppError("Edit reason is invalid (max 500 characters)", 400);
  const daily = p.category === "DAILY";
  const tvId = String(p.trackingVehicle);
  const driver = String(p.driver);
  const stale = `This ${daily ? "payment" : "settlement"} was changed; refresh before editing`;
  if (Number(b.version) !== p.version) throw new AppError(stale, 409);
  const camp = campaignOf(await projectOfVehicle(tvId));
  const period = await driverPeriod(tvId, driver, camp);
  const body = { ...b, idempotencyKey: `edit-${id}-${p.version + 1}` };
  const built: { data: any; amount: number; fromDate: string; toDate: string } = daily ? buildDaily(body, p.projectType, campaignFor(camp, period), p) : await buildFinalWithIocl(body, camp, p.trackupNumber, period, tvId, driver);
  if (daily) await assertHaltRules(tvId, "DAILY", built.fromDate, built.toDate);
  // a daily payment also waits for a final settlement being checked, exactly as on submission
  const locked = (fn: () => Promise<void>) => withLock(payLock(p.category, tvId, driver), () => (daily ? referenceGate(tvId, fn) : fn()));
  await locked(async () => {
    if (daily) {
      await assertNotCarried(tvId, driver);
      await assertNotInPreviousData(tvId, driver, samePayment(built));
    } else {
      await applyDriverChange(built.data, input, driver, id, p.data?.deductions?.previousSalary);
      await applySuspense(built, input, tvId, driver, camp.fromDate, id, period?.from ?? camp.fromDate);
    }
    const same = (d: any) => JSON.parse(JSON.stringify({ ...d, advanceIds: undefined }));
    if (isDeepStrictEqual(same(built.data), same(p.data))) throw new AppError("No changes to save", 400);
    await inTxn(async (session) => {
      const u: any = await SettlementPayment.findOneAndUpdate(
        { _id: id, status: "PENDING", version: p.version },
        { $set: { data: built.data, amount: built.amount, fromDate: built.fromDate, toDate: built.toDate, version: p.version + 1 } },
        { returnDocument: "after", session },
      ).lean();
      if (!u) throw new AppError(stale, 409);
      try {
        await logEvent(u, "EDITED", user.username, user.role, { fromStatus: "PENDING", comment: reason, snapshot: built.data, businessOn: on }, session);
      } catch (e) {
        // no edit without its history: put the previous figures back (without a transaction nothing else would)
        if (!session) await SettlementPayment.updateOne({ _id: id, status: "PENDING", version: u.version }, { $set: { data: p.data, amount: p.amount, fromDate: p.fromDate, toDate: p.toDate, version: p.version } });
        throw e;
      }
    });
  });
  return getSettlement(id);
}

// ------------------------------------------------------------------------------------------------ RSA: export + completion

/**
 * The rows of an RSA payment export: the same filters as the Driver Payments table (listFilter), every page. Each exported
 * approved row is recorded (it has gone to accounts); rows in any other status are only read.
 */
export async function paymentsForExport(q: Pick<ListQuery, "category" | "status" | "q" | "from" | "to" | "projectType">, username: string) {
  const rows: any[] = await SettlementPayment.find(listFilter({ ...q, scope: "all" }, "RSA")).sort({ category: 1, reviewedAt: 1 }).lean();
  const now = new Date();
  for (const r of rows.filter((x) => x.status === "APPROVED")) {
    await SettlementPayment.updateOne({ _id: r._id, status: "APPROVED" }, { $set: { exportedAt: now }, $inc: { exportCount: 1 } });
    await logEvent(r, "EXPORTED", username, "RSA");
  }
  return rows;
}

/** Export Approved: every approved (not yet completed) daily and final payment, whatever the table is filtered to. */
export const approvedForExport = (username: string) => paymentsForExport({ status: "APPROVED" }, username);

export interface CompletionInput { referenceNumber?: unknown; referenceDate?: unknown; paymentDate?: unknown; paymentMode?: unknown; bankName?: unknown; transactionDetails?: unknown; remarks?: unknown }

/**
 * The payment Entry popup (RSA, on an approved payment): Payment Mode (Cash / Cheque / DD / ePayment), Payment Date, Bank Name (the paying bank, stored as bankName),
 * Reference Number (mandatory, never blank) and Reference Date. Bank is required except for Cash. Transaction details and remarks
 * remain optional extras. The approved amount and category are never taken from the input.
 */
export function validateCompletion(b: CompletionInput, approvedAt: Date | null, now = new Date()) {
  const errors: string[] = [];
  const text = (v: unknown, label: string, max: number, required: boolean) => {
    const t = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
    if (!t) return (required && errors.push(`${label} is required`), "");
    if (t.length > max) errors.push(`${label} is too long (max ${max})`);
    else if (!SAFE_TEXT.test(t)) errors.push(`${label} contains invalid characters`);
    return t;
  };
  const referenceNumber = text(b.referenceNumber, "Payment reference number", 60, !dataEntry.enabled);
  if (referenceNumber && !/^[A-Za-z0-9/_-]+$/.test(referenceNumber)) errors.push("Payment reference number may contain letters, digits, / - _ only");
  const paymentDate = typeof b.paymentDate === "string" ? b.paymentDate.trim() : "";
  if (!YMD.test(paymentDate) || Number.isNaN(Date.parse(paymentDate))) errors.push("Payment date must be a valid date");
  else {
    const todayIst = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
    if (!dataEntry.enabled && paymentDate > todayIst) errors.push("Payment date cannot be in the future");
    if (!dataEntry.enabled && approvedAt && paymentDate < new Date(approvedAt.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)) errors.push("Payment date cannot be before the approval date");
  }
  const paymentMode = typeof b.paymentMode === "string" && (ENTRY_PAYMENT_MODES as readonly string[]).includes(b.paymentMode)
    ? b.paymentMode
    : (errors.push(`Payment mode is required (${ENTRY_PAYMENT_MODES.map((m) => PAYMENT_MODE_LABEL[m]).join(", ")})`), "");
  const bankName = text(b.bankName, "Bank Name", 120, paymentMode !== "CASH");
  const transactionDetails = text(b.transactionDetails, "Transaction details", 300, false);
  const remarks = text(b.remarks, "Remarks", 500, false);
  let referenceDate = "";
  if (typeof b.referenceDate === "string" && b.referenceDate.trim()) {
    referenceDate = b.referenceDate.trim();
    if (!YMD.test(referenceDate) || Number.isNaN(Date.parse(referenceDate))) errors.push("Reference date must be a valid date");
    else if (!dataEntry.enabled && referenceDate > new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)) errors.push("Reference date cannot be in the future");
  }
  return { errors, data: { referenceNumber, referenceDate, paymentDate, paymentMode, bankName, transactionDetails, remarks } };
}

/** RSA records the accounts team's payment reference: APPROVED -> COMPLETED. The entry is kept; it moves to the completed table. */
export async function completeSettlement(id: string, input: CompletionInput, username: string, now = new Date()) {
  if (!validId(id)) throw new AppError("Invalid payment id", 400);
  const p: any = await SettlementPayment.findById(id).lean();
  if (!p) throw new AppError("Payment not found", 404);
  if (p.status === "COMPLETED") throw new AppError("This payment is already marked completed", 409);
  if (p.status !== "APPROVED") throw new AppError("Only an approved payment can be marked completed", 409);
  const v = validateCompletion(input ?? {}, p.reviewedAt ?? null, now);
  if (v.errors.length) throw new AppError(v.errors.join("; "), 400);
  // The reference is the one accounts returned: it may be recorded on one payment of a category only (its own entry's reference
  // is fine). Checked under a lock on the reference, so two RSA users cannot record the same one at the same moment.
  await withLock(refLock(p.category, v.data.referenceNumber), async () => {
  await assertReferenceFree(p.category, v.data.referenceNumber, p._id);
  if (p.category === "DAILY") await assertNotInPreviousData(String(p.trackingVehicle), String(p.driver), (h) => !dataEntry.enabled && h.referenceNumber.toUpperCase() === v.data!.referenceNumber.toUpperCase());
  await inTxn(async (session) => {
    const u: any = await SettlementPayment.findOneAndUpdate(
      { _id: id, status: "APPROVED" },
      { $set: { status: "COMPLETED", completion: {
        referenceNumber: v.data.referenceNumber, referenceDate: v.data.referenceDate || undefined, paymentDate: v.data.paymentDate, paymentMode: v.data.paymentMode, bankName: v.data.bankName || undefined,
        ...(v.data.transactionDetails ? { transactionDetails: seal(v.data.transactionDetails), transactionMasked: maskTail(v.data.transactionDetails) ?? undefined } : {}), remarks: v.data.remarks || undefined, completedBy: username, completedAt: now,
      } } },
      { returnDocument: "after", session },
    ).lean();
    if (!u) throw new AppError("This payment was just changed by someone else; refresh to see its status", 409);
    await logEvent(u, "COMPLETED", username, "RSA", { fromStatus: "APPROVED", comment: `Ref ${v.data.referenceNumber || "not recorded"} · ${PAYMENT_MODE_LABEL[v.data.paymentMode] ?? v.data.paymentMode} · ${v.data.paymentDate}` }, session);
  });
  });
  await notifyUsername(p.submittedBy, { type: "PAYMENT_COMPLETED", title: `${p.paymentNumber} paid`, message: v.data.referenceNumber ? `Payment reference ${v.data.referenceNumber} on ${v.data.paymentDate}` : `Paid on ${v.data.paymentDate}`, link: paymentsHome(p.submittedRole), meta: { payment: id }, workspace: p.projectType, dedupeKey: `pay:${id}:completed` });
  return getSettlement(id);
}

const BULK_MAX = 100;

/**
 * Bulk Entry (RSA): the single completion above, once per payment, so a refused one never stops the others. Every item brings its
 * own mode, date, bank and reference, and the usual one-reference-per-payment rule applies. Nothing is shared between items.
 */
export async function completeBulk(input: any, username: string, now = new Date()) {
  const b = input && typeof input === "object" ? input : {};
  const items: any[] = Array.isArray(b.items) ? b.items : [];
  if (!items.length) throw new AppError("Select at least one payment", 400);
  if (items.length > BULK_MAX) throw new AppError(`At most ${BULK_MAX} payments can be entered at once`, 400);
  if (!items.every((x) => validId(x?.id))) throw new AppError("Invalid payment id", 400);
  if (new Set(items.map((x) => x.id.toLowerCase())).size !== items.length) throw new AppError("The same payment was selected twice", 400);
  const results: { id: string; ok: boolean; message: string }[] = [];
  for (const item of items) {
    try {
      await completeSettlement(item.id, { referenceNumber: item.referenceNumber, referenceDate: item.referenceDate, paymentDate: item.paymentDate, paymentMode: item.paymentMode, bankName: item.bankName }, username, now);
      results.push({ id: item.id, ok: true, message: "Completed" });
    } catch (e) {
      if (!(e instanceof AppError)) console.error("Bulk entry failed", item.id, e);
      results.push({ id: item.id, ok: false, message: e instanceof AppError ? e.message : "Could not be saved; check Payment Completed before retrying" });
    }
  }
  return { results };
}

// ------------------------------------------------------------------------------------------------ re-exports for the RBP side panels

export { listEligibleProjects, viewBudget, viewDriver, checkAdvanceEligibility, type EligibleQuery };
export const settlementOptions = () => ({
  dailyExpenseOptions: rsaOptions().expenseOptions,
  finalExpenseCategories: FINAL_EXPENSE_CATEGORIES.map((c) => ({ key: c.key, label: c.label, descriptionRequired: c.key === "OTHERS" })),
  deductions: Object.entries(DEDUCTION_LABELS).map(([key, label]) => ({ key, label })), paymentModes: ENTRY_PAYMENT_MODES.map((m) => ({ value: m, label: PAYMENT_MODE_LABEL[m] })),
});
